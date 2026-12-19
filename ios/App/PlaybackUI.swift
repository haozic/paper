import SwiftUI

struct IssueArt:View {
    let issue:Issue
    static func artwork(_ issue:Issue) -> UIImage? {
        let root = ReadingCache.starter
        let url = root.appending(path:issue.id+".latest")
        if FileManager.default.fileExists(atPath:url.path),
           let cover = UIImage(contentsOfFile:root.appending(path:issue.source.id+".jpg").path) { return cover }
        let size = CGSize(width:420,height:580)
        return UIGraphicsImageRenderer(size:size).image { context in
            Palette.rgb(0xf9f2e5).setFill()
            context.fill(CGRect(origin:.zero,size:size))
            let style = NSMutableParagraphStyle()
            style.alignment = .center
            func draw(_ text:String,_ y:CGFloat,_ font:UIFont,_ color:UIColor) {
                (text as NSString).draw(in:CGRect(x:8,y:y,width:404,height:110),withAttributes:[.paragraphStyle:style,.font:font,.foregroundColor:color])
            }
            draw(issue.source.name,142,UIFont(name:"ZhigengKai-Regular",size:86) ?? .systemFont(ofSize:76,weight:.bold),Palette.rgb(0xb52430))
            Palette.rgb(0xb52430).setFill()
            context.fill(CGRect(x:176,y:298,width:68,height:4))
            draw(issue.label,350,.systemFont(ofSize:29,weight:.medium),Palette.rgb(0x544439))
        }
    }
    @State private var image:UIImage?
    var body:some View {
        Group {
            if let image { Image(uiImage:image).resizable().scaledToFit().shadow(color:.black.opacity(0.17),radius:6,y:4) }
            else { Color.clear }
        }.task(id:issue.id) { image = Self.artwork(issue) }.accessibilityLabel(issue.source.name+issue.label)
    }
}

struct MiniPlayer: View {
    @EnvironmentObject private var player:Player
    var body:some View {
        HStack(spacing:2) {
            Button { player.presented = true } label: {
                HStack {
                    Image(systemName:"waveform").foregroundStyle(Color.readerAccent)
                    VStack(alignment:.leading,spacing:5) {
                        Text(player.current?.t ?? "").font(.subheadline.weight(.medium)).lineLimit(1)
                        ProgressView(value:player.fraction)
                    }
                }.frame(maxWidth:.infinity,minHeight:44).contentShape(Rectangle())
            }
            Button { player.toggle() } label: { Image(systemName:player.paused ? "play.fill":"pause.fill").frame(width:44,height:44) }.accessibilityLabel(player.paused ? "继续":"暂停")
            Button { player.queueShown = true; player.presented = true } label: { Image(systemName:"list.bullet").frame(width:44,height:44) }.accessibilityLabel("播放队列")
        }.buttonStyle(.plain).padding(.leading,16).padding(.trailing,5)
    }
}

struct PlayerPage:View {
    @EnvironmentObject private var player:Player
    @State private var seeking:Double?
    @AppStorage("speed") private var speed = 1.0
    @Environment(\.verticalSizeClass) private var vertical
    private var ratio:Double { seeking ?? player.fraction }
    var body:some View {
        NavigationStack {
            GeometryReader { geo in
                ScrollView {
                    let wide = geo.size.width > 660 && geo.size.width > geo.size.height
                    let layout = wide ? AnyLayout(HStackLayout(spacing:36)) : AnyLayout(VStackLayout(spacing:22))
                    layout {
                        if let issue = player.issue {
                            IssueArt(issue:issue)
                                .frame(width:wide ? geo.size.width*0.29:nil,height:min(330,geo.size.height*(wide ? 0.72:0.32)))
                        }
                        VStack(spacing:16) {
                            if let issue = player.issue {
                                Text(issue.source.name + " · " + issue.label).font(.subheadline).foregroundStyle(Color.detailText)
                            }
                            Text(player.current?.t ?? "").font(.title3.bold()).multilineTextAlignment(.center).lineSpacing(3)
                            Button { player.readAlong() } label: {
                                VStack(spacing:6) {
                                    Text(player.excerpt).lineLimit(2).lineSpacing(4).frame(minHeight:48)
                                        .font(.subheadline).foregroundStyle(Color.detailText)
                                    Label("定位到正文",systemImage:"text.alignleft").font(.caption)
                                }
                            }
                            timeline
                            HStack(spacing:36) {
                                Button { player.step(-1) } label: { Image(systemName:"backward.end.fill").frame(width:44,height:44) }.accessibilityLabel("上一段")
                                Button { player.toggle() } label: {
                                    Image(systemName:player.paused ? "play.circle.fill":"pause.circle.fill").font(.system(size:64)).foregroundStyle(Color.readerAccent)
                                }.accessibilityLabel(player.paused ? "继续":"暂停")
                                Button { player.step(1) } label: { Image(systemName:"forward.end.fill").frame(width:44,height:44) }.accessibilityLabel("下一段")
                            }.buttonStyle(.plain).font(.title2)
                            options
                        }.frame(maxWidth:480)
                    }.frame(maxWidth:900,minHeight:max(0,geo.size.height-40)).padding(20).frame(maxWidth:.infinity)
                }.scrollBounceBehavior(.basedOnSize)
            }.background(LinearGradient(colors:[Color.selectionFill,Color.pageBase],startPoint:.top,endPoint:.center).ignoresSafeArea())
            .navigationTitle("正在朗读").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement:.cancellationAction) {
                    Button { player.presented = false } label: { Label("收起",systemImage:"chevron.down") }
                }
                ToolbarItem(placement:.confirmationAction) { Button("结束") { player.stop() } }
            }
            .sheet(isPresented:$player.queueShown) { QueuePage() }
        }.presentationDragIndicator(.visible)
    }
    private var timeline:some View {
        VStack(spacing:0) {
            Slider(value:Binding(get:{ ratio },set:{ seeking = $0 }),in:0...1,onEditingChanged:{ dragging in
                if !dragging,let seeking { player.seek(seeking); self.seeking = nil }
            }).accessibilityLabel("按句定位")
            HStack {
                Text("已朗读 \(Int(ratio*100))%")
                Spacer()
                Text("约剩 \(max(1,Int(ceil((1-ratio)*player.duration/60)))) 分钟")
            }.font(.caption).monospacedDigit().foregroundStyle(Color.detailText)
        }.onChange(of:player.current?.u) { _,_ in seeking = nil }
    }
    private var options:some View {
        HStack {
            NavigationLink { VoicePanel() } label: {
                Label(String(format:"%g 倍",speed),systemImage:"waveform").frame(minHeight:44)
            }
            Spacer()
            Menu {
                Button("关闭定时") { player.schedule(0) }
                Button("本篇结束") { player.schedule(-1) }
                ForEach([10,20,30,60],id:\.self) { n in Button("\(n) 分钟") { player.schedule(n) } }
            } label: {
                HStack(spacing:4) {
                    Image(systemName:"moon.zzz")
                    if let end = player.deadline { Text(end,style:.timer).fixedSize() }
                    else { Text(player.endAfterArticle ? "本篇结束":"定时") }
                }.frame(minHeight:44)
            }
            Spacer()
            Button { player.queueShown = true } label: { Label("队列",systemImage:"list.bullet").frame(minHeight:44) }
        }.font(.subheadline).lineLimit(1).minimumScaleFactor(0.75).foregroundStyle(Color.pageText)
    }
}

struct QueuePage:View {
    @EnvironmentObject private var player:Player
    var body:some View {
        NavigationStack {
            ScrollViewReader { proxy in
                List {
                    if !player.upcoming.isEmpty {
                        Section("接下来播放") {
                            ForEach(player.upcoming) { pending in
                                Button(pending.entry.article.t) {
                                    player.nextTrack(pending.id)
                                    player.queueShown = false
                                }.swipeActions {
                                    Button("移除",role:.destructive) { player.removePending(pending.id) }
                                }
                            }
                        }
                    }
                    Section("本期目录") {
                    ForEach(player.articles.indices,id:\.self) { i in
                    Button { player.select(i); player.queueShown = false } label: {
                        HStack {
                            if player.index == i { Image(systemName:"waveform") }
                            else { Text(String(i+1)).font(.caption.monospacedDigit()).frame(width:24) }
                            Text(player.articles[i].t).multilineTextAlignment(.leading)
                        }.foregroundStyle(player.index == i ? Color.selectedInk:Color.pageText).padding(.vertical,5)
                    }.id(i)
                    }
                    }
                }.listStyle(.plain).task { if player.upcoming.isEmpty { await Task.yield(); proxy.scrollTo(player.index,anchor:.center) } }
            }.navigationTitle("本期队列 · \(player.articles.count) 篇").navigationBarTitleDisplayMode(.inline)
            .toolbar { ClosePanel { player.queueShown = false } }
        }.presentationDetents([.medium,.large])
    }
}
