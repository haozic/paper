import SwiftUI

struct FindPage: View {
    let initialSource: Publication?
    @State private var number:Int
    init(source:Publication? = nil,year:Int = 0,number:Int = 0) {
        _number = State(initialValue:number)
        _year = State(initialValue:year)
        initialSource = source
        _filter = State(initialValue:source?.id ?? "")
    }
    @EnvironmentObject private var store: Personal
    @State private var query = ""
    @AppStorage("sources") private var sources = allSources
    @State private var filter = ""
    @State private var scope = 0
    @State private var year = 0
    @State private var snippets:[String:String] = [:]
    @State private var history:[String] = UserDefaults.standard.stringArray(forKey:"queries") ?? []
    @State private var scanned = 0
    private var term:String { query.trimmingCharacters(in:.whitespacesAndNewlines) }
    @State private var local:[Issue] = []
    private var eligible:[Issue] { local.filter { (number == 0 || $0.number == number) && (year == 0 || year == $0.year) && (filter.isEmpty || filter == $0.source.id) } }
    private var signature:String { [query,String(scope),String(year),filter,sources,token.uuidString,String(store.downloads.count),String(number)].joined(separator:"|") }
    @State private var target:Entry?
    @State private var hits: [Publication: [Entry]] = [:]
    @State private var failed = [String]()
    @State private var busy = false
    @State private var token = UUID()
    @State private var limits = [Publication: Int]()
    var body: some View {
        List {
            Menu {
                Picker("范围",selection:$scope) {
                    ForEach(Array(["篇名、作者及栏目","篇名","作者","栏目","离线全文","收藏文章","笔记"].enumerated()),id:\.offset) { i,title in Text(title).tag(i) }
                }
                Picker("阅读源",selection:$filter) {
                    Text("全部").tag("")
                    ForEach(Publication.allCases.filter { scope >= 4 || enabled(sources,$0) }) { source in Text(source.name).tag(source.id) }
                }
                Picker("年份",selection:$year) {
                    Text("全部年份").tag(0)
                    ForEach(Array((2019...max(2019,Calendar.current.component(.year,from:Date()))).reversed()),id:\.self) { Text(String($0)).tag($0) }
                }
            } label: {
                Label([["篇名、作者及栏目","篇名","作者","栏目","离线全文","收藏文章","笔记"][scope],
                       Publication(rawValue:filter)?.name ?? "全部刊物",year == 0 ? "" : String(year)].filter { !$0.isEmpty }.joined(separator:" · "),systemImage:"slider.horizontal.3")
            }
            if number > 0,let source = initialSource {
                Button("本期 · " + Issue(source:source,year:year,number:number,count:0,articles:[]).label + "  ×") { number = 0 }
            }
            if scope == 4 { NavigationLink("本地全文 · 可查 \(eligible.count) 期") { OfflinePage() } }
            if term.isEmpty && !history.isEmpty {
                Section("最近搜索") {
                    ForEach(history,id:\.self) { value in Button(value) { query = value } }
                    Button("清除搜索记录") { history = []; UserDefaults.standard.removeObject(forKey:"queries") }
                }
            }
            if busy { ProgressView(scope == 4 ? "已搜索 \(scanned) 期" : "正在搜索") }
            if !failed.isEmpty {
                Button("重试 · " + failed.joined(separator: "、")) { token = UUID() }
            }
            if !busy && hits.isEmpty && scope != 6 {
                Text(query.isEmpty ? (scope == 4 ? "搜索随包、缓存和已下载的正文" : "输入关键词") : "没有找到匹配文章")
                    .foregroundStyle(Color.detailText)
            }
            if scope == 6 && !term.isEmpty {
                let notes = store.records.notes.filter { m in
                    (number == 0 || m.entry.article.i == number) && (filter.isEmpty || m.entry.source.id == filter) && (year == 0 || m.entry.article.y == year) &&
                    (m.quote.localizedStandardContains(term) || m.note.localizedStandardContains(term) || m.entry.matches(term))
                }
                if notes.isEmpty { Text("没有匹配的笔记") }
                ForEach(notes) { ArticleLink(entry:$0.entry,mark:$0) }
            }
            ForEach(Publication.allCases) { source in
                if let rows = hits[source], !rows.isEmpty {
                    Section(source.name + " · \(rows.count) 篇") {
                        let limit = limits[source] ?? 15
                        ForEach(Array(rows.prefix(limit))) { row in
                            ArticleLink(entry:row,query:term,snippet:snippets[row.id] ?? "")
                                .contextMenu {
                                    Button("前往所在期次",systemImage:"list.bullet") { target = row }
                                }
                                .onAppear { if rows.count > limit && row.id == rows[limit-1].id { limits[source] = limit + 20 } }
                        }
                        if rows.count > limit {
                            Button("查看更多") { limits[source] = limit + 20 }
                        }
                    }
                }
            }
        }.navigationTitle("搜索")
        .navigationDestination(isPresented:Binding(get:{ target != nil },set:{ if !$0 { target = nil } })) {
            if let target { Catalog(source:target.source,version:Library.stamp,target:target) }
        }
        .onChange(of:sources) { _,_ in filter = "" }
        .onChange(of:filter) { _,_ in number = 0 }
        .onChange(of:year) { _,_ in number = 0 }
        .searchable(text:$query,prompt:scope == 4 ? "搜索本地正文" : "输入关键词")
        .onSubmit(of:.search) {
            guard !term.isEmpty else { return }
            history = Array(([term]+history.filter { $0 != term }).prefix(10))
            UserDefaults.standard.set(history,forKey:"queries")
        }
        .task(id:signature) { await run() }
    }
    private func run() async {
            let term = self.term
            hits = [:]; failed = []; limits = [:]; snippets = [:]; scanned = 0
            if scope == 4 {
                let list = await ReadingCache.shared.searchable(store.downloads)
                guard !Task.isCancelled else { return }
                local = list
            }
            busy = !term.isEmpty && scope != 6
            guard busy else { return }
            do { try await Task.sleep(for:.milliseconds(350)) } catch { return }
            if scope == 4 {
                let issues = eligible
                for (i,issue) in issues.enumerated() {
                    if Task.isCancelled { return }
                    do {
                        let rows = try await Task.detached(priority:.utility) { try SearchIndex.search(issue,term) }.value
                        if Task.isCancelled { return }
                        for row in rows {
                            snippets[row.entry.id] = row.snippet
                            hits[issue.source,default:[]].append(row.entry)
                        }
                    } catch { if !Task.isCancelled && !failed.contains(issue.source.name) { failed.append(issue.source.name) } }
                    if i%10 == 0 { scanned = i+1 }
                }
            } else if scope == 5 {
                let favorites = store.records.favorites.filter { (number == 0 || $0.article.i == number) && (filter.isEmpty || filter == $0.source.id) && (year == 0 || $0.article.y == year) && $0.matches(term) }
                hits = Dictionary(grouping:favorites,by:\.source)
            } else {
                let selectedYear = year
                await withTaskGroup(of: (Publication, [Entry]?).self) { group in
                    for source in Publication.allCases where enabled(sources,source) && (filter.isEmpty || source.id == filter) {
                        group.addTask { (source, try? await Library.search(source, query: term,year:selectedYear)) }
                    }
                    for await (source, rows) in group {
                        if Task.isCancelled { return }
                        if let rows {
                            let matches = rows.filter { row in
                                let fields = ["",row.article.t,row.article.author,row.article.section]
                                return (number == 0 || row.article.i == number) && (year == 0 || row.article.y == year) && (scope == 0 || (scope < 4 && fields[scope].localizedStandardContains(term)))
                            }
                            if !matches.isEmpty { hits[source] = matches }
                        } else { failed.append(source.name) }
                    }
                }
            }
            if !Task.isCancelled { busy = false }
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
            Section("阅读概览") {
                let stats = ReadingStats(days:days,dates:all)
                LabeledContent("最常阅读",value:stats.favorite)
                LabeledContent("连续阅读最长",value:"\(stats.streak) 天")
                LabeledContent("单日最长",value:time(stats.longest))
                LabeledContent("朗读时长",value:time(stats.listened))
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
    @AppStorage("lastBackup") private var backup = 0.0
    private var version:String { Bundle.main.object(forInfoDictionaryKey:"CFBundleShortVersionString") as? String ?? "" }
    @AppStorage("collapseIssues") private var continuous = false
    @AppStorage("newBadges") private var badges = true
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
            Section("阅读体验") {
                NavigationLink {
                    List {
                        Section {
                            Text("读书之法，在循序而渐进，熟读而精思。")
                                .font(font.isEmpty ? .system(size:size) : .custom(font,size:size)).lineSpacing(size*spacing)
                                .padding(.vertical,12)
                        }.listRowBackground(Color.paper(paper,scheme))
                        ReadingControls()
                    }.navigationTitle("阅读设置").navigationBarTitleDisplayMode(.inline)
                } label: { LabeledContent { Text(ReaderFont.all.first { $0.id == font }?.name ?? "系统默认") } label: { Label("字体与排版",systemImage:"textformat.size") } }
                NavigationLink { VoicePanel() } label: {
                    HStack {
                        Label("朗读设置",systemImage:"waveform")
                        Spacer()
                        Text(Voices.selected(voiceID)).lineLimit(1).foregroundStyle(Color.detailText)
                    }
                }
                Picker(selection:$appearance) {
                    Text("跟随系统").tag(0)
                    Text("浅色").tag(1)
                    Text("深色").tag(2)
                } label: { Label("外观",systemImage:"circle.lefthalf.filled") }
            }
            Section("书架与目录") {
                NavigationLink { SourcesPage() } label: { Label("管理阅读源",systemImage:"books.vertical") }
                Toggle(isOn:$badges) { Label("新刊标记",systemImage:"sparkles") }
                Toggle(isOn:$continuous) { Label("目录滑动时自动展开",systemImage:"list.bullet.below.rectangle") }
            }
            Section("记录与存储") {
                NavigationLink { HistoryPage() } label: { Label("阅读记录",systemImage:"calendar") }
                NavigationLink { OfflinePage() } label: {
                    Label("下载与存储",systemImage:"arrow.down.circle")
                        .badge(store.downloads.count)
                }
                NavigationLink { BackupPage() } label: {
                    LabeledContent {
                        if backup > 0 { Text(Date(timeIntervalSince1970:backup),style:.date) }
                        else { Text("尚未导出") }
                    } label: { Label("备份与恢复",systemImage:"externaldrive") }
                }
            }
            Section {
                NavigationLink {
                    List {
                        Section("知更助手 · " + version) { Text("个人阅读器，支持本机笔记、离线阅读与系统朗读。") }
                        Section("内容来源") {
                            Link("求是 · 求是网",destination:URL(string:"https://www.qstheory.cn/qs/mulu.htm")!)
                            Link("红旗文稿 · 求是网",destination:URL(string:"https://www.qstheory.cn/hqwglist/mulu.htm")!)
                            Link("党建研究 · 共产党员网",destination:URL(string:"https://djyj.12371.cn/01")!)
                            Link("学习时报",destination:URL(string:"https://paper.studytimes.cn/")!)
                        }
                NavigationLink { List(ReaderFont.all,id:\.name) { face in
                    NavigationLink(face.name) {
                        ScrollView { Text(face.license).font(.footnote).textSelection(.enabled).padding() }
                    }
                }.navigationTitle("字体许可") } label: { Label("字体许可",systemImage:"doc.text") }
                        Section("版权说明") { Text("文章与图片版权归原作者及出版机构所有。") }
                    }.navigationTitle("关于")
                } label: { Label("关于知更助手",systemImage:"info.circle") }
            } footer: { Text("收藏、笔记和记录仅保存在本机。删除应用前请注意保留数据。") }
        }.labelStyle(SettingsLabel()).navigationTitle("设置")
    }
}

private struct SettingsLabel: LabelStyle {
    func makeBody(configuration:Configuration) -> some View {
        HStack(spacing:12) {
            configuration.icon.font(.system(size:16,weight:.medium))
                .foregroundStyle(Color.selectedInk).frame(width:32,height:32)
                .background(Color.selectionFill,in:RoundedRectangle(cornerRadius:9))
            configuration.title
        }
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

struct ReadingStats {
    var favorite = "暂无"
    var streak = 0
    var longest = 0
    var listened = 0
    init(days:[String:[String:Visit]],dates:[Date]) {
        var counts = [String:Int]()
        var current = 0
        for date in dates {
            let key = Records.key(date)
            listened += Int(UserDefaults.standard.double(forKey:"listen."+key))
            guard let day = days[key] else { current = 0; continue }
            current += 1
            streak = max(current,streak)
            longest = max(longest,day.values.reduce(0) { $0+$1.seconds })
            for visit in day.values { counts[visit.entry.source.name,default:0] += visit.count }
        }
        favorite = counts.max { $0.value < $1.value }?.key ?? "暂无"
    }
}
