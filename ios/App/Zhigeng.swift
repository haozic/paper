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
                        VStack(alignment:.leading,spacing:7) {
                            HStack(spacing:6) {
                                Image(systemName:"book").foregroundStyle(Color.readerAccent)
                                Text("继续阅读 · " + recent.source.name).foregroundStyle(Color.detailText)
                            }.font(.subheadline)
                            Text(recent.article.t).font(.headline).lineLimit(2).multilineTextAlignment(.leading)
                        }
                        Spacer(minLength:0)
                        if let progress = store.records.progress?[recent.id] { ReadingRing(percent:progress) }
                        else { Image(systemName:"chevron.right").foregroundStyle(.tertiary) }
                    }.padding(.vertical,14).overlay(alignment:.bottom) { Divider() }.contentShape(Rectangle())
                }.buttonStyle(.plain).padding(.horizontal,24).frame(maxWidth:850)
            }
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 128, maximum: 205), spacing: 32)], spacing: 24) {
                ForEach(books) { source in
                    VStack(spacing:8) {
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
                            Label(store.downloads.contains(where: { $0.id == issue.id }) ? "已下载 · 阅读" : "读最新一期",systemImage:"book")
                                .font(.caption.weight(.medium)).padding(.horizontal,12).padding(.vertical,7)
                                .background(Color.selectionFill,in:Capsule()).foregroundStyle(Color.selectedInk)
                                .frame(minHeight:44)
                        }.buttonStyle(.plain)
                    }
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
            NavigationLink { OfflinePage() } label: { Label("下载管理",systemImage:"arrow.down.circle") }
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
    private var years: [Int] { Array(Set(issues.map(\.year))).sorted(by: >) }
    @AppStorage("collapseIssues") private var continuous = false
    @EnvironmentObject private var store:Personal
    @Environment(\.horizontalSizeClass) private var width
    @State private var choosing = false
    @State private var searching = false

    var body: some View {
        HStack(spacing:0) {
            if width == .regular && !issues.isEmpty {
                VStack(spacing:18) {
                    AsyncImage(url:Library.url(source.cover,version:revision)) { image in
                        image.resizable().scaledToFit().shadow(radius:5,y:4)
                    } placeholder: { ProgressView() }.frame(maxHeight:250)
                    Text(source.name).font(.title2.bold())
                    Text("最新一期 · \(issues.first?.label ?? "")").font(.footnote).foregroundStyle(Color.detailText)
                    Text("共 \(issues.count) 期 · \(issues.reduce(0) { $0+$1.count }) 篇").font(.caption)
                }.frame(width:194).padding(24)
                Divider()
            }
            if let day = issues.first(where:{ $0.id == selected }) {
                if source == .studytimes {
                    PaperPage(days:issues,day:day,version:revision,selected:$selected).id(day.id + revision)
                } else if continuous {
                    ScrollViewReader { proxy in
                        List {
                            ForEach(issues) { issue in
                                Section(issue.label) { Contents(issue:issue,version:revision) }.id(issue.id)
                            }
                        }.task { await Task.yield(); proxy.scrollTo(selected,anchor:.top) }
                          .onChange(of:selected) { _,id in proxy.scrollTo(id,anchor:.top) }
                    }
                } else {
                    List {
                        HStack {
                            VStack(alignment:.leading,spacing:6) {
                                Text(day.label).font(.title3.bold())
                                let done = day.articles.filter { store.records.progress?[Entry(source:source,article:$0).id] == 100 }.count
                                Text("\(day.count) 篇 · 已读 \(done) 篇").font(.subheadline).foregroundStyle(Color.detailText)
                            }
                            Spacer()
                            Button { choosing = true } label: {
                                HStack(spacing:4) {
                                    Text("往期")
                                    Image(systemName:"chevron.down").font(.caption)
                                }.font(.subheadline.weight(.medium)).foregroundStyle(Color.selectedInk)
                                    .padding(.horizontal,12).padding(.vertical,8).background(Color.selectionFill,in:Capsule())
                                    .frame(minHeight:44)
                            }.buttonStyle(.plain)
                        }.listRowSeparator(.hidden)
                        Contents(issue:day,version:revision).id(day.id + revision)
                    }.listStyle(.plain).id(day.id)
                        .simultaneousGesture(DragGesture(minimumDistance:45).onEnded { drag in
                            let x = drag.translation.width
                            guard abs(x) > abs(drag.translation.height)*2, drag.startLocation.x > 35,
                                  let idx = issues.firstIndex(where:{ $0.id == selected }) else { return }
                            let target = idx + (x < 0 ? -1:1)
                            if issues.indices.contains(target) { selected = issues[target].id }
                        })
                }
            } else { Color.clear }
        }
        .overlay {
            if failed {
                Retry(message: "暂时无法读取目录") { retry += 1 }
            } else if issues.isEmpty { ProgressView() }
        }
        .navigationTitle(source.name)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if continuous && source != .studytimes { Button("往期") { choosing = true } }
            Button { searching = true } label: { Label("搜索本刊",systemImage:"magnifyingglass") }
        }
        .navigationDestination(isPresented:$searching) { FindPage(source:source) }
        .sheet(isPresented:$choosing) {
            NavigationStack {
                List {
                    ForEach(years,id:\.self) { year in
                        Section(String(year)+" 年") {
                            ForEach(issues.filter { $0.year == year }) { item in
                                Button { selected = item.id; choosing = false } label: {
                                    HStack {
                                        Text("第 \(item.number) 期").foregroundStyle(Color.pageText)
                                        Spacer()
                                        Text("\(item.count) 篇").foregroundStyle(Color.detailText)
                                        if selected == item.id { Image(systemName:"checkmark") }
                                    }.contentShape(Rectangle())
                                }
                            }
                        }
                    }
                }.navigationTitle("往期").navigationBarTitleDisplayMode(.inline)
                    .toolbar { ClosePanel { choosing = false } }
            }.presentationDetents([.medium,.large])
        }
        .task(id:retry) { await load(force:retry > 0) }
        .refreshable { await load(force:true) }
    }

    private func load(force:Bool) async {
        failed = false
        let cache = ReadingCache.shared
        let local = await cache.catalog(source)
        let old = selected
        if issues.isEmpty && !local.isEmpty {
            issues = local
            revision = version
            selected = local[0].id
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
            if old.isEmpty && selected == local.first?.id || !list.contains(where:{ $0.id == selected }) { selected = newest.id }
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

struct Contents: View {
    @EnvironmentObject private var store: Personal
    let issue: Issue
    let version: String
    var loaded: ((Edition)->Void)? = nil
    var visiblePlate: ((String)->Void)? = nil
    @State private var edition: Edition?
    @State private var failed = false
    @State private var retry = 0

    var body: some View {
        Group {
            if let edition {
                let articles = edition.articles
                let readable = edition.readable
                if !readable.isEmpty {
                    if store.downloads.contains(where: { $0.id == issue.id }) {
                        Label("正文已下载",systemImage:"checkmark.circle").foregroundStyle(Color.detailText)
                    } else {
                        Button("下载本期正文",systemImage:"arrow.down.circle") {
                            store.save(Download(issue:issue,edition:edition))
                        }
                    }
                }
                ForEach(articles.indices, id: \.self) { index in
                    let item = articles[index]
                    if !item.section.isEmpty && (index == 0 || item.section != articles[index-1].section) {
                        Text(item.section).font(.subheadline.bold()).foregroundStyle(Color.detailText).padding(.top,6).id("plate-\(index)")
                    }
                    if let position = readable.firstIndex(where: { $0.id == item.id }) {
                        NavigationLink {
                            Reader(issue: issue, edition: edition, articles: readable, index: position)
                        } label: {
                            HStack {
                            VStack(alignment: .leading, spacing: 5) {
                                Text(item.t).foregroundStyle(Color.pageText).lineSpacing(4).fixedSize(horizontal: false, vertical: true)
                                if !item.author.isEmpty {
                                    Text(item.author).font(.caption).foregroundStyle(Color.detailText)
                                }
                            }.padding(.vertical, 4)
                            Spacer(minLength:0)
                            let key = Entry(source:issue.source,article:item).id
                            if let percent = store.records.progress?[key], percent > 0 {
                                Text(percent == 100 ? "已读" : "在读").font(.caption.weight(.medium))
                                    .foregroundStyle(Color.selectedInk).padding(.horizontal,8).padding(.vertical,4)
                                    .background(Color.selectionFill,in:Capsule()).fixedSize()
                            }
                            }
                        }
                        .onGeometryChange(for:Bool.self) { geo in
                            let frame = geo.frame(in:.named("paperRows"))
                            return frame.minY <= 28 && frame.maxY > 28
                        } action:{ visible in
                            if visible && !item.section.isEmpty { visiblePlate?(item.section) }
                        }
                    } else {
                        VStack(alignment: .leading, spacing: 5) {
                            Text(item.t)
                            Text("暂无正文").font(.caption)
                        }.foregroundStyle(Color.detailText)
                    }
                }
            } else if failed {
                Retry(message: "本期内容暂不可用") { retry += 1 }
            } else {
                ProgressView().frame(maxWidth: .infinity)
            }
        }
        .task(id: retry) {
            guard edition == nil else { return }
            failed = false
            do {
                let result = try await ReadingCache.shared.edition(issue,version:version.isEmpty ? Library.stamp:version)
                guard !result.articles.isEmpty else { throw LibraryError.unavailable }
                try Task.checkCancellation()
                edition = result
                loaded?(result)
            } catch {
                if !Task.isCancelled {
                    if let local = try? LocalFiles.read(issue).edition { edition = local; loaded?(local) }
                    else { failed = true }
                }
            }
        }
    }
}

struct PaperPage: View {
    let days:[Issue]
    let day:Issue
    let version:String
    @Binding var selected:String
    @State private var plates:[Int:String] = [:]
    @State private var current = ""
    @State private var picking = false
    var body: some View {
        ScrollViewReader { proxy in
            VStack(spacing:0) {
                HStack {
                    Button { picking = true } label: {
                        Label(day.label,systemImage:"calendar")
                    }.sheet(isPresented:$picking) {
                        PaperDates(days:days,selected:$selected,month:String(day.date.prefix(7)))
                    }
                    Spacer()
                    Menu {
                        ForEach(plates.keys.sorted(),id:\.self) { i in
                            Button(plates[i] ?? "") {
                                current = plates[i] ?? ""
                                withAnimation { proxy.scrollTo("plate-\(i)",anchor:.top) }
                            }
                        }
                    } label: {
                        HStack { Text(current.isEmpty ? "选版" : current).lineLimit(1); Image(systemName:"chevron.down") }
                    }.disabled(plates.isEmpty)
                }.font(.subheadline.weight(.medium)).padding(.horizontal,20).frame(minHeight:46)
                if let i = days.firstIndex(where:{ $0.id == selected }) {
                    HStack {
                        Button("上一期") { if days.indices.contains(i+1) { selected = days[i+1].id } }.disabled(i+1 == days.count)
                        Spacer()
                        Text("\(day.count) 篇").foregroundStyle(Color.detailText)
                        Spacer()
                        Button("下一期") { if i > 0 { selected = days[i-1].id } }.disabled(i == 0)
                    }.padding(.horizontal,20).font(.subheadline).frame(minHeight:44)
                }
                List {
                    Contents(issue:day,version:version,loaded:{ edition in
                        let rows = edition.articles
                        plates = [:]
                        for i in rows.indices where !rows[i].section.isEmpty && (i == 0 || rows[i].section != rows[i-1].section) {
                            plates[i] = rows[i].section
                        }
                        current = rows.first?.section ?? ""
                    },visiblePlate:{ current = $0 }).id(day.id+version)
                }.coordinateSpace(name:"paperRows").id(day.id)
            }
        }
    }
}

struct PaperDates: View {
    let days:[Issue]
    @Binding var selected:String
    @State var month:String
    @Environment(\.dismiss) private var dismiss
    private var months:[String] { Set(days.map { String($0.date.prefix(7)) }).sorted(by:>) }
    private var calendar:Calendar { Calendar(identifier:.gregorian) }
    var body: some View {
        let rows = days.filter { $0.date.hasPrefix(month) }
        let first = calendar.date(from:DateComponents(year:Int(month.prefix(4)),month:Int(month.suffix(2)),day:1)) ?? Date()
        let offset = (calendar.component(.weekday,from:first)+5)%7
        let count = calendar.range(of:.day,in:.month,for:first)?.count ?? 31
        let idx = months.firstIndex(of:month) ?? 0
        VStack(spacing:10) {
            HStack {
                Button { month = months[idx+1] } label: { Image(systemName:"chevron.left").frame(width:44,height:44) }.disabled(idx+1 >= months.count)
                Spacer()
                Picker("月份",selection:$month) {
                    ForEach(months,id:\.self) { Text($0).tag($0) }
                }.pickerStyle(.menu)
                Spacer()
                Button { month = months[idx-1] } label: { Image(systemName:"chevron.right").frame(width:44,height:44) }.disabled(idx == 0)
            }
            LazyVGrid(columns:Array(repeating:GridItem(.flexible(),spacing:0),count:7),spacing:3) {
                ForEach(["一","二","三","四","五","六","日"],id:\.self) { Text($0).font(.caption).foregroundStyle(Color.detailText) }
                ForEach(0..<offset,id:\.self) { _ in Color.clear.frame(height:42) }
                ForEach(1...count,id:\.self) { d in
                    let issue = rows.first { $0.number % 100 == d }
                    let active = issue?.id == selected
                    Button {
                        if let issue { selected = issue.id; dismiss() }
                    } label: {
                        Text(String(d)).font(.body.monospacedDigit()).frame(width:42,height:42)
                            .foregroundStyle(active ? Color(uiColor:.systemBackground) : issue == nil ? Color.secondary.opacity(0.42) : Color.readerAccent)
                            .background(active ? Color.readerAccent : .clear,in:Circle())
                    }.disabled(issue == nil)
                }
            }
            Spacer(minLength:0)
        }.padding(20).presentationDetents([.height(428),.large]).presentationDragIndicator(.visible)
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
