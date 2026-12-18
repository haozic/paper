import SwiftUI

struct Reader: View {
    let issue: Issue
    let edition: Edition
    let articles: [Article]
    @State var index: Int
    var initialMark: Mark? = nil
    var query = ""
    @EnvironmentObject private var store: Personal
    @Environment(\.scenePhase) private var phase
    @StateObject private var voice = Narrator()
    init(issue: Issue, edition: Edition, articles: [Article], index: Int, initialMark: Mark? = nil, query: String = "") {
        self.issue = issue
        self.edition = edition
        self.articles = articles
        self._index = State(initialValue:index)
        self.initialMark = initialMark
        self.query = query
    }
    @State private var blocks: [Paragraph] = []
    @State private var editing: Mark?
    @State private var settings = false
    @State private var tagging = false
    @State private var pendingPlay = false
    @State private var position: Int?
    @State private var since: Date?
    @State private var tracking: Entry?
    @State private var match = 0
    @AppStorage("font") private var face = ""
    @AppStorage("size") private var size = 19.0
    @AppStorage("spacing") private var spacing = 0.42
    @AppStorage("speed") private var speed = 1.0
    @AppStorage("autoplay") private var autoplay = true
    private var article: Article { articles[index] }
    private var entry: Entry { Entry(source:issue.source,article:article) }
    private var favorite: Bool { store.records.favorites.contains { $0.id == entry.id } }
    private var matches: [Int] {
        query.isEmpty ? [] : blocks.indices.filter { blocks[$0].text.localizedStandardContains(query) }
    }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment:.leading,spacing:15) {
                    Text(article.t).font(.title2.bold()).multilineTextAlignment(.center)
                        .frame(maxWidth:.infinity).padding(.top,18).id(-1)
                    Text([article.author,issue.label].filter { !$0.isEmpty }.joined(separator:" · "))
                        .font(.subheadline).foregroundStyle(.secondary)
                        .multilineTextAlignment(.center).frame(maxWidth:.infinity).padding(.bottom,12)
                    ForEach(Array(blocks.enumerated()),id:\.offset) { i, block in
                        paragraph(i, block).id(i)

                    }
                }.scrollTargetLayout().frame(maxWidth:680).padding(.horizontal,22).padding(.bottom,35).frame(maxWidth:.infinity)
            }
            .scrollPosition(id:$position,anchor:.top)
            .id(article.u)
            .safeAreaInset(edge:.bottom) {
                if voice.playing || !matches.isEmpty {
                    HStack {
                        if voice.playing {
                            Button(voice.paused ? "继续" : "暂停") { voice.toggle() }
                            Button("停止") { voice.stop() }
                        }
                        Spacer()
                        if !matches.isEmpty {
                            Button("下一处 \(match+1)/\(matches.count)") {
                                match = (match+1) % matches.count
                                proxy.scrollTo(matches[match],anchor:.center)
                            }
                        }
                    }.padding().background(.thinMaterial)
                }
            }
            .task(id:article.u) {
                let current = entry
                let raw = edition.bodies[current.article.u] ?? ""
                let parsed = await Task.detached { Paragraph.parse(raw,article:current.article) }.value
                guard !Task.isCancelled else { return }
                blocks = parsed
                tracking = current
                since = Date()
                store.change { $0.visit(current, at: Date()) }
                var target = store.records.positions[current.id] ?? -1
                if let note = initialMark, note.entry.id == current.id {
                    target = parsed.indices.first(where: { i in
                        i == note.paragraph && parsed[i].text.replacingOccurrences(of:"**",with:"").contains(note.quote)
                    }) ?? parsed.firstIndex(where: { $0.text.contains(note.quote) }) ?? target
                } else if let hit = parsed.firstIndex(where: { !query.isEmpty && $0.text.localizedStandardContains(query) }) { target = hit }
                if pendingPlay { pendingPlay = false; play() }
                await Task.yield()
                if !Task.isCancelled { proxy.scrollTo(parsed.indices.contains(target) && target > 0 ? target : -1,anchor:.top) }
                while !Task.isCancelled {
                    do { try await Task.sleep(for:.seconds(30)) } catch { break }
                    flush()
                }
            }
        }
        .navigationTitle(issue.source.name).navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden,for:.tabBar)
        .toolbar { controls }
        .sheet(item:$editing) { NoteEditor(mark:$0) }
        .sheet(isPresented:$tagging) { TagEditor(entry:entry) }
        .onChange(of:speed) { _,_ in voice.speed = speed }
        .sheet(isPresented:$settings) {
            NavigationStack { SettingsPage().navigationBarTitleDisplayMode(.inline)
                .toolbar { Button("完成") { settings = false } } }
                .presentationDetents([.medium,.large])
        }
        .onChange(of:phase) { _,next in
            if next == .active { since = Date() }
            else { flush(); since = nil }
        }
        .onDisappear { flush(); since = nil; voice.finished = nil; voice.stop() }
    }

    @ViewBuilder private func paragraph(_ i: Int, _ block: Paragraph) -> some View {
        if let url = block.image {
            AsyncImage(url:url) { phase in
                switch phase {
                case .success(let image): image.resizable().scaledToFit()
                case .failure: Label("图片暂不可用",systemImage:"photo").foregroundStyle(.secondary)
                default: ProgressView()
                }
            }.frame(maxWidth:.infinity)
        } else {
            let notes = store.records.notes.filter { $0.entry.id == entry.id && $0.paragraph == i }
            Selectable(block:block,entry:entry,number:i,marks:notes,face:face,size:size,spacing:spacing,hit:query,
                       edit:{ editing = $0 }, save:{ mark in store.change { $0.update(mark) } })
        }
    }

    @ToolbarContentBuilder private var controls: some ToolbarContent {
        ToolbarItemGroup(placement:.topBarTrailing) {
            Button {
                let current = entry
                if favorite {
                    store.change { r in r.favorites.removeAll { $0.id == current.id }; r.tags[current.id] = nil }
                } else if store.change({ $0.favorites.insert(current,at:0) }) { tagging = true }
            } label: { Label("收藏",systemImage:favorite ? "bookmark.fill" : "bookmark") }
            Menu {
                Button("阅读设置",systemImage:"textformat.size") { settings = true }
                if favorite { Button("编辑标签",systemImage:"tag") { tagging = true } }
                if !store.downloads.contains(where: { $0.id == issue.id }) {
                    Button("下载本期正文",systemImage:"arrow.down.circle") { store.save(Download(issue:issue,edition:edition)) }
                }
                if let link = URL(string:article.u) { ShareLink(item:link,subject:Text(article.t)) }
            } label: { Label("更多",systemImage:"ellipsis.circle") }
        }
        ToolbarItemGroup(placement:.bottomBar) {
            Button { move(index-1) } label: { Label("上一篇",systemImage:"chevron.left") }.disabled(index == 0)
            Spacer()
            Menu {
                ForEach(articles.indices,id:\.self) { i in
                    Button { move(i) } label: {
                        if i == index { Label(articles[i].t,systemImage:"checkmark") }
                        else { Text(articles[i].t) }
                    }
                }
            } label: { Text("目录 \(index+1)/\(articles.count)") }
            Spacer()
            Button { if voice.playing { voice.toggle() } else { play() } } label: {
                Label("朗读",systemImage:voice.playing && !voice.paused ? "pause.fill" : "headphones")
            }.disabled(blocks.isEmpty)
            Spacer()
            Button { move(index+1) } label: { Label("下一篇",systemImage:"chevron.right") }.disabled(index+1==articles.count)
        }
    }

    private func play() {
        voice.finished = {
            if autoplay && index+1 < articles.count { move(index+1,continuing:true) }
        }
        voice.start(article.t,blocks:blocks,speed:speed)
    }

    private func move(_ next: Int, continuing: Bool = false) {
        guard articles.indices.contains(next), next != index else { return }
        flush()
        tracking = nil
        voice.stop()
        position = nil
        match = 0
        blocks = []
        pendingPlay = continuing
        index = next
    }

    private func flush() {
        guard let tracking, let start = since else { return }
        let now = Date()
        let seconds = Int(now.timeIntervalSince(start))
        since = now
        let first = position
        store.change { data in
            if seconds > 0 { data.visit(tracking,at:now,seconds:seconds) }
            if let first { data.positions[tracking.id] = first }
        }
    }
}
