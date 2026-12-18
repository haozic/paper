import SwiftUI

struct FindPage: View {
    @EnvironmentObject private var store: Personal
    @State private var query = ""
    @State private var offline = false
    @State private var hits: [Publication: [Entry]] = [:]
    @State private var failed = [String]()
    @State private var busy = false
    @State private var token = UUID()
    @State private var limits = [Publication: Int]()
    var body: some View {
        List {
            Picker("范围", selection: $offline) {
                Text("全部刊物").tag(false)
                Text("下载的正文").tag(true)
            }.pickerStyle(.segmented)
            if busy { ProgressView("正在搜索") }
            if !failed.isEmpty {
                Button("重试 · " + failed.joined(separator: "、")) { token = UUID() }
            }
            if !busy && hits.isEmpty {
                Text(query.isEmpty ? (offline ? "搜索已下载期刊的全文" : "搜索篇名、栏目和作者") : "没有找到匹配文章")
                    .foregroundStyle(.secondary)
            }
            ForEach(Publication.allCases) { source in
                if let rows = hits[source], !rows.isEmpty {
                    Section(source.name + " · \(rows.count) 篇") {
                        let limit = limits[source] ?? 15
                        ForEach(Array(rows.prefix(limit))) { row in
                            ArticleLink(entry: row, query: offline ? query.trimmingCharacters(in:.whitespacesAndNewlines) : "")
                        }
                        if rows.count > limit {
                            Button("查看更多") { limits[source] = limit + 20 }
                        }
                    }
                }
            }
        }.navigationTitle("搜索")
        .searchable(text: $query, prompt: offline ? "搜索正文" : "篇名、栏目或作者")
        .task(id: "\(query)|\(offline)|\(token)") {
            let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
            hits = [:]; failed = []; limits = [:]; busy = !term.isEmpty
            guard !term.isEmpty else { return }
            do { try await Task.sleep(for: .milliseconds(450)) } catch { return }
            if offline {
                let local = await Library.localSearch(store.downloads, query: term)
                guard !Task.isCancelled else { return }
                hits = Dictionary(grouping: local, by: \.source)
            } else {
                await withTaskGroup(of: (Publication, [Entry]?).self) { group in
                    for source in Publication.allCases {
                        group.addTask { (source, try? await Library.search(source, query: term)) }
                    }
                    for await (source, rows) in group {
                        if Task.isCancelled { return }
                        if let rows {
                            if !rows.isEmpty { hits[source] = rows }
                        } else { failed.append(source.name) }
                    }
                }
            }
            if !Task.isCancelled { busy = false }
        }
    }
}

struct HistoryPage: View {
    @EnvironmentObject private var store: Personal
    @State private var selected: String?
    private let calendar = Calendar.current
    private var dates: [Date] {
        let today = calendar.startOfDay(for: Date())
        let day = (calendar.component(.weekday, from: today) + 5) % 7
        return (0..<(51*7+day+1)).compactMap { calendar.date(byAdding: .day, value: $0-51*7-day, to: today) }
    }
    private func time(_ seconds: Int) -> String {
        if seconds < 60 { return "\(seconds) 秒" }
        if seconds < 3600 { return "\(seconds/60) 分钟" }
        return "\(seconds/3600) 小时 \(seconds%3600/60) 分"
    }
    private func rows(_ days: [String:[String:Visit]]) -> [Visit] {
        if let selected { return Array((days[selected] ?? [:]).values).sorted { $0.last > $1.last } }
        var merged = [String:Visit]()
        for visit in days.values.flatMap({ $0.values }) {
            if var old = merged[visit.id] {
                old.last = max(visit.last, old.last)
                old.count += visit.count
                old.seconds += visit.seconds
                merged[visit.id] = old
            } else { merged[visit.id] = visit }
        }
        return Array(merged.values.sorted { $0.last > $1.last }.prefix(10))
    }
    var body: some View {
        let all = dates
        let days = store.records.days.filter { $0.key >= Records.key(all[0]) }
        let visits = days.values.flatMap { $0.values }
        List {
            Section("近 52 周") {
                HStack {
                    metric("\(days.count)", "阅读天数")
                    metric("\(Set(visits.map(\.id)).count)", "阅读篇数")
                    metric("\(visits.reduce(0) { $0+$1.seconds }/60)", "阅读分钟")
                }
                ScrollView(.horizontal) {
                    LazyHGrid(rows: Array(repeating: GridItem(.fixed(14),spacing: 3), count: 7), spacing: 3) {
                        ForEach(all, id: \.self) { date in
                            let key = Records.key(date)
                            let seconds = days[key]?.values.reduce(0) { $0+$1.seconds }
                            let intensity = [300,900,1800,3600].filter { (seconds ?? 0) >= $0 }.count
                            RoundedRectangle(cornerRadius: 3)
                                .fill(seconds == nil ? Color.secondary.opacity(0.12) : Color.green.opacity(0.26 + Double(intensity)*0.18))
                                .frame(width: 14,height: 14)
                                .overlay { if selected == key { RoundedRectangle(cornerRadius: 3).stroke(.primary) } }
                                .onTapGesture { if seconds != nil { selected = selected == key ? nil : key } }
                                .accessibilityLabel(key + " " + time(seconds ?? 0))
                        }
                    }.padding(.vertical, 5)
                }.defaultScrollAnchor(.trailing).scrollIndicators(.hidden)
                if let selected {
                    Button("返回最近阅读") { self.selected = nil }
                    Text(selected + " · " + time(days[selected]?.values.reduce(0) { $0+$1.seconds } ?? 0))
                }
            }
            Section(selected == nil ? "最近阅读" : "当天阅读") {
                ForEach(rows(days)) { visit in
                    ArticleLink(entry: visit.entry, extra: time(visit.seconds) + " · \(visit.count) 次")
                }
            }
        }.navigationTitle("阅读记录")
    }
    private func metric(_ value: String,_ title: String) -> some View {
        VStack { Text(value).font(.title2.bold()); Text(title).font(.caption).foregroundStyle(.secondary) }.frame(maxWidth: .infinity)
    }
}

struct SettingsPage: View {
    @AppStorage("appearance") private var appearance = 0
    @AppStorage("font") private var font = ""
    @AppStorage("size") private var size = 19.0
    @AppStorage("spacing") private var spacing = 0.42
    @AppStorage("speed") private var speed = 1.0
    @AppStorage("autoplay") private var autoplay = true
    var body: some View {
        Form {
            Section("阅读") {
                Picker("外观", selection: $appearance) {
                    Text("跟随系统").tag(0)
                    Text("浅色").tag(1)
                    Text("深色").tag(2)
                }
                Picker("字体",selection: $font) {
                    Text("系统默认").tag("")
                    ForEach(ReaderFont.all, id: \.name) { face in
                        Text(face.name).font(.custom(face.id, size: 18)).tag(face.id)
                    }
                }
                Slider(value: $size, in: 15...30, step: 1) { Text("字号") }
                    minimumValueLabel: { Text("小") } maximumValueLabel: { Text("大") }
                Slider(value: $spacing, in: 0.2...0.8) { Text("行距") }
                    minimumValueLabel: { Text("紧") } maximumValueLabel: { Text("松") }
                Text("读书之法，在循序而渐进，熟读而精思。")
                    .font(font.isEmpty ? .system(size:size) : .custom(font,size:size)).lineSpacing(size*spacing)
            }
            Section("系统朗读") {
                Picker("语速",selection: $speed) {
                    ForEach([0.75,1.0,1.25,1.5],id:\.self) { rate in Text(String(format:"%g×",rate)).tag(rate) }
                }
                Toggle("本期自动连播",isOn:$autoplay)
            }
            Section {
                NavigationLink("阅读记录") { HistoryPage() }
                NavigationLink("字体许可") { List(ReaderFont.all,id:\.name) { face in
                    NavigationLink(face.name) {
                        ScrollView { Text(face.license).font(.footnote).textSelection(.enabled).padding() }
                    }
                }.navigationTitle("字体许可") }
            } footer: { Text("收藏、笔记和记录仅保存在本机。删除应用前请注意保留数据。") }
        }.navigationTitle("设置")
    }
}

struct ReaderFont {
    let name: String
    let id: String
    let file: String
    var license: String {
        guard let path = Bundle.main.url(forResource: file, withExtension: "txt") else { return "" }
        return (try? String(contentsOf: path, encoding: .utf8)) ?? ""
    }
    static let all = [
        ReaderFont(name:"思源黑体",id:"ZhigengSans-Regular",file:"sans-OFL"),
        ReaderFont(name:"寒蝉全圆体",id:"ZhigengRound-Regular",file:"round-OFL"),
        ReaderFont(name:"思源宋体",id:"ZhigengSerif-Regular",file:"serif-OFL"),
        ReaderFont(name:"霞鹜文楷",id:"ZhigengKai-Regular",file:"kai-OFL")
    ]
}
