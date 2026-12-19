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
    @State private var detached = false
    @State private var dismissedSearch = false
    @State private var matches:[(Int,NSRange)] = []
    @State private var focusID = UUID()
    @State private var focusTarget:Int?
    @State private var restoreOffset:CGFloat = 0
    private final class ScrollSample {
        var offset:CGFloat = 0
    }
    @State private var sample = ScrollSample()
    @State private var dragStarted = false
    private var hit:(Int,NSRange)? { !dismissedSearch && matches.indices.contains(match) ? matches[match] : nil }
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
    @State private var panelHeight:CGFloat = 340
    @AppStorage("paragraphGap") private var gap = 1
    @AppStorage("hideOnScroll") private var hideOnScroll = true
    @AppStorage("keepAwake") private var keepAwake = false
    private var paragraphSpace:CGFloat { size * (gap == 0 ? 0.35 : gap == 2 ? 1 : 0.65) }
    private var ink:Color { Color(uiColor:Palette.ink(paper)) }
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
    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment:.leading,spacing:0) {
                    if let intro = article.intro,!intro.isEmpty {
                        Text(intro).font(.system(size:size*0.84)).foregroundStyle(Color.detailText).multilineTextAlignment(.center).frame(maxWidth:.infinity).padding(.top,18)
                    }
                    Text(article.t).font(.system(size:titleSize * size / 19,weight:.bold)).foregroundStyle(ink).lineSpacing(6).multilineTextAlignment(.center)
                        .frame(maxWidth:.infinity).padding(.top,18).id(-1)
                        .onGeometryChange(for:Bool.self) { $0.frame(in:.named("readerViewport")).maxY > 0 } action:{ visible in
                            if visible { position = -1; sample.offset = 0 }
                        }
                    if let subtitle = article.subtitle,!subtitle.isEmpty {
                        Text(subtitle).font(.system(size:size*0.95,weight:.medium)).multilineTextAlignment(.center).frame(maxWidth:.infinity).padding(.top,8)
                    }
                    if !article.author.isEmpty {
                        Text(article.author).font(.system(size:size*0.84)).foregroundStyle(ink)
                            .multilineTextAlignment(.center).frame(maxWidth:.infinity).padding(.top,14)
                    }
                    Text([issue.source.name,issue.label].joined(separator:" · "))
                        .font(.system(size:size*0.74)).foregroundStyle(Color.detailText)
                        .multilineTextAlignment(.center).frame(maxWidth:.infinity).padding(.top,6).padding(.bottom,10)
                    ForEach(Array(blocks.enumerated()),id:\.offset) { i, block in
                        paragraph(i, block).padding(.top,block.caption ? 6 : paragraphSpace).id(i)
                            .onGeometryChange(for:CGFloat.self) { geo in
                                let rect = geo.frame(in:.named("readerViewport"))
                                return rect.minY <= 0 && rect.maxY > 0 ? -rect.minY : -1
                            } action: { distance in
                                if distance >= 0 { sample.offset = distance; if position != i { position = i } }
                            }

                    }
                }
                .scrollTargetLayout()
                .frame(maxWidth:680).padding(.horizontal,CGFloat(margin)).padding(.bottom,120).frame(maxWidth:.infinity)
                .background { Color.clear.contentShape(Rectangle()).onTapGesture { toggleChrome() } }
                .onGeometryChange(for:Int.self) { geometry in
                    let frame = geometry.frame(in:.named("readerViewport"))
                    guard viewportHeight > 0 else { return 0 }
                    return Records.percent(offset:Double(-frame.minY),height:Double(max(0,frame.height-120)),viewport:Double(viewportHeight))
                } action: { value in progress = value; if value == 0 && !dragStarted { position = -1; sample.offset = 0 } }
            }
            .simultaneousGesture(DragGesture(minimumDistance:8).onChanged { drag in
                if Date().timeIntervalSince(lastTouch) > 1 { lastTouch = Date() }
                dragStarted = true
                focusTarget = nil
                if listening { detached = true }
                if hideOnScroll && drag.translation.height < -36 && !hidden && hit == nil { withAnimation(.easeOut(duration:0.2)) { hidden = true } }
            })
            .coordinateSpace(name:"readerViewport")
            .onGeometryChange(for:CGFloat.self) { $0.size.height } action: { viewportHeight = $0 }

            .id(article.u)
            .background(sheetColor.ignoresSafeArea())
            .overlay(alignment:.bottomTrailing) {
                if !hidden && progress > 4 && (position ?? -1) >= 0 {
                    Button { withAnimation { proxy.scrollTo(-1,anchor:.top) } } label: {
                        Image(systemName:"arrow.up").font(.body.bold()).frame(width:44,height:44)
                            .foregroundStyle(Color.pageText).floatingSurface(Circle())
                            .overlay { Circle().trim(from:0,to:CGFloat(progress)/100).stroke(Color.readerAccent,lineWidth:2).rotationEffect(.degrees(-90)) }
                    }.accessibilityLabel("返回顶部").padding().padding(.bottom,hit != nil ? 110 : 64)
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
            .onChange(of:voice.returnToText) { _,_ in
                detached = false
                guard voice.issue?.id == issue.id else { return }
                follow = true
                if listening { dismissedSearch = true; locate(voice.paragraph,proxy) }
                else if let i = articles.firstIndex(where:{ $0.u == voice.current?.u }) { move(i) }
            }
            .onChange(of:voice.sentence) { _,_ in
                if follow && listening && !detached { focusTarget = voice.paragraph; focusID = UUID() }
            }
            .onChange(of:voice.paragraph) { _,value in
                if follow && !detached && listening && value >= 0 { withAnimation { proxy.scrollTo(value,anchor:.center) } }
            }
            .onChange(of:voice.current?.u) { old,next in
                if follow && !detached && old == article.u, let i = articles.firstIndex(where: { $0.u == next }) { move(i) }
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
                        Button("排版",systemImage:"textformat.size") { settings = true }
                        if voice.playing { Button("播放器",systemImage:"waveform") { voice.presented = true } }
                        Button("朗读设置",systemImage:"waveform") { showVoice() }
                        if favorite { Button("编辑标签",systemImage:"tag") { tagging = true } }
                        if !issue.included && !store.downloads.contains(where:{ $0.id == issue.id }) {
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
                ReadingControls(close:{ settings = false })
                    .padding(.horizontal,22).padding(.top,16).padding(.bottom,6)
                    .onGeometryChange(for:CGFloat.self) { $0.size.height } action: { panelHeight = ceil($0) }
            }.scrollBounceBehavior(.basedOnSize)
                .presentationBackground { ZStack { Rectangle().fill(.regularMaterial); sheetColor.opacity(0.78) } }
                .presentationDetents([.height(panelHeight),.large]).presentationDragIndicator(.visible)
        }
        .onChange(of:keepAwake) { _,value in UIApplication.shared.isIdleTimerDisabled = value && phase == .active }
        .onChange(of:phase) { _,next in
            UIApplication.shared.isIdleTimerDisabled = keepAwake && next == .active
            if next == .active { since = Date() }
            else { flush(); since = nil }
        }
        .onAppear { UIApplication.shared.isIdleTimerDisabled = keepAwake && phase == .active; voice.readerVisible = true; voice.readerIssue = issue.id }
        .onDisappear { UIApplication.shared.isIdleTimerDisabled = false; flush(); since = nil; voice.readerVisible = false; voice.readerIssue = nil }
    }

    private func toggleChrome() {
        guard editing == nil else { return }
        hidden.toggle()
    }

    private func bottomBar(_ proxy: ScrollViewProxy) -> some View {
        VStack(spacing:0) {
            if hit != nil {
                HStack {
                    Button { find(-1,proxy) } label: { Image(systemName:"chevron.up").frame(width:44,height:44) }.accessibilityLabel("上一处")
                    Text("\(match+1) / \(matches.count)").monospacedDigit()
                    Button { find(1,proxy) } label: { Image(systemName:"chevron.down").frame(width:44,height:44) }.accessibilityLabel("下一处")
                    Spacer()
                    ClosePanel { dismissedSearch = true; focusTarget = nil }
                }.font(.subheadline).padding(.horizontal)
            }
            if listening {
                HStack(spacing:0) {
                    tool("目录","list.bullet") { contents = true }
                    tool("上段","backward.end.fill") { voice.step(-1) }
                    tool(voice.paused ? "继续":"暂停",voice.paused ? "play.fill":"pause.fill") { voice.toggle() }
                    tool("下段","forward.end.fill") { voice.step(1) }
                    if detached {
                        tool("跟读","scope") { detached = false; follow = true; locate(voice.paragraph,proxy) }
                    } else {
                        tool("播放器","waveform") { voice.presented = true }
                    }
                }.padding(.horizontal,6)
            } else {
                controls
            }
        }.floatingSurface(RoundedRectangle(cornerRadius:hit == nil ? 40 : 30,style:.continuous))
            .frame(maxWidth:560).padding(.horizontal,14).padding(.bottom,4)
    }

    private func locate(_ i:Int,_ proxy:ScrollViewProxy) {
        restoreOffset = 0
        focusTarget = i
        focusID = UUID()
        proxy.scrollTo(i,anchor:.center)
    }
    private func find(_ delta:Int,_ proxy:ScrollViewProxy) {
        guard !matches.isEmpty else { return }
        match = (match+matches.count+delta)%matches.count
        detached = true
        locate(matches[match].0,proxy)
    }
    private func openArticle(_ proxy: ScrollViewProxy) async {
        let current = entry
        let raw = edition.bodies[current.article.u] ?? ""
        let parsed = await Task.detached { Paragraph.parse(raw,article:current.article) }.value
        guard !Task.isCancelled else { return }
        blocks = parsed
        let term = query
        matches = parsed.indices.flatMap { i in
            TextMap.hits(parsed[i].text.replacingOccurrences(of:"**",with:""),term).map { (i,$0) }
        }
        tracking = current
        since = Date()
        lastTouch = Date()
        store.change { $0.visit(current, at: Date()) }
        var target = store.records.positions[current.id] ?? -1
        if let note = initialMark, note.entry.id == current.id {
            target = parsed.indices.first(where: { i in
                i == note.paragraph && parsed[i].visibleRange(note,in:parsed[i].text.replacingOccurrences(of:"**",with:"")) != nil
            }) ?? parsed.firstIndex(where: { $0.text.contains(note.quote) }) ?? target
        } else if let hit = parsed.firstIndex(where: { !query.isEmpty && $0.text.replacingOccurrences(of:"**",with:"").localizedStandardContains(query) }) { target = hit }
        if follow && listening && query.isEmpty && initialMark == nil { target = voice.paragraph }
        dragStarted = false
        let restoring = initialMark == nil && hit == nil && !(follow && listening)
        restoreOffset = restoring ? CGFloat(store.records.offsets?[current.id] ?? 0) : 0
        if !parsed.indices.contains(target) { target = -1 }
        for delay in [0,180,480] {
            do { try await Task.sleep(for:.milliseconds(delay)) } catch { return }
            if dragStarted || Task.isCancelled { break }
            focusTarget = target
            focusID = UUID()
            proxy.scrollTo(target,anchor:restoring ? .top:.center)
        }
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
            Selectable(block:block,entry:entry,number:i,marks:notes,face:face,size:size,spacing:spacing,hit:dismissedSearch ? "" : query,
                       activeRange:hit?.0 == i ? hit?.1:nil,
                       speaking:listening && voice.paragraph == i ? voice.sentence:nil,
                       focus:focusTarget == i ? focusID:nil,inset:restoreOffset,indent:indent,tap:toggleChrome,listen:{ play(i) },
                       edit:{ editing = $0 }, save:{ mark in store.change { $0.update(mark) } })
                .background(listening && voice.paragraph == i ? Color.selectionFill : .clear,in:RoundedRectangle(cornerRadius:6))
        }
    }

    private func bookmark() {
        let current = entry
        if favorite {
            store.change { r in r.favorites.removeAll { $0.id == current.id }; r.tags[current.id] = nil; r.pinned?.remove(current.id) }
        } else if store.change({ $0.favorites.insert(current,at:0) }) { tagging = true }
    }
    private func showVoice() { speech = true }
    private var controls: some View {
        HStack(spacing:0) {
            tool("目录","list.bullet") { contents = true }
            tool("排版","textformat.size") { settings = true }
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
        detached = false
        voice.start(issue,edition,index:index,from:paragraph)
    }

    private func move(_ next: Int) {
        guard articles.indices.contains(next), next != index else { return }
        flush()
        tracking = nil
        position = nil
        progress = 0
        match = 0
        matches = []
        focusTarget = nil
        sample.offset = 0
        detached = false
        hidden = false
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
            if data.offsets == nil { data.offsets = [:] }
            data.offsets?[tracking.id] = Double(sample.offset)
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
