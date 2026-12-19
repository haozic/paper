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
    var readerIssue:String?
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
    private var artwork:MPMediaItemArtwork?
    struct Pending:Identifiable {
        let entry:Entry
        let book:Download
        var id:String { entry.id }
    }
    @Published private(set) var upcoming:[Pending] = []
    func enqueue(_ entry:Entry,book:Download) {
        guard entry.article.u != current?.u,!upcoming.contains(where:{ $0.id == entry.id }) else { return }
        upcoming.append(Pending(entry:entry,book:book))
    }
    func removePending(_ id:String) { upcoming.removeAll { $0.id == id } }
    func nextTrack(_ id:String? = nil) {
        guard let next = upcoming.first(where:{ id == nil || $0.id == id }) else { select(index+1); return }
        let rows = next.book.edition.readable
        guard let idx = rows.firstIndex(where:{ $0.u == next.entry.article.u }) else { return }
        removePending(next.id)
        issue = next.book.issue
        edition = next.book.edition
        articles = rows
        artwork = IssueArt.artwork(next.book.issue).map { image in MPMediaItemArtwork(boundsSize:image.size) { _ in image } }
        select(idx)
    }
    @Published var queueShown = false
    @Published var returnToText = UUID()
    @Published private(set) var sentence = NSRange(location:0,length:0)
    private var frozen = false
    private var voiceKey = ""
    private var activeRate = 1.0
    var excerpt:String {
        let line = currentLine as NSString
        return sentence.length > 0 && NSMaxRange(sentence) <= line.length ? line.substring(with:sentence) : currentLine
    }
    func readAlong() {
        presented = false
        returnToText = UUID()
    }
    func seek(_ ratio:Double) {
        guard let total = offsets.last,total > 0,ratio.isFinite else { return }
        let target = Int(Double(total-1)*min(1,max(0,ratio)))
        guard let next = offsets.firstIndex(where:{ $0 > target }),next >= 1 else { return }
        paragraph = next-2
        play(at:target-offsets[next-1],hold:paused)
    }
    func changeVoice(_ key:String) {
        prefs.set(key,forKey:"voiceID")
        if playing && !paused { play(at:sentence.location) }
    }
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
        let seek = remote.changePlaybackPositionCommand
        seek.isEnabled = true
        let token = seek.addTarget { [weak self] event in
            guard let time = (event as? MPChangePlaybackPositionCommandEvent)?.positionTime else { return .commandFailed }
            Task { @MainActor in if let self { self.seek(time/self.duration) } }
            return .success
        }
        commands.append((seek,token))
        bind(remote.playCommand) { $0.resume() }
        bind(remote.pauseCommand) { $0.pause() }
        bind(remote.togglePlayPauseCommand) { $0.toggle() }
        bind(remote.nextTrackCommand) { $0.nextTrack() }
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
        if let image = IssueArt.artwork(issue) {
            artwork = MPMediaItemArtwork(boundsSize:image.size) { _ in image }
        }
        self.edition = edition
        articles = rows
        let key = "speech." + rows[index].u
        let saved = prefs.object(forKey:key) as? Int
        register()
        select(index,from:from ?? saved ?? -1,restore:from == nil)
    }
    func select(_ i:Int,from:Int = -1,restore:Bool = false) {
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
        let offset = prefs.integer(forKey:"sentence." + row.u)
        play(at:restore && from >= 0 ? offset : 0)
    }
    func step(_ delta:Int) {
        guard playing else { return }
        var next = paragraph + delta
        while blocks.indices.contains(next) && blocks[next].image != nil { next += delta }
        paragraph = max(-1,next)
        play()
    }
    private func play(at offset:Int = 0,hold:Bool = false) {
        guard let current else { return }
        if let deadline,deadline <= Date() { stop(); return }
        while blocks.indices.contains(paragraph) && (blocks[paragraph].image != nil || currentLine == current.t+"※") { paragraph += 1 }
        let key = "speech." + current.u
        if paragraph >= blocks.count {
            prefs.removeObject(forKey:key)
            prefs.removeObject(forKey:"sentence."+current.u)
            if !endAfterArticle && !upcoming.isEmpty { nextTrack() }
            else if !endAfterArticle && (prefs.object(forKey:"autoplay") as? Bool ?? true) && index+1 < articles.count { select(index+1) }
            else { stop() }
            return
        }
        frozen = false
        let parts = TextMap.sentences(currentLine)
        guard let range = parts.first(where:{ NSLocationInRange(offset,$0) }) ?? parts.first else { step(1); return }
        sentence = range
        prefs.set(paragraph,forKey:key)
        prefs.set(range.location,forKey:"sentence."+current.u)
        if hold {
            engine.stop()
            fraction = Double(offsets[paragraph+1]+range.location)/Double(max(1,offsets.last ?? 1))
            publish()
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
        lastReport = .distantPast
        report(range.location)
        engine.progress = { [weak self] position in self?.report(range.location+position) }
        engine.finished = { [weak self] in
            guard let self, !self.paused else { return }
            if NSMaxRange(range) < self.currentLine.utf16.count { self.play(at:NSMaxRange(range)) }
            else { self.step(1) }
        }
        activeRate = speed
        voiceKey = prefs.string(forKey:"voiceID") ?? ""
        engine.start(excerpt,blocks:[],speed:activeRate,voiceID:voiceKey)
    }
    private func account() {
        if let started {
            prefs.set(prefs.double(forKey:durationKey) + max(0,Date().timeIntervalSince(started)),forKey:durationKey)
        }
        started = nil
    }
    func pause() {
        guard playing && !paused else { return }
        frozen = engine.pause()
        if !frozen { engine.stop() }
        account()
        paused = true
        publish()
    }
    func resume() {
        guard paused else { return }
        try? audio.setActive(true)
        if frozen && activeRate == speed && voiceKey == (prefs.string(forKey:"voiceID") ?? "") && engine.resume() {
            frozen = false
            paused = false
            started = Date()
            publish()
        } else { play(at:sentence.location) }
    }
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
        upcoming = []
        articles = []
        artwork = nil
        queueShown = false
        issue = nil
        edition = nil
        blocks = []
        paused = false
        presented = false
    }
}
