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
    @EnvironmentObject private var voice:Player
    @AppStorage("followVoice") private var follow = true
    private var listening:Bool { voice.current?.u == article.u }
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
    @State private var hidden = false
    @State private var photo: URL?
    @State private var settings = false
    @State private var contents = false
    @State private var speech = false
    @Environment(\.colorScheme) private var scheme
    @AppStorage("paper") private var paper = 4
    @AppStorage("margin") private var margin = 22
    @AppStorage("indent") private var indent = true
    private var sheetColor:Color { Color.paper(paper,scheme) }
    private var notes:[Mark] {
        store.records.notes.filter { $0.entry.id == entry.id }.sorted { ($0.paragraph,$0.offset) < ($1.paragraph,$1.offset) }
    }
    @State private var tagging = false
    @State private var position: Int?
    @State private var progress = 0
    @State private var viewportHeight: CGFloat = 0
    @ScaledMetric(relativeTo:.title2) private var titleSize:CGFloat = 25
    @State private var since: Date?
    @State private var tracking: Entry?
    @State private var lastTouch = Date()
    @State private var match = 0
    @AppStorage("font") private var face = ""
    @AppStorage("size") private var size = 19.0
    @AppStorage("spacing") private var spacing = 0.42
    private var article: Article { articles[index] }
    private var entry: Entry { Entry(source:issue.source,article:article) }
    private var favorite: Bool { store.records.favorites.contains { $0.id == entry.id } }
    private var matches: [Int] {
        query.isEmpty ? [] : blocks.indices.filter { blocks[$0].text.replacingOccurrences(of:"**",with:"").localizedStandardContains(query) }
    }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment:.leading,spacing:15) {
                    Text(article.t).font(.system(size:titleSize,weight:.bold)).foregroundStyle(Color.pageText).lineSpacing(6).multilineTextAlignment(.center)
                        .frame(maxWidth:.infinity).padding(.top,18).id(-1)
                    Text([article.author,issue.source.name,issue.label].filter { !$0.isEmpty }.joined(separator:" · "))
                        .font(.subheadline).foregroundStyle(Color.detailText)
                        .multilineTextAlignment(.center).frame(maxWidth:.infinity).padding(.bottom,12)
                    ForEach(Array(blocks.enumerated()),id:\.offset) { i, block in
                        paragraph(i, block).id(i)

                    }
                }
                .scrollTargetLayout()
                .frame(maxWidth:680).padding(.horizontal,CGFloat(margin)).padding(.bottom,120).frame(maxWidth:.infinity)
                .background { Color.clear.contentShape(Rectangle()).onTapGesture { toggleChrome() } }
                .onGeometryChange(for:Int.self) { geometry in
                    let frame = geometry.frame(in:.named("readerViewport"))
                    guard viewportHeight > 0 else { return 0 }
                    return Records.percent(offset:Double(-frame.minY),height:Double(frame.height),viewport:Double(viewportHeight))
                } action: { value in progress = value }
            }
            .simultaneousGesture(DragGesture(minimumDistance:8).onChanged { _ in lastTouch = Date() })
            .coordinateSpace(name:"readerViewport")
            .onGeometryChange(for:CGFloat.self) { $0.size.height } action: { viewportHeight = $0 }
            .scrollPosition(id:$position,anchor:.top)
            .id(article.u)
            .background(sheetColor.ignoresSafeArea())
            .overlay(alignment:.bottomTrailing) {
                if !hidden && progress > 4 && (position ?? -1) >= 0 {
                    Button { withAnimation { proxy.scrollTo(-1,anchor:.top) } } label: {
                        Image(systemName:"arrow.up").font(.body.bold()).frame(width:44,height:44)
                            .foregroundStyle(Color.pageText).floatingSurface(Circle())
                            .overlay { Circle().trim(from:0,to:CGFloat(progress)/100).stroke(Color.readerAccent,lineWidth:2).rotationEffect(.degrees(-90)) }
                    }.accessibilityLabel("返回顶部").padding().padding(.bottom,voice.playing || !matches.isEmpty ? 110 : 64)
                }
            }
            .overlay(alignment:.bottom) {
                if !hidden { bottomBar(proxy) }
            }
            .sheet(isPresented:$contents) {
                ArticlePanel(articles:articles,index:index,notes:notes,select:{ i in
                    contents = false
                    move(i)
                },jump:{ mark in
                    contents = false
                    proxy.scrollTo(mark.paragraph,anchor:.center)
                })
            }
            .onChange(of:voice.paragraph) { _,value in
                if follow && listening && value >= 0 { withAnimation { proxy.scrollTo(value,anchor:.center) } }
            }
            .onChange(of:voice.current?.u) { old,next in
                if follow && old == article.u, let i = articles.firstIndex(where: { $0.u == next }) { move(i) }
            }
            .task(id:article.u) { await openArticle(proxy) }
        }
        .navigationTitle("").navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden,for:.tabBar)
        .toolbar(hidden ? .hidden : .visible,for:.navigationBar)
        .toolbar {
            ToolbarItem(placement:.topBarTrailing) {
                HStack {
                    Button(action:bookmark) { Label("收藏",systemImage:favorite ? "bookmark.fill" : "bookmark").foregroundStyle(favorite ? Color.readerAccent : Color.pageText) }
                    Menu {
                        Button("上一篇",systemImage:"chevron.left") { move(index-1) }.disabled(index == 0)
                        Button("朗读设置",systemImage:"waveform") { showVoice() }
                        if favorite { Button("编辑标签",systemImage:"tag") { tagging = true } }
                        if !store.downloads.contains(where:{ $0.id == issue.id }) {
                            Button("下载本期正文",systemImage:"arrow.down.circle") { store.save(Download(issue:issue,edition:edition)) }
                        }
                        if let link = URL(string:article.u) { ShareLink(item:link,subject:Text(article.t)) }
                    } label: { Label("更多",systemImage:"ellipsis.circle").foregroundStyle(Color.pageText) }
                }
            }
        }
        .fullScreenCover(isPresented:Binding(get:{photo != nil},set:{ if !$0 { photo = nil } })) {
            if let photo { ImagePreview(url:photo) }
        }
        .sheet(item:$editing) { NoteEditor(mark:$0) }
        .sheet(isPresented:$tagging) { TagEditor(entry:entry) }
        .sheet(isPresented:$speech) {
            NavigationStack { VoicePanel().toolbar { ClosePanel { speech = false } } }
        }
        .sheet(isPresented:$settings) {
            ScrollView {
                VStack(spacing:6) {
                    HStack {
                        Text("阅读设置").font(.headline)
                        Spacer()
                        ClosePanel { settings = false }
                    }
                    ReadingControls()
                }.padding(.horizontal,24).padding(.vertical,14)
            }.scrollBounceBehavior(.basedOnSize).presentationBackground(sheetColor)
                .presentationDetents([.height(365),.large]).presentationDragIndicator(.visible)
        }
        .onChange(of:phase) { _,next in
            if next == .active { since = Date() }
            else { flush(); since = nil }
        }
        .onAppear { voice.readerVisible = true }
        .onDisappear { flush(); since = nil; voice.readerVisible = false }
    }

    private func toggleChrome() {
        guard editing == nil else { return }
        hidden.toggle()
    }

    private func bottomBar(_ proxy: ScrollViewProxy) -> some View {
        VStack(spacing:0) {
            if voice.playing || !matches.isEmpty {
                HStack {
                    if voice.playing {
                        Button { voice.toggle() } label: { Label(voice.paused ? "继续" : "暂停",systemImage:voice.paused ? "play.fill" : "pause.fill") }
                        if matches.isEmpty { Button("停止") { voice.stop() } }
                        Button { voice.presented = true } label: { Image(systemName:"list.bullet") }.accessibilityLabel("播放队列")
                    }
                    Spacer()
                    if !matches.isEmpty {
                        Button { match = (match + matches.count - 1) % matches.count; proxy.scrollTo(matches[match],anchor:.center) } label: { Image(systemName:"chevron.up") }.accessibilityLabel("上一处")
                        Button("下一处 \(match+1)/\(matches.count)") {
                            match = (match+1) % matches.count
                            proxy.scrollTo(matches[match],anchor:.center)
                        }
                    }
                }.font(.subheadline).padding(.horizontal).frame(minHeight:44)
            }
            controls
        }.floatingSurface(RoundedRectangle(cornerRadius:30,style:.continuous))
            .frame(maxWidth:560).padding(.horizontal,14).padding(.bottom,4)
    }

    private func openArticle(_ proxy: ScrollViewProxy) async {
        let current = entry
        let raw = edition.bodies[current.article.u] ?? ""
        let parsed = await Task.detached { Paragraph.parse(raw,article:current.article) }.value
        guard !Task.isCancelled else { return }
        blocks = parsed
        tracking = current
        since = Date()
        lastTouch = Date()
        store.change { $0.visit(current, at: Date()) }
        var target = store.records.positions[current.id] ?? -1
        if let note = initialMark, note.entry.id == current.id {
            target = parsed.indices.first(where: { i in
                i == note.paragraph && parsed[i].text.replacingOccurrences(of:"**",with:"").contains(note.quote)
            }) ?? parsed.firstIndex(where: { $0.text.contains(note.quote) }) ?? target
        } else if let hit = parsed.firstIndex(where: { !query.isEmpty && $0.text.replacingOccurrences(of:"**",with:"").localizedStandardContains(query) }) { target = hit }
        if follow && listening && query.isEmpty && initialMark == nil { target = voice.paragraph }
        await Task.yield()
        if !Task.isCancelled { proxy.scrollTo(parsed.indices.contains(target) && target > 0 ? target : -1,anchor:.top) }
        while !Task.isCancelled {
            do { try await Task.sleep(for:.seconds(30)) } catch { break }
            flush()
        }
    }

    @ViewBuilder private func paragraph(_ i: Int, _ block: Paragraph) -> some View {
        if i == 0 && block.text.replacingOccurrences(of:"**",with:"") == article.t + "※" {
            Color.clear.frame(height:0)
        } else if let url = block.image {
            AsyncImage(url:url) { phase in
                switch phase {
                case .success(let image): image.resizable().scaledToFit().onTapGesture { photo = url }
                case .failure: Label("图片暂不可用",systemImage:"photo").foregroundStyle(.secondary)
                default: ProgressView()
                }
            }.frame(maxWidth:.infinity)
        } else {
            let notes = store.records.notes.filter { $0.entry.id == entry.id && $0.paragraph == i }
            Selectable(block:block,entry:entry,number:i,marks:notes,face:face,size:size,spacing:spacing,hit:query,indent:indent,tap:toggleChrome,listen:{ play(i) },
                       edit:{ editing = $0 }, save:{ mark in store.change { $0.update(mark) } })
                .background(listening && voice.paragraph == i ? Color.selectionFill : .clear,in:RoundedRectangle(cornerRadius:6))
        }
    }

    private func bookmark() {
        let current = entry
        if favorite {
            store.change { r in r.favorites.removeAll { $0.id == current.id }; r.tags[current.id] = nil }
        } else if store.change({ $0.favorites.insert(current,at:0) }) { tagging = true }
    }
    private func showVoice() { speech = true }
    private var controls: some View {
        HStack(spacing:0) {
            tool("目录","list.bullet") { contents = true }
            tool("阅读设置","textformat.size") { settings = true }
            tool(listening ? "播放器" : "朗读",listening ? "waveform" : "headphones") {
                if listening { voice.presented = true } else { play() }
            }.disabled(blocks.isEmpty)
            if index+1 == articles.count {
                tool("本期完","checkmark.circle") { contents = true }
            } else {
                tool("下一篇","chevron.right") { move(index+1) }
            }
        }.padding(.horizontal,6)
    }
    private func tool(_ title:String,_ icon:String,action:@escaping ()->Void) -> some View {
        Button(action:action) {
            VStack(spacing:4) {
                Image(systemName:icon).font(.system(size:19,weight:.medium)).frame(height:23)
                Text(title).font(.caption2).lineLimit(1).minimumScaleFactor(0.75)
            }.frame(maxWidth:.infinity,minHeight:58).contentShape(Rectangle())
        }.buttonStyle(.plain).foregroundStyle(voice.playing && icon == "waveform" ? Color.selectedInk : Color.pageText)
    }

    private func play(_ paragraph:Int? = nil) {
        voice.start(issue,edition,index:index,from:paragraph)
    }

    private func move(_ next: Int) {
        guard articles.indices.contains(next), next != index else { return }
        flush()
        tracking = nil
        position = nil
        progress = 0
        match = 0
        blocks = []
        index = next
    }

    private func flush() {
        guard let tracking, let start = since else { return }
        let now = Date()
        let seconds = listening && !voice.paused ? 0 : Int(min(now,lastTouch.addingTimeInterval(120)).timeIntervalSince(start))
        since = now
        let first = position ?? -1
        store.change { data in
            if seconds > 0 { data.visit(tracking,at:now,seconds:seconds) }
            data.remember(tracking.id,position:first,total:blocks.count,percent:progress)
        }
    }
}

struct ImagePreview:View {
    let url:URL
    @Environment(\.dismiss) private var dismiss
    @State private var scale = 1.0
    @State private var saved = 1.0
    var body:some View {
        GeometryReader { geo in
            ScrollView([.horizontal,.vertical]) {
                AsyncImage(url:url) { result in
                    if let image = result.image { image.resizable().scaledToFit() }
                    else if result.error != nil { Text("无法加载图片").foregroundStyle(.white) }
                    else { ProgressView().tint(.white) }
                }.frame(width:geo.size.width*scale,height:geo.size.height*scale)
            }.simultaneousGesture(MagnifyGesture().onChanged { value in
                scale = min(5,max(1,saved*value.magnification))
            }.onEnded { _ in saved = scale })
            .onTapGesture(count:2) { scale = scale > 1 ? 1:2; saved = scale }
        }.background(Color.black.ignoresSafeArea())
        .overlay(alignment:.topTrailing) { ClosePanel { dismiss() }.background(.regularMaterial,in:Circle()).padding() }
    }
}
