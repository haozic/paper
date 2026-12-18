import SwiftUI
import CoreText

@MainActor
final class Personal: ObservableObject {
    @Published private(set) var records = Records()
    @Published private(set) var downloads = [Issue]()
    @Published var problem: String?
    private var locked = false

    init() {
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
            downloads.removeAll { $0.id == book.id }
            downloads.insert(book.issue, at: 0)
        } catch { problem = "下载保存失败，请检查剩余空间" }
    }
    func remove(_ issue: Issue) {
        do {
            try FileManager.default.removeItem(at: LocalFiles.path(issue))
            downloads.removeAll { $0.id == issue.id }
        } catch { problem = "移除下载失败" }
    }
}

struct Home: View {
    @StateObject private var personal = Personal()
    @AppStorage("appearance") private var appearance = 0
    var body: some View {
        TabView {
            NavigationStack { Shelf() }.tabItem { Label("书架", systemImage: "books.vertical") }
            NavigationStack { CollectionPage() }.tabItem { Label("收藏", systemImage: "bookmark") }
            NavigationStack { SettingsPage() }.tabItem { Label("设置", systemImage: "gearshape") }
            NavigationStack { FindPage() }.tabItem { Label("搜索", systemImage: "magnifyingglass") }
        }
        .environmentObject(personal)
        .preferredColorScheme(appearance == 0 ? nil : (appearance == 1 ? .light : .dark))
        .task { await personal.reload() }
        .alert("知更助手", isPresented: Binding(get: { personal.problem != nil }, set: { if !$0 { personal.problem = nil } })) {
            Button("知道了") { personal.problem = nil }
        } message: { Text(personal.problem ?? "") }
    }
}

struct ArticleLink: View {
    let entry: Entry
    var mark: Mark? = nil
    var query = ""
    var extra = ""
    var body: some View {
        NavigationLink {
            OpenEntry(entry: entry, mark: mark, query: query)
        } label: {
            VStack(alignment: .leading, spacing: 6) {
                if let mark {
                    if !mark.note.isEmpty { Text(mark.note).font(.body) }
                    Text(mark.quote).font(mark.note.isEmpty ? .body : .subheadline)
                        .foregroundStyle(mark.note.isEmpty ? Color.primary : Color.secondary)
                        .lineLimit(3).padding(.leading, 10)
                        .overlay(alignment: .leading) { Capsule().fill(Ink.colors[mark.color]).frame(width: 3) }
                }
                Text(entry.article.t).font(mark == nil ? .headline : .subheadline).fixedSize(horizontal: false, vertical: true)
                Text([entry.subtitle, extra].filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(.caption).foregroundStyle(.secondary)
            }.padding(.vertical, 5)
        }
    }
}

struct OpenEntry: View {
    let entry: Entry
    let mark: Mark?
    let query: String
    @State private var book: Download?
    @State private var failed = false
    @State private var retry = 0
    var body: some View {
        Group {
            if let book, let i = book.edition.readable.firstIndex(where: { $0.u == entry.article.u }) {
                Reader(issue: book.issue, edition: book.edition, articles: book.edition.readable, index: i,
                       initialMark: mark, query: query)
            } else if failed || book != nil {
                Retry(message: "暂时无法打开原文") { retry += 1 }
            } else { ProgressView() }
        }
        .task(id: retry) {
            failed = false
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
    var body: some View {
        VStack(spacing: 0) {
            Picker("内容", selection: $selection) {
                Text("文章").tag(0)
                Text("笔记").tag(1)
                Text("下载").tag(2)
            }.pickerStyle(.segmented).padding(.horizontal)
            List {
                if selection == 0 { favorites }
                if selection == 1 { notes }
                if selection == 2 { DownloadList(query: text) }
            }
        }
        .navigationTitle("收藏")
        .searchable(text: $text, prompt: "搜索收藏")
        .onChange(of: selection) { _,_ in text = "" }
        .sheet(item: $editing, onDismiss: { tag = "" }) { TagEditor(entry: $0) }
        .sheet(item: $note) { NoteEditor(mark: $0) }
    }
    @ViewBuilder private var favorites: some View {
        let records = store.records
        let names = Set(records.tags.values.flatMap { $0 }).sorted()
        if !names.isEmpty || !tag.isEmpty {
            Picker("标签", selection: $tag) {
                Text("全部").tag("")
                ForEach(names, id: \.self) { Text($0).tag($0) }
            }
        }
        let rows = records.favorites.filter { entry in
            let labels = records.tags[entry.id] ?? []
            return (tag.isEmpty || labels.contains(tag)) && (text.isEmpty || entry.matches(text) || labels.joined().contains(text))
        }
        if rows.isEmpty { Text("暂无收藏文章").foregroundStyle(.secondary) }
        ForEach(rows) { entry in
            ArticleLink(entry: entry, extra: (records.tags[entry.id] ?? []).joined(separator: " · "))
                .swipeActions {
                    Button("移除", role: .destructive) {
                        store.change { $0.favorites.removeAll { $0.id == entry.id }; $0.tags[entry.id] = nil }
                        tag = ""
                    }
                    Button("标签") { editing = entry }.tint(.blue)
                }
                .contextMenu { Button("编辑标签") { editing = entry } }
        }
    }
    @ViewBuilder private var notes: some View {
        let rows = store.records.notes.filter { text.isEmpty || $0.note.contains(text) || $0.quote.contains(text) || $0.entry.matches(text) }
        if rows.isEmpty { Text("在正文中选中文字，划线或写想法").foregroundStyle(.secondary) }
        ForEach(rows) { item in
            ArticleLink(entry: item.entry, mark: item, extra: item.created.formatted(date: .abbreviated, time: .omitted))
                .swipeActions {
                    Button("删除", role: .destructive) { store.change { $0.notes.removeAll { $0.id == item.id } } }
                    Button("编辑") { note = item }.tint(.blue)
                }
                .contextMenu {
                    Button("编辑笔记") { note = item }
                    Button("复制摘录") { UIPasteboard.general.string = item.quote }
                }
        }
    }
}

struct DownloadList: View {
    @EnvironmentObject private var store: Personal
    let query: String
    var body: some View {
        if store.downloads.isEmpty { Text("在期刊目录中选择「下载本期」").foregroundStyle(.secondary) }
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
