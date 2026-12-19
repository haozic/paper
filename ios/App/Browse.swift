import SwiftUI

struct FindPage: View {
    let initialSource: Publication?
    init(source:Publication? = nil) {
        initialSource = source
        _filter = State(initialValue:source?.id ?? "")
    }
    @EnvironmentObject private var store: Personal
    @State private var query = ""
    @AppStorage("sources") private var sources = allSources
    @State private var filter = ""
    @State private var offline = false
    @State private var hits: [Publication: [Entry]] = [:]
    @State private var failed = [String]()
    @State private var busy = false
    @State private var token = UUID()
    @State private var limits = [Publication: Int]()
    var body: some View {
        List {
            Picker("范围", selection: $offline) {
                Text("篇名 · 作者 · 栏目").tag(false)
                Text("下载的正文").tag(true)
            }.pickerStyle(.segmented)
            Picker("阅读源",selection:$filter) {
                Text("全部").tag("")
                ForEach(Publication.allCases.filter { offline || enabled(sources,$0) }) { source in Text(source.name).tag(source.id) }
            }
            if busy { ProgressView("正在搜索") }
            if !failed.isEmpty {
                Button("重试 · " + failed.joined(separator: "、")) { token = UUID() }
            }
            if !busy && hits.isEmpty {
                Text(query.isEmpty ? (offline ? "搜索已下载期刊的全文" : "搜索篇名、栏目和作者") : "没有找到匹配文章")
                    .foregroundStyle(Color.detailText)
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
        .onChange(of:offline) { _,_ in filter = initialSource?.id ?? "" }
        .onChange(of:sources) { _,_ in filter = "" }
        .searchable(text: $query, prompt: offline ? "搜索正文" : "篇名、栏目或作者")
        .task(id: "\(query)|\(offline)|\(token)|\(filter)|\(sources)") {
            let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
            hits = [:]; failed = []; limits = [:]; busy = !term.isEmpty
            guard !term.isEmpty else { return }
            do { try await Task.sleep(for: .milliseconds(450)) } catch { return }
            if offline {
                let local = await Library.localSearch(store.downloads.filter { filter.isEmpty || $0.source.id == filter }, query: term)
                guard !Task.isCancelled else { return }
                hits = Dictionary(grouping: local, by: \.source)
            } else {
                await withTaskGroup(of: (Publication, [Entry]?).self) { group in
                    for source in Publication.allCases where enabled(sources,source) && (filter.isEmpty || source.id == filter) {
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
                    LazyHGrid(rows: Array(repeating: GridItem(.fixed(10),spacing: 3), count: 7), spacing: 3) {
                        ForEach(all, id: \.self) { date in
                            let key = Records.key(date)
                            let seconds = days[key]?.values.reduce(0) { $0+$1.seconds }
                            let intensity = [300,900,1800,3600].filter { (seconds ?? 0) >= $0 }.count
                            RoundedRectangle(cornerRadius: 3)
                                .fill(seconds == nil ? Color.secondary.opacity(0.12) : Color.readerAccent.opacity(0.26 + Double(intensity)*0.18))
                                .frame(width: 10,height: 10)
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
        VStack { Text(value).font(.title2.bold()); Text(title).font(.caption).foregroundStyle(Color.detailText) }.frame(maxWidth: .infinity)
    }
}

struct SettingsPage: View {
    @AppStorage("appearance") private var appearance = 0
    @AppStorage("font") private var font = ""
    @AppStorage("size") private var size = 19.0
    @AppStorage("spacing") private var spacing = 0.42
    @AppStorage("voiceID") private var voiceID = ""
    @AppStorage("paper") private var paper = 4
    @Environment(\.colorScheme) private var scheme
    @EnvironmentObject private var store: Personal
    var body: some View {
        Form {
            Section("书架与阅读") {
                NavigationLink { SourcesPage() } label: { Label("阅读源",systemImage:"books.vertical") }
                NavigationLink {
                    List {
                        Section {
                            Text("读书之法，在循序而渐进，熟读而精思。")
                                .font(font.isEmpty ? .system(size:size) : .custom(font,size:size)).lineSpacing(size*spacing)
                                .padding(.vertical,12)
                        }.listRowBackground(Color.paper(paper,scheme))
                        ReadingControls()
                    }.navigationTitle("阅读设置").navigationBarTitleDisplayMode(.inline)
                } label: { Label("阅读设置",systemImage:"textformat.size") }
                NavigationLink { VoicePanel() } label: {
                    HStack {
                        Label("朗读设置",systemImage:"waveform")
                        Spacer()
                        Text(voiceID.isEmpty ? "系统默认" : (Voices.resolve(voiceID)?.name ?? "系统默认")).foregroundStyle(Color.detailText)
                    }
                }
                Picker(selection:$appearance) {
                    Text("跟随系统").tag(0)
                    Text("浅色").tag(1)
                    Text("深色").tag(2)
                } label: { Label("外观",systemImage:"circle.lefthalf.filled") }
            }
            Section("本机数据") {
                NavigationLink { HistoryPage() } label: { Label("阅读记录",systemImage:"calendar") }
                NavigationLink { List { DownloadList(query:"") }.navigationTitle("离线阅读") } label: {
                    Label("离线阅读",systemImage:"arrow.down.circle")
                        .badge(store.downloads.count)
                }
                if !store.records.notes.isEmpty {
                    ShareLink(item:store.records.notes.map { mark in
                        [mark.note,"「"+mark.quote+"」",mark.entry.article.t,mark.entry.subtitle].filter { !$0.isEmpty }.joined(separator:"\n")
                    }.joined(separator:"\n\n"),subject:Text("知更助手 · 读书笔记")) {
                        Label("导出读书笔记",systemImage:"square.and.arrow.up")
                    }
                }
            }
            Section {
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
