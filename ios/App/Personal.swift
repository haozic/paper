import SwiftUI
import CoreText

@MainActor
final class Personal: ObservableObject {
    @Published private(set) var records = Records()
    @Published private(set) var downloads = [Issue]()
    @Published var problem: String?
    @Published var removed: Mark?
    @Published var draft: Mark? {
        didSet {
            if let draft { try? LocalFiles.write(draft,to:Self.draftURL) }
            else { try? FileManager.default.removeItem(at:Self.draftURL) }
        }
    }
    static let draftURL = LocalFiles.root.appending(path:"note-draft.json")
    func delete(_ mark:Mark) -> Bool {
        guard change({ $0.notes.removeAll { $0.id == mark.id } }) else { return false }
        removed = mark
        Task {
            try? await Task.sleep(for:.seconds(7))
            if removed?.id == mark.id { removed = nil }
        }
        return true
    }
    private var locked = false

    init() {
        draft = try? JSONDecoder().decode(Mark.self,from:Data(contentsOf:Self.draftURL))
        for file in ["sans.otf","round.ttf","serif.otf","kai.ttf"] {
            if let url = Bundle.main.url(forResource:file,withExtension:nil) {
                CTFontManagerRegisterFontsForURL(url as CFURL, .process, nil)
            }
        }
        if FileManager.default.fileExists(atPath: LocalFiles.personal.path) {
            do { records = try JSONDecoder().decode(Records.self, from: Data(contentsOf: LocalFiles.personal)) }
            catch {
                locked = true
                problem = "无法读取本机记录。为保护原文件，已暂停写入。"
            }
        }
    }

    @discardableResult
    func change(_ edit: (inout Records) -> Void) -> Bool {
        guard !locked else { problem = "本机记录暂时只读"; return false }
        var next = records
        edit(&next)
        do {
            try LocalFiles.write(next, to: LocalFiles.personal)
            records = next
            return true
        } catch { problem = "保存失败，请检查设备剩余空间"; return false }
    }

    func reload() async {
        downloads = await Task.detached { LocalFiles.list() }.value
    }
    func save(_ book: Download) {
        do {
            try LocalFiles.write(book, to: LocalFiles.path(book.issue))
            register(book.issue)
        } catch { problem = "下载保存失败，请检查剩余空间" }
    }
    func register(_ issue:Issue) {
        downloads.removeAll { $0.id == issue.id }
        downloads.insert(issue,at:0)
    }
    func remove(_ issue: Issue) {
        do {
            try FileManager.default.removeItem(at: LocalFiles.path(issue))
            try? FileManager.default.removeItem(at:SearchIndex.path(issue))
            downloads.removeAll { $0.id == issue.id }
        } catch { problem = "移除下载失败" }
    }
}

struct Home: View {
    @State private var showingReader = false
    @StateObject private var job = Downloads()
    @StateObject private var player = Player()
    @StateObject private var personal = Personal()
    @AppStorage("appearance") private var appearance = 0
    var body: some View {
        Group {
            if #available(iOS 18.0, *) {
                TabView {
                    Tab("书架",systemImage:"books.vertical") { NavigationStack { Shelf() } }
                    Tab("收藏",systemImage:"bookmark") { NavigationStack { CollectionPage() } }
                    Tab("设置",systemImage:"gearshape") { NavigationStack { SettingsPage() } }
                    Tab(role:.search) { NavigationStack { FindPage() } }
                }.playbackDock(player.playing && !player.readerVisible)
            } else {
                TabView {
                    NavigationStack { Shelf() }.tabItem { Label("书架",systemImage:"books.vertical") }
                    NavigationStack { CollectionPage() }.tabItem { Label("收藏",systemImage:"bookmark") }
                    NavigationStack { SettingsPage() }.tabItem { Label("设置",systemImage:"gearshape") }
                    NavigationStack { FindPage() }.tabItem { Label("搜索",systemImage:"magnifyingglass") }
                }.playbackDock(player.playing && !player.readerVisible)
            }
        }
        .overlay(alignment:.top) {
            if let removed = personal.removed {
                HStack {
                    Text("笔记已删除")
                    Button("撤销") {
                        if personal.change({ $0.update(removed) }) { personal.removed = nil }
                    }
                }.padding().floatingSurface(Capsule()).padding(.top,6)
            }
        }
        .onChange(of:player.returnToText) { _,_ in
            guard !player.readerVisible || player.readerIssue != player.issue?.id else { return }
            UserDefaults.standard.set(true,forKey:"followVoice")
            Task {
                try? await Task.sleep(for:.milliseconds(480))
                showingReader = player.playing && (!player.readerVisible || player.readerIssue != player.issue?.id)
            }
        }
        .fullScreenCover(isPresented:$showingReader) {
            NavigationStack {
                if let issue = player.issue,let edition = player.edition,player.current != nil {
                    Reader(issue:issue,edition:edition,articles:player.articles,index:player.index)
                        .toolbar { ToolbarItem(placement:.topBarLeading) { ClosePanel { showingReader = false } } }
                        .sheet(isPresented:$player.presented) { PlayerPage() }
                } else { Button("返回") { showingReader = false } }
            }
        }
        .sheet(isPresented:Binding(get:{ player.presented && !showingReader },set:{ player.presented = $0 })) { PlayerPage() }
        .environment(\.locale,Locale(identifier:"zh-Hans"))
        .environmentObject(job)
        .environmentObject(player)
        .environmentObject(personal)
        .onChange(of:player.error) { _,error in if let error { personal.problem = error; player.error = nil } }
        .preferredColorScheme(appearance == 0 ? nil : (appearance == 1 ? .light : .dark))
        .task {
            await personal.reload()
            if UserDefaults.standard.bool(forKey:"autoOffline") {
                let ids = UserDefaults.standard.string(forKey:"sources") ?? allSources
                job.begin(personal,sources:Publication.allCases.filter { enabled(ids,$0) },latest:true)
            }
        }
        .alert("知更助手", isPresented: Binding(get: { personal.problem != nil }, set: { if !$0 { personal.problem = nil } })) {
            Button("知道了") { personal.problem = nil }
        } message: { Text(personal.problem ?? "") }
    }
}

func highlighted(_ line:String,_ query:String) -> AttributedString {
    var value = AttributedString(line)
    if !query.isEmpty,let range = value.range(of:query,options:.caseInsensitive) {
        value[range].backgroundColor = Color.selectionFill
        value[range].foregroundColor = Color.selectedInk
    }
    return value
}

struct ArticleLink: View {
    let entry: Entry
    var mark: Mark? = nil
    var query = ""
    var extra = ""
    var snippet = ""
    var compact = false
    var body: some View {
        NavigationLink {
            OpenEntry(entry: entry, mark: mark, query: query)
        } label: {
            VStack(alignment: .leading, spacing: 6) {
                if let mark {
                    NotePreview(mark:mark)
                }
                if !compact { Text(highlighted(entry.article.t,query)).font(mark == nil ? .headline : .subheadline).fixedSize(horizontal: false, vertical: true) }
                if !snippet.isEmpty {
                    let value = highlighted(snippet,query)
                    Text(value).font(.subheadline).lineLimit(3).foregroundStyle(Color.detailText)
                }
                Text([entry.subtitle, extra].filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(.caption).foregroundStyle(Color.detailText)
            }.padding(.vertical, 5)
        }
    }
}

struct OpenEntry: View {
    let entry: Entry
    let mark: Mark?
    let query: String
    var available: Download? = nil
    @State private var book: Download?
    @State private var failed = false
    @State private var retry = 0
    var body: some View {
        Group {
            if let book = book ?? available, let i = book.edition.readable.firstIndex(where: { $0.u == entry.article.u }) {
                Reader(issue: book.issue, edition: book.edition, articles: book.edition.readable, index: i,
                       initialMark: mark, query: query)
            } else if failed || book != nil {
                Retry(message: "暂时无法打开原文") { retry += 1 }
            } else { ProgressView() }
        }
        .task(id: retry) {
            failed = false
            guard book == nil else { return }
            if let available { book = available; return }
            do { book = try await Library.resolve(entry) }
            catch { if !Task.isCancelled { failed = true } }
        }
    }
}

struct CollectionPage: View {
    @EnvironmentObject private var store: Personal
    @State private var selection = 0
    @State private var text = ""
    @State private var tag = ""
    @State private var editing: Entry?
    @State private var note: Mark?
    @State private var sharing: Mark?
    @State private var source = ""
    @State private var recentOnly = false
    @State private var articleID = ""
    @AppStorage("byArticle") private var byArticle = false
    @State private var rename = false
    @State private var newTag = ""
    @State private var removed:Entry?
    @State private var oldTags:[String] = []
    @State private var wasPinned = false
    @State private var untagged = false
    var body: some View {
        VStack(spacing: 0) {
            Picker("内容", selection: $selection) {
                Text("文章 \(store.records.favorites.count)").tag(0)
                Text("笔记 \(store.records.notes.count)").tag(1)
                Text("下载 \(store.downloads.count)").tag(2)
            }.pickerStyle(.segmented).padding(.horizontal)
            List {
                if selection == 0 { favorites }
                if selection == 1 { notes }
                if selection == 2 { DownloadList(query: text) }
            }
        }
        .background(Color.pageBase)
        .navigationTitle("收藏")
        .safeAreaInset(edge:.bottom) {
            if let removed {
                HStack {
                    Text("已移除收藏")
                    Button("撤销") {
                        if store.change({ data in
                            guard !data.favorites.contains(where:{ $0.id == removed.id }) else { return }
                            data.favorites.insert(removed,at:0)
                            data.tags[removed.id] = oldTags
                            if wasPinned { data.pinned?.insert(removed.id) }
                        }) { self.removed = nil }
                    }
                }.padding().floatingSurface(Capsule())
                    .task(id:removed.id) {
                        do { try await Task.sleep(for:.seconds(7)); self.removed = nil } catch {}
                    }
            }
        }
        .alert("重命名标签",isPresented:$rename) {
            TextField("标签名称",text:$newTag)
            Button("取消",role:.cancel) {}
            Button("保存") {
                let value = String(newTag.trimmingCharacters(in:.whitespacesAndNewlines).prefix(30))
                if !value.isEmpty && store.change({ $0.renameTag(tag,to:value) }) { tag = value }
            }
        } message:{ Text("使用已有的标签名称会合并两个标签。") }
        .searchable(text: $text, prompt: "搜索收藏")
        .toolbar {
            if selection != 2 {
                Menu {
                    Picker("刊物",selection:$source) {
                        Text("全部刊物").tag("")
                        ForEach(Publication.allCases) { Text($0.name).tag($0.id) }
                    }
                    if selection == 1 {
                        Toggle("按文章分组",isOn:$byArticle)
                        Toggle("近 30 天",isOn:$recentOnly)
                        if !articleID.isEmpty { Button("取消本篇筛选") { articleID = "" } }
                        Button("随机回顾",systemImage:"shuffle") { note = store.records.notes.randomElement() }
                    } else { Toggle("仅未加标签",isOn:$untagged) }
                } label: { Label("筛选",systemImage:source.isEmpty && !recentOnly && articleID.isEmpty && !untagged ? "line.3.horizontal.decrease.circle" : "line.3.horizontal.decrease.circle.fill") }
            }
        }
        .onChange(of: selection) { _,_ in text = ""; articleID = ""; recentOnly = false; untagged = false }
        .onChange(of:untagged) { _,value in if value { tag = "" } }
        .sheet(item:$sharing) { QuoteCard(mark:$0) }
        .sheet(item: $editing, onDismiss: { tag = "" }) { TagEditor(entry: $0) }
        .sheet(item: $note) { NoteEditor(mark: $0) }
    }
    @ViewBuilder private var favorites: some View {
        let records = store.records
        let names = Set(records.tags.values.flatMap { $0 }).sorted()
        if !untagged && (!names.isEmpty || !tag.isEmpty) {
            HStack {
                ScrollView(.horizontal) {
                    HStack {
                        ForEach([""]+names,id:\.self) { name in
                            Button(name.isEmpty ? "全部" : name) { tag = name }
                                .buttonStyle(.bordered).buttonBorderShape(.capsule)
                                .tint(tag == name ? Color.readerAccent : Color.secondary)
                        }
                    }
                }.scrollIndicators(.hidden)
                if !tag.isEmpty {
                    Menu {
                        Button("重命名或合并",systemImage:"pencil") { newTag = tag; rename = true }
                        Button("删除此标签",systemImage:"trash",role:.destructive) {
                            if store.change({ $0.renameTag(tag,to:"") }) { tag = "" }
                        }
                    } label: { Image(systemName:"ellipsis.circle").frame(width:44,height:44) }
                }
            }.buttonStyle(.borderless)
        }
        let rows = records.favorites.filter { entry in
            let labels = records.tags[entry.id] ?? []
            return (source.isEmpty || source == entry.source.id) && (!untagged || labels.isEmpty) && (tag.isEmpty || labels.contains(tag)) && (text.isEmpty || entry.matches(text) || labels.joined().contains(text))
        }
        if rows.isEmpty { ContentUnavailableView("暂无收藏文章",systemImage:"bookmark",description:Text("在正文页轻点书签即可收藏。")) }
        let pins = records.pinned ?? []
        ForEach(rows.filter { pins.contains($0.id) } + rows.filter { !pins.contains($0.id) }) { entry in
            ArticleLink(entry: entry, extra: (pins.contains(entry.id) ? "置顶 · " : "") + (records.tags[entry.id] ?? []).joined(separator: " · "))
                .swipeActions {
                    Button("移除", role: .destructive) {
                        if store.change({ $0.favorites.removeAll { $0.id == entry.id }; $0.tags[entry.id] = nil; $0.pinned?.remove(entry.id) }) {
                            removed = entry
                            oldTags = records.tags[entry.id] ?? []
                            wasPinned = pins.contains(entry.id)
                        }
                        tag = ""
                    }
                    Button("标签") { editing = entry }.tint(.indigo)
                }
                .contextMenu {
                    Button("编辑标签",systemImage:"tag") { editing = entry }
                    Button(pins.contains(entry.id) ? "取消置顶":"置顶",systemImage:"pin") {
                        store.change { data in
                            var next = pins
                            if !next.insert(entry.id).inserted { next.remove(entry.id) }
                            data.pinned = next
                        }
                    }
                }
        }
    }
    @ViewBuilder private var notes: some View {
        if let draft = store.draft {
            Button("继续上次草稿",systemImage:"pencil") { note = draft }
        }
        if !articleID.isEmpty { Button("取消本篇筛选") { articleID = "" } }
        let rows = store.records.notes.filter { item in
            (source.isEmpty || item.entry.source.id == source) &&
            (articleID.isEmpty || articleID == item.entry.id) &&
            (!recentOnly || Date().timeIntervalSince(item.created) <= 30*86400) &&
            (text.isEmpty || item.note.contains(text) || item.quote.contains(text) || item.entry.matches(text))
        }
        if rows.isEmpty { ContentUnavailableView("暂无笔记",systemImage:"pencil.line",description:Text("长按正文，划线或写想法。")) }
        Picker("排列",selection:$byArticle) {
            Text("按时间").tag(false)
            Text("按文章").tag(true)
        }.pickerStyle(.segmented)
        if byArticle {
            let groups = Dictionary(grouping:rows,by:{ $0.entry.id })
            let ids = groups.keys.sorted { (groups[$0]?.first?.created ?? .distantPast) > (groups[$1]?.first?.created ?? .distantPast) }
            ForEach(ids,id:\.self) { id in
                if let group = groups[id],let first = group.first {
                    Section {
                        ForEach(group.sorted { ($0.paragraph,$0.offset) < ($1.paragraph,$1.offset) }) { item in noteRow(item) }
                    } header:{
                        HStack {
                            Text(first.entry.article.t).font(.headline).foregroundStyle(Color.pageText).textCase(nil)
                            Spacer()
                            ShareLink(item:group.map(\.markdown).joined(separator:"\n\n")) { Image(systemName:"square.and.arrow.up").frame(width:44,height:44) }
                        }
                    }
                }
            }
        } else { ForEach(rows.sorted { $0.created > $1.created }) { item in noteRow(item) } }
    }
    private func noteRow(_ item:Mark) -> some View {
            ArticleLink(entry: item.entry, mark: item,compact:byArticle)
                .swipeActions {
                    Button("删除", role: .destructive) { _ = store.delete(item) }
                    Button("编辑") { note = item }.tint(.indigo)
                }
                .contextMenu {
                    Button("编辑笔记") { note = item }
                    Button("只看本篇") { articleID = item.entry.id }
                    ShareLink(item:store.records.notes.filter { $0.entry.id == item.entry.id }.map(\.markdown).joined(separator:"\n\n")) { Label("分享本篇 Markdown",systemImage:"doc.text") }
                    Button("分享摘录") { sharing = item }
                    Button("复制摘录") { UIPasteboard.general.string = item.quote }
                }
    }
}

struct DownloadList: View {
    @EnvironmentObject private var store: Personal
    let query: String
    var body: some View {
        if store.downloads.isEmpty { Text("在期刊目录中选择「下载本期」").foregroundStyle(Color.detailText) }
        ForEach(store.downloads.filter { query.isEmpty || ($0.source.name + $0.label).contains(query) }) { issue in
            NavigationLink {
                List { Contents(issue: issue, version: "offline") }.navigationTitle(issue.label)
            } label: {
                Label(issue.source.name + " · " + issue.label, systemImage: "arrow.down.circle.fill")
            }.swipeActions { Button("移除", role: .destructive) { store.remove(issue) } }
        }
    }
}

struct TagEditor: View {
    let entry: Entry
    @EnvironmentObject private var store: Personal
    @Environment(\.dismiss) private var dismiss
    @State private var selected = Set<String>()
    @State private var name = ""
    var body: some View {
        NavigationStack {
            List {
                Section(entry.article.t) {
                    TextField("新标签", text: $name).onSubmit { add() }
                    if !name.isEmpty { Button("添加「\(name)」") { add() } }
                }
                ForEach(Set(store.records.tags.values.flatMap { $0 }).union(selected).sorted(), id: \.self) { label in
                    Button {
                        if !selected.insert(label).inserted { selected.remove(label) }
                    } label: {
                        Label(label, systemImage: selected.contains(label) ? "checkmark.circle.fill" : "circle")
                    }
                }
            }.navigationTitle("文章标签").navigationBarTitleDisplayMode(.inline)
            .onAppear { selected = Set(store.records.tags[entry.id] ?? []) }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("完成") {
                        add()
                        if store.change({ $0.tags[entry.id] = selected.sorted() }) { dismiss() }
                    }
                }
            }
        }.presentationDetents([.medium,.large])
    }
    private func add() {
        let label = name.trimmingCharacters(in: .whitespacesAndNewlines)
        if !label.isEmpty { selected.insert(String(label.prefix(30))) }
        name = ""
    }
}

private extension View {
    @ViewBuilder func playbackDock(_ active:Bool) -> some View {
        if #available(iOS 26.1, *) {
            self.tabViewBottomAccessory(isEnabled:active) { MiniPlayer() }
        } else {
            self.safeAreaInset(edge:.bottom) {
                if active { MiniPlayer().floatingSurface(Capsule()).frame(maxWidth:600).padding(.horizontal).padding(.bottom,54) }
            }
        }
    }
}
