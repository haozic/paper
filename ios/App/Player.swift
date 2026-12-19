import SwiftUI
import MediaPlayer
import AVFoundation

@MainActor
final class Player: ObservableObject {
    @Published private(set) var articles:[Article] = []
    @Published private(set) var index = 0
    @Published private(set) var paragraph = -1
    @Published private(set) var paused = false
    @Published var presented = false
    @Published var readerVisible = false
    @Published var deadline:Date?
    @Published var endAfterArticle = false
    @Published var error:String?
    private(set) var issue:Issue?
    private(set) var edition:Edition?
    private(set) var blocks:[Paragraph] = []
    private let engine = Narrator()
    private var timer:Task<Void,Never>?
    private var started:Date?
    private var offsets:[Int] = []
    private var lastReport = Date.distantPast
    @Published private(set) var fraction = 0.0
    private lazy var artwork:MPMediaItemArtwork? = {
        let file = ReadingCache.starter.appending(path:"Artwork.png")
        guard let image = UIImage(contentsOfFile:file.path) else { return nil }
        return MPMediaItemArtwork(boundsSize:image.size) { _ in image }
    }()
    private var speed:Double { prefs.object(forKey:"speed") as? Double ?? 1 }
    var duration:Double { max(1,Double(offsets.last ?? 0)/(4.2*speed)) }
    private func report(_ location:Int) {
        guard playing,!paused,offsets.indices.contains(paragraph+1),let count = offsets.last else { return }
        let next = Double(offsets[paragraph+1]+location)/Double(max(1,count))
        guard location == 0 || Date().timeIntervalSince(lastReport) >= 1 else { return }
        lastReport = Date()
        fraction = min(1,max(0,next))
        publish()
    }
    private var commands:[(MPRemoteCommand,Any)] = []
    private var observers:[NSObjectProtocol] = []
    private let audio = AVAudioSession.sharedInstance()
    private let prefs = UserDefaults.standard
    var playing:Bool { !articles.isEmpty }
    var current:Article? { articles.indices.contains(index) ? articles[index] : nil }
    var currentLine:String { blocks.indices.contains(paragraph) ? blocks[paragraph].text.replacingOccurrences(of:"**",with:"") : current?.t ?? "" }
    var durationKey:String { "listen." + Records.key(Date()) }

    init() {
        let center = NotificationCenter.default
        observers.append(center.addObserver(forName:AVAudioSession.interruptionNotification,object:audio,queue:.main) { [weak self] event in
            if event.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt == AVAudioSession.InterruptionType.began.rawValue {
                Task { @MainActor in self?.pause() }
            }
        })
        observers.append(center.addObserver(forName:AVAudioSession.routeChangeNotification,object:audio,queue:.main) { [weak self] event in
            if event.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue {
                Task { @MainActor in self?.pause() }
            }
        })
    }
    deinit {
        for token in observers { NotificationCenter.default.removeObserver(token) }
        for (command,token) in commands { command.removeTarget(token) }
        timer?.cancel()
    }
    private func register() {
        guard commands.isEmpty else { return }
        let remote = MPRemoteCommandCenter.shared()
        func bind(_ command:MPRemoteCommand,_ action:@escaping @MainActor (Player)->Void) {
            command.isEnabled = true
            let token = command.addTarget { [weak self] _ in
                Task { @MainActor in if let self { action(self) } }
                return .success
            }
            commands.append((command,token))
        }
        bind(remote.playCommand) { $0.resume() }
        bind(remote.pauseCommand) { $0.pause() }
        bind(remote.togglePlayPauseCommand) { $0.toggle() }
        bind(remote.nextTrackCommand) { $0.select($0.index+1) }
        bind(remote.previousTrackCommand) { $0.select(max(0,$0.index-1)) }
    }
    private func publish() {
        guard let current, let issue else { return }
        var info:[String:Any] = [
            MPMediaItemPropertyPlaybackDuration:duration,
            MPNowPlayingInfoPropertyElapsedPlaybackTime:duration * fraction,
            MPNowPlayingInfoPropertyMediaType:MPNowPlayingInfoMediaType.audio.rawValue,
            MPNowPlayingInfoPropertyDefaultPlaybackRate:1.0,
            MPMediaItemPropertyTitle:current.t,
            MPMediaItemPropertyArtist:issue.source.name + " · " + issue.label,
            MPNowPlayingInfoPropertyPlaybackRate:paused ? 0.0 : 1.0,
            MPNowPlayingInfoPropertyPlaybackQueueIndex:index,
            MPNowPlayingInfoPropertyPlaybackQueueCount:articles.count
        ]
        if let artwork { info[MPMediaItemPropertyArtwork] = artwork }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    }
    func start(_ issue:Issue,_ edition:Edition,index:Int,from:Int? = nil) {
        let rows = edition.readable
        guard rows.indices.contains(index) else { return }
        stop()
        self.issue = issue
        self.edition = edition
        articles = rows
        let key = "speech." + rows[index].u
        let saved = prefs.object(forKey:key) as? Int
        register()
        select(index,from:from ?? saved ?? -1)
    }
    func select(_ i:Int,from:Int = -1) {
        guard articles.indices.contains(i),let edition else { return }
        engine.stop()
        index = i
        let row = articles[i]
        blocks = Paragraph.parse(edition.bodies[row.u] ?? "",article:row)
        offsets = [0,row.t.utf16.count]
        for block in blocks {
            let line = block.text.replacingOccurrences(of:"**",with:"")
            let length = block.image != nil || line == row.t+"※" ? 0 : line.utf16.count
            offsets.append((offsets.last ?? 0)+length)
        }
        paragraph = blocks.indices.contains(from) ? from : -1
        play()
    }
    func step(_ delta:Int) {
        guard playing else { return }
        var next = paragraph + delta
        while blocks.indices.contains(next) && blocks[next].image != nil { next += delta }
        paragraph = max(-1,next)
        play()
    }
    private func play() {
        guard let current else { return }
        if let deadline,deadline <= Date() { stop(); return }
        while blocks.indices.contains(paragraph) && (blocks[paragraph].image != nil || currentLine == current.t+"※") { paragraph += 1 }
        let key = "speech." + current.u
        if paragraph >= blocks.count {
            prefs.removeObject(forKey:key)
            if !endAfterArticle && (prefs.object(forKey:"autoplay") as? Bool ?? true) && index+1 < articles.count { select(index+1) }
            else { stop() }
            return
        }
        do {
            if started == nil {
                try audio.setCategory(.playback,mode:.spokenAudio)
                try audio.setActive(true)
            }
        } catch { self.error = "音频暂不可用，请稍后重试"; stop(); return }
        paused = false
        account()
        started = Date()
        prefs.set(paragraph,forKey:key)
        report(0)
        engine.progress = { [weak self] position in self?.report(position) }
        engine.finished = { [weak self] in
            guard let self, !self.paused else { return }
            self.step(1)
        }
        engine.start(currentLine,blocks:[],speed:prefs.object(forKey:"speed") as? Double ?? 1,voiceID:prefs.string(forKey:"voiceID") ?? "")
    }
    private func account() {
        if let started {
            prefs.set(prefs.double(forKey:durationKey) + max(0,Date().timeIntervalSince(started)),forKey:durationKey)
        }
        started = nil
    }
    func pause() {
        guard playing && !paused else { return }
        engine.stop()
        account()
        paused = true
        publish()
    }
    func resume() { if paused { play() } }
    func toggle() { if paused { resume() } else { pause() } }
    func schedule(_ minutes:Int) {
        timer?.cancel()
        endAfterArticle = minutes == -1
        deadline = minutes > 0 ? Date().addingTimeInterval(Double(minutes*60)) : nil
        guard minutes > 0 else { return }
        timer = Task { [weak self] in
            do { try await Task.sleep(for:.seconds(minutes*60)) } catch { return }
            self?.stop()
        }
    }
    func stop() {
        guard playing else { return }
        account()
        schedule(0)
        engine.progress = nil
        engine.finished = nil
        engine.stop()
        for (command,token) in commands { command.removeTarget(token) }
        commands.removeAll()
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        try? audio.setActive(false,options:.notifyOthersOnDeactivation)
        articles = []
        issue = nil
        edition = nil
        blocks = []
        paused = false
        presented = false
    }
}

struct MiniPlayer: View {
    @EnvironmentObject private var player:Player
    var body:some View {
        HStack {
            Button { player.presented = true } label: {
                HStack {
                    Image(systemName:"waveform").foregroundStyle(Color.readerAccent)
                    VStack(alignment:.leading,spacing:4) {
                        Text(player.current?.t ?? "").font(.subheadline.weight(.medium)).lineLimit(1)
                        ProgressView(value:player.fraction)
                    }
                    Spacer()
                }.contentShape(Rectangle())
            }
            Button { player.toggle() } label: { Image(systemName:player.paused ? "play.fill":"pause.fill").frame(width:44,height:44) }.accessibilityLabel(player.paused ? "继续":"暂停")
            Button { player.stop() } label: { Image(systemName:"xmark").frame(width:44,height:44) }.accessibilityLabel("结束朗读")
        }.buttonStyle(.plain).padding(.leading,18).padding(.trailing,5).padding(.vertical,3)
            .floatingSurface(Capsule()).frame(maxWidth:600).padding(.horizontal)
    }
}

struct PlayerPage:View {
    @EnvironmentObject private var player:Player
    @AppStorage("followVoice") private var follow = true
    var body:some View {
        NavigationStack {
            List {
                Section {
                    VStack(spacing:18) {
                        if let issue = player.issue {
                            AsyncImage(url:Library.url(issue.source.cover,version:Library.stamp)) { image in
                                image.resizable().scaledToFit().shadow(radius:4,y:3)
                            } placeholder: { Image(systemName:"headphones").font(.largeTitle) }
                            .frame(height:116).accessibilityLabel("刊物最新封面")
                            Text(issue.source.name + " · " + issue.label).font(.caption).foregroundStyle(Color.detailText)
                        }
                        Text(player.current?.t ?? "").font(.title3.bold()).multilineTextAlignment(.center)
                        Text(player.currentLine).lineLimit(4).foregroundStyle(Color.detailText).lineSpacing(5)
                        ProgressView(value:player.fraction)
                        HStack {
                            Text("已朗读 \(Int(player.fraction*100))%")
                            Spacer()
                            Text("约剩 \(max(1,Int(ceil((1-player.fraction)*player.duration/60)))) 分钟")
                        }.font(.caption).monospacedDigit().foregroundStyle(Color.detailText)
                        HStack(spacing:36) {
                            Button { player.step(-1) } label: { Image(systemName:"backward.end.fill").frame(width:44,height:44) }.accessibilityLabel("上一段")
                            Button { player.toggle() } label: {
                                Image(systemName:player.paused ? "play.circle.fill":"pause.circle.fill").font(.system(size:58)).foregroundStyle(Color.readerAccent)
                            }.accessibilityLabel(player.paused ? "继续":"暂停")
                            Button { player.step(1) } label: { Image(systemName:"forward.end.fill").frame(width:44,height:44) }.accessibilityLabel("下一段")
                        }.buttonStyle(.plain).font(.title2)
                    }.padding(.vertical)
                    NavigationLink { VoicePanel() } label: { Label("声音与语速",systemImage:"waveform") }
                    Toggle(isOn:$follow) { Label("正文跟随朗读",systemImage:"text.alignleft") }
                    Menu {
                        Button("关闭定时") { player.schedule(0) }
                        Button("本篇结束") { player.schedule(-1) }
                        ForEach([10,20,30,60],id:\.self) { n in Button("\(n) 分钟") { player.schedule(n) } }
                    } label: {
                        HStack {
                            Label("定时关闭",systemImage:"moon.zzz")
                            Spacer()
                            if let end = player.deadline { Text(end,style:.timer) }
                            else { Text(player.endAfterArticle ? "本篇结束":"未开启") }
                        }
                    }
                }
                Section("本期播放队列") {
                    ForEach(player.articles.indices,id:\.self) { i in
                        Button { player.select(i) } label: {
                            HStack {
                                if player.index == i { Image(systemName:"waveform") }
                                Text(player.articles[i].t).multilineTextAlignment(.leading)
                            }.foregroundStyle(player.index == i ? Color.selectedInk:Color.pageText)
                        }
                    }
                }
            }.navigationTitle("正在朗读").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement:.cancellationAction) { ClosePanel { player.presented = false } }
                    ToolbarItem(placement:.confirmationAction) { Button("结束") { player.stop() } }
                }
        }
    }
}
