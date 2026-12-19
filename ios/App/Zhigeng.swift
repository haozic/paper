import SwiftUI

@main
struct ZhigengApp: App {
    var body: some Scene {
        WindowGroup {
            Home()
                .tint(.readerAccent)
        }
    }
}

struct Retry: View {
    let message: String
    let action: () -> Void
    var body: some View {
        VStack(spacing: 12) {
            Text(message).foregroundStyle(Color.detailText)
            Button("重新加载", action: action)
        }.frame(maxWidth: .infinity).padding()
    }
}

let allSources = Publication.allCases.map(\.id).joined(separator:",")
func enabled(_ ids:String,_ source:Publication) -> Bool {
    ids.split(separator:",").contains { $0 == source.id }
}

struct SourcesPage: View {
    @AppStorage("sources") private var sources = allSources
    var body: some View {
        List {
            Section {
                ForEach(Publication.allCases) { source in
                    Toggle(isOn:Binding(get:{ enabled(sources,source) },set:{ active in
                        sources = Publication.allCases.filter { $0 == source ? active : enabled(sources,$0) }.map(\.id).joined(separator:",")
                    })) {
                        Label(source.name,systemImage:source == .studytimes ? "newspaper" : "book.closed")
                    }
                }
            } footer: { Text("关闭后从书架和在线搜索中隐藏，保留收藏、笔记和已下载的正文。") }
        }.navigationTitle("阅读源")
    }
}

struct Shelf: View {
    @EnvironmentObject private var store:Personal
    @AppStorage("sources") private var sources = allSources
    @EnvironmentObject private var player:Player
    private var recent:Entry? {
        store.records.days.values.flatMap { $0.values }.filter { enabled(sources,$0.entry.source) }.max { $0.last < $1.last }?.entry
    }
    @Environment(\.scenePhase) private var phase
    @EnvironmentObject private var job:Downloads
    @AppStorage("shelfOrder") private var order = allSources
    @State private var searchSource:Publication?
    @State private var resumeEntry:Entry?
    @State private var seen = UserDefaults.standard.dictionary(forKey:"seenIssues") as? [String:String] ?? [:]
    @AppStorage("newBadges") private var badges = true
    private var books:[Publication] {
        let ids = order.split(separator:",").map(String.init)
        return Publication.allCases.filter { enabled(sources,$0) }.sorted { (ids.firstIndex(of:$0.id) ?? 10) < (ids.firstIndex(of:$1.id) ?? 10) }
    }
    private func latest(_ source:Publication) -> String {
        if source == .studytimes { return latestPaper }
        return versions[source.id]?.latest.map(String.init).joined(separator:"-") ?? ""
    }
    @State private var newest:[Publication:Issue] = [:]
    @State private var versions: [String: Revision] = [:]
    @State private var latestPaper = ""
    @State private var stamp = ""

    var body: some View {
        ScrollView {
            if sources.isEmpty {
                ContentUnavailableView {
                    Label("书架还空着",systemImage:"books.vertical")
                } actions: {
                    NavigationLink("添加阅读源") { SourcesPage() }.buttonStyle(.borderedProminent)
                }.padding(.top,70)
            }
            if let recent {
                NavigationLink { OpenEntry(entry:recent,mark:nil,query:"") } label: {
                    HStack(spacing:12) {
                        IssueArt(issue:recent.issue).frame(width:44,height:62)
                        VStack(alignment:.leading,spacing:7) {
                            HStack(spacing:6) {
                                Image(systemName:"book").foregroundStyle(Color.readerAccent)
                                Text((player.current?.u == recent.article.u ? "正在听 · " : "继续阅读 · ") + recent.source.name).foregroundStyle(Color.detailText)
                            }.font(.subheadline)
                            Text(recent.article.t).font(.headline).lineLimit(2).multilineTextAlignment(.leading)
                        }
                        Spacer(minLength:0)
                        if let progress = store.records.progress?[recent.id] { ReadingRing(percent:progress) }
                        else { Image(systemName:"chevron.right").foregroundStyle(.tertiary) }
                    }.padding(.vertical,14).overlay(alignment:.bottom) { Divider() }.contentShape(Rectangle())
                }.buttonStyle(.plain).padding(.horizontal,24).frame(maxWidth:850)
            }
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 120, maximum: 189), spacing: 26)], spacing: 24) {
                ForEach(books) { source in
                    ZStack(alignment:.bottomTrailing) {
                    NavigationLink {
                        Catalog(source:source,version:versions[source.id]?.version ?? stamp)
                            .onAppear {
                                let id = latest(source)
                                if !id.isEmpty { seen[source.id] = id; UserDefaults.standard.set(seen,forKey:"seenIssues") }
                            }
                    } label: {
                        Book(source: source, revision: versions[source.id], paperDate: latestPaper, stamp: stamp)
                    }.buttonStyle(.plain)
                    .overlay(alignment:.topTrailing) {
                        if badges && !latest(source).isEmpty && seen[source.id] != nil && seen[source.id] != latest(source) {
                            Text("新一期").font(.caption.bold()).padding(6).background(Color.selectionFill,in:Capsule()).foregroundStyle(Color.selectedInk).allowsHitTesting(false)
                        }
                    }
                    .contextMenu {
                        if let last = store.records.days.values.flatMap({ $0.values }).filter({ $0.entry.source == source }).max(by:{ $0.last < $1.last }) {
                            Button("继续阅读",systemImage:"book") { resumeEntry = last.entry }
                        }
                        Button("搜索本刊",systemImage:"magnifyingglass") { searchSource = source }
                        Button("下载最新一期",systemImage:"arrow.down.circle") { job.begin(store,sources:[source],latest:true) }.disabled(job.running)
                        Button("置于首位",systemImage:"arrow.up.to.line") {
                            order = ([source.id] + order.split(separator:",").map(String.init).filter { $0 != source.id }).joined(separator:",")
                        }
                        Button("移出书架",systemImage:"minus.circle",role:.destructive) {
                            sources = books.filter { $0 != source }.map(\.id).joined(separator:",")
                        }
                    }
                    if let issue = newest[source] {
                        NavigationLink {
                            StartReading(issue:issue)
                        } label: {
                            Image(systemName:"book.fill").font(.body).foregroundStyle(Color.selectedInk)
                                .frame(width:40,height:40).floatingSurface(Circle()).frame(width:48,height:48)
                        }.buttonStyle(.plain).accessibilityLabel("直接阅读" + source.name + issue.label)
                            .padding(.bottom,62).padding(.trailing,4)
                    }
                    }
                    .draggable(source.id)
                    .dropDestination(for:String.self) { values,_ in
                        var ids = books.map(\.id)
                        guard let value = values.first,let from = ids.firstIndex(of:value),let to = ids.firstIndex(of:source.id),from != to else { return false }
                        ids.remove(at:from)
                        ids.insert(value,at:to)
                        withAnimation { order = ids.joined(separator:",") }
                        return true
                    }
                }
            }
            .padding(.horizontal, 24).padding(.vertical, 22)
            .frame(maxWidth: 850).frame(maxWidth: .infinity)
        }
        .background(Color.pageBase)
        .navigationTitle("书架")
        .navigationDestination(item:$searchSource) { FindPage(source:$0) }
        .navigationDestination(isPresented:Binding(get:{resumeEntry != nil},set:{if !$0 {resumeEntry = nil}})) {
            if let resumeEntry { OpenEntry(entry:resumeEntry,mark:nil,query:"") }
        }
        .toolbar {
            NavigationLink { SourcesPage() } label: { Label("管理阅读源",systemImage:"plus") }
            NavigationLink { HistoryPage() } label: { Label("阅读记录",systemImage:"clock") } }
        .task(id:"\(phase)-\(sources)") {
            if phase == .active { await update() }
        }
        .refreshable { await update(force:true) }
    }

    private func apply(_ issue:Issue) {
        newest[issue.source] = issue
        if issue.source == .studytimes { latestPaper = issue.date }
        else if versions[issue.source.id]?.latest != [issue.year,issue.number] {
            versions[issue.source.id] = Revision(latest:[issue.year,issue.number],version:stamp,cover:nil)
        }
    }

    private func update(force:Bool = false) async {
        let key = Library.stamp
        stamp = key
        for source in books {
            if let issue = await ReadingCache.shared.catalog(source).first { apply(issue) }
        }
        let info:[String:Revision] = (try? await Library.fetch("data/reader/versions.json",version:key)) ?? [:]
        guard !Task.isCancelled else { return }
        await withTaskGroup(of:Issue?.self) { group in
            for source in books {
                let current = newest[source]
                let changed = info[source.id]?.latest != current.map { [$0.year,$0.number] }
                if !force && source != .studytimes && !changed {
                    versions[source.id] = info[source.id]
                    continue
                }
                group.addTask {
                    guard let first = try? await ReadingCache.shared.refresh(source,version:info[source.id]?.version ?? key,force:force).first else { return nil }
                    if first.id != current?.id || force {
                        _ = try? await ReadingCache.shared.edition(first,version:key,force:force)
                    }
                    return first
                }
            }
            for await issue in group {
                if let issue,!Task.isCancelled { apply(issue) }
            }
        }
        for source in books where seen[source.id] == nil && !latest(source).isEmpty { seen[source.id] = latest(source) }
        UserDefaults.standard.set(seen,forKey:"seenIssues")
    }
}

struct Book: View {
    @Environment(\.colorScheme) private var scheme
    let source: Publication
    let revision: Revision?
    let paperDate: String
    let stamp: String
    private var subtitle: String {
        if source == .studytimes { return paperDate.isEmpty ? "按日期阅读" : paperDate }
        guard let pair = revision?.latest, pair.count == 2 else { return "浏览各期" }
        return "\(pair[0])年第\(pair[1])期"
    }
    var body: some View {
        VStack(spacing: 0) {
            Color.clear.aspectRatio(0.71, contentMode: .fit)
                .overlay {
                    AsyncImage(url: stamp.isEmpty ? nil : Library.url(source.cover, version: revision?.cover ?? stamp)) { image in
                        image.resizable().scaledToFit().brightness(scheme == .dark ? -0.17 : 0)
                    } placeholder: {
                        if let image = UIImage(contentsOfFile:ReadingCache.starter.appending(path:source.id+".jpg").path) {
                            Image(uiImage:image).resizable().scaledToFit().brightness(scheme == .dark ? -0.17 : 0)
                        } else { ZStack {
                            Color(uiColor: .secondarySystemGroupedBackground)
                            Text(source.name).font(.title3.bold()).foregroundStyle(Color.detailText)
                        } }
                    }
                    .overlay {
                        LinearGradient(colors:[.black.opacity(0.20),.white.opacity(0.12),.black.opacity(0.08),.clear],startPoint:.leading,endPoint:.trailing)
                            .frame(width:10).frame(maxWidth:.infinity,alignment:.leading)
                    }
                    .shadow(color:.black.opacity(0.15),radius:2,x:1,y:2)
                    .shadow(color:.black.opacity(0.13),radius:9,x:3,y:8)
                }
            Text(source.name).font(.headline).padding(.top, 16)
            Text(subtitle).font(.caption).foregroundStyle(Color.detailText).padding(.top, 4)
        }.contentShape(Rectangle())
    }
}

struct Catalog: View {
    let source: Publication
    let version: String
    @State private var issues: [Issue] = []
    @State private var failed = false
    @State private var selected = ""
    @State private var revision = ""
    @State private var retry = 0
    @EnvironmentObject private var store:Personal
    @State private var searching = false
    @State private var yearFilter = 0
    @State private var issueFilter = 0
    var target:Entry? = nil
    @State private var immersive = false
    @State private var compactEntry:Entry?
    @State private var detail:Entry?
    @State private var focus = UUID()
    @Environment(\.horizontalSizeClass) private var width
    private var key:String { "catalog.selected."+source.id }
    private var active:Issue? { issues.first { $0.id == selected } }
    private func search(_ year:Int = 0,_ number:Int = 0) {
        yearFilter = year
        issueFilter = number
        searching = true
    }
    var body: some View {
        GeometryReader { geo in
            let wide = width == .regular && geo.size.width >= 940
            let destination = wide ? $detail : $compactEntry
            HStack(spacing:0) {
                Group {
                    if let day = active {
                        if source == .studytimes {
                            Newspaper(days:issues,day:day,version:revision,selected:$selected,detail:destination,wide:wide,target:target)
                                .id(day.id+revision)
                        } else {
                            MagazineList(issues:issues,selected:$selected,detail:destination,wide:wide,focus:focus,search:search,target:target)
                        }
                    } else if failed {
                        Retry(message:"暂时无法读取目录") { retry += 1 }
                    } else { ProgressView().frame(maxWidth:.infinity,maxHeight:.infinity) }
                }.frame(width:wide ? (immersive ? 0:min(540,geo.size.width*0.5)):geo.size.width)
                    .clipped().accessibilityHidden(wide && immersive)
                if wide {
                    Divider()
                    if let detail {
                        NavigationStack {
                            OpenEntry(entry:detail,mark:nil,query:"").id(detail.id)
                                .toolbar {
                                    ToolbarItem(placement:.topBarLeading) {
                                        Button { withAnimation { immersive.toggle() } } label: {
                                            Label("切换目录",systemImage:"sidebar.left")
                                        }
                                    }
                                }
                        }
                    } else { ContentUnavailableView("选择文章",systemImage:"book").frame(maxWidth:.infinity) }
                }
            }
        }
        .navigationTitle(source.name)
        .navigationBarTitleDisplayMode(width == .regular ? .inline:.large)
        .toolbar {
            Button { search() } label: { Label("搜索本刊",systemImage:"magnifyingglass") }
            Menu {
                Button("最新一期",systemImage:"arrow.up.to.line") { selected = issues.first?.id ?? selected; focus = UUID() }
                if let day = active {
                    Button("搜索本期",systemImage:"doc.text.magnifyingglass") { search(day.year,day.number) }
                    Button("搜索本年",systemImage:"calendar") { search(day.year) }
                    if !day.included && !store.downloads.contains(where:{ $0.id == day.id }) {
                        Button("保存本期正文",systemImage:"arrow.down.circle") {
                            Task {
                                do {
                                    let value = try await ReadingCache.shared.edition(day,version:Library.stamp)
                                    if value.readable.isEmpty { throw LibraryError.unavailable }
                                    store.save(Download(issue:day,edition:value))
                                } catch { store.problem = "本期暂无可保存的正文" }
                            }
                        }
                    }
                }
            } label: { Label("更多",systemImage:"ellipsis.circle") }
        }
        .navigationDestination(isPresented:Binding(get:{ compactEntry != nil },set:{ if !$0 { compactEntry = nil } })) {
            if let compactEntry { OpenEntry(entry:compactEntry,mark:nil,query:"") }
        }
        .navigationDestination(isPresented:$searching) {
            FindPage(source:source,year:yearFilter,number:issueFilter)
        }
        .onChange(of:selected) { _,id in
            if !id.isEmpty { UserDefaults.standard.set(id,forKey:key) }
            detail = nil
            immersive = false
        }
        .task(id:retry) { await load(force:retry > 0) }
        .refreshable { await load(force:true) }
    }

    private func load(force:Bool) async {
        failed = false
        let cache = ReadingCache.shared
        let local = await cache.catalog(source)
        if issues.isEmpty && !local.isEmpty {
            issues = local
            revision = version
            let saved = target?.issue.id ?? UserDefaults.standard.string(forKey:self.key)
            selected = local.first(where:{ $0.id == saved })?.id ?? local[0].id
        }
        do {
            let key = force ? String(Date().timeIntervalSince1970) : Library.stamp
            if !force && !local.isEmpty && source != .studytimes { return }
            let list = try await cache.refresh(source,version:version.isEmpty || force ? key:version,force:force)
            try Task.checkCancellation()
            guard let newest = list.first else { throw LibraryError.unavailable }
            if force,let current = list.first(where:{ $0.id == selected }) {
                _ = try? await cache.edition(current,version:key,force:true)
                revision = key
            }
            issues = list
            if !list.contains(where:{ $0.id == selected }) { selected = newest.id }
        } catch {
            if !Task.isCancelled {
                if issues.isEmpty {
                    issues = store.downloads.filter { $0.source == source }.sorted { ($0.year,$0.number) > ($1.year,$1.number) }
                    selected = issues.first?.id ?? ""
                    revision = "offline"
                    failed = issues.isEmpty
                }
            }
        }
    }
}

struct StartReading: View {
    let issue:Issue
    @EnvironmentObject private var store:Personal
    @State private var book:Edition?
    @State private var start = 0
    @State private var failed = false
    @State private var retry = 0
    var body:some View {
        Group {
            if let book {
                Reader(issue:issue,edition:book,articles:book.readable,index:start)
            } else if failed {
                Retry(message:"本期暂时没有可读正文") { retry += 1 }
            } else { ProgressView("正在打开正文") }
        }.task(id:retry) {
            guard book == nil else { return }
            failed = false
            do {
                let saved = try await ReadingCache.shared.edition(issue,version:Library.stamp)
                let rows = saved.readable
                guard !rows.isEmpty else { throw LibraryError.unavailable }
                let last = store.records.days.values.flatMap { $0.values }.filter { $0.entry.issue.id == issue.id }.max { $0.last < $1.last }
                start = rows.firstIndex(where:{ $0.u == last?.entry.article.u }) ?? rows.firstIndex(where:{ !["本期导读","本期重点推荐"].contains($0.t) }) ?? 0
                book = saved
            } catch { if !Task.isCancelled { failed = true } }
        }
    }
}
