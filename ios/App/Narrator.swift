import AVFoundation
import SwiftUI

final class Narrator: NSObject, ObservableObject, AVSpeechSynthesizerDelegate {
    @Published var playing = false
    @Published var paused = false
    private var voice: AVSpeechSynthesisVoice?
    private let engine = AVSpeechSynthesizer()
    private var last: AVSpeechUtterance?
    private var queue = ArraySlice<String>()
    var speed = 1.0
    var progress: ((Int) -> Void)?
    var finished: (() -> Void)?
    override init() { super.init(); engine.usesApplicationAudioSession = true; engine.delegate = self }
    func start(_ title: String, blocks: [Paragraph], speed: Double, voiceID: String) {
        voice = Voices.resolve(voiceID)
        stop()
        let lines = [title] + blocks.filter { $0.image == nil }.map { $0.text.replacingOccurrences(of:"**",with:"") }
        self.speed = speed
        playing = true
        queue = lines[...]
        advance()
    }
    private func advance() {
        guard let line = queue.popFirst() else {
            playing = false
            finished?()
            return
        }
        let utterance = AVSpeechUtterance(string:line)
        utterance.voice = voice
        utterance.rate = AVSpeechUtteranceDefaultSpeechRate * Float(speed)
        utterance.postUtteranceDelay = 0.06
        last = utterance
        engine.speak(utterance)
    }
    func pause() -> Bool {
        paused = engine.pauseSpeaking(at:.immediate)
        return paused
    }
    func resume() -> Bool {
        paused = false
        return engine.continueSpeaking()
    }
    func stop() {
        last = nil
        queue = []
        engine.stopSpeaking(at:.immediate)
        playing = false
        paused = false
    }
    func speechSynthesizer(_ synthesizer:AVSpeechSynthesizer,willSpeakRangeOfSpeechString range:NSRange,utterance:AVSpeechUtterance) {
        DispatchQueue.main.async { [weak self] in
            guard let self, self.last === utterance else { return }
            self.progress?(range.location)
        }
    }
    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        DispatchQueue.main.async { [weak self] in
            guard let self, utterance === self.last else { return }
            self.last = nil
            if !self.paused { self.advance() }
        }
    }
}
