import AVFoundation
import SwiftUI

final class Narrator: NSObject, ObservableObject, AVSpeechSynthesizerDelegate {
    @Published var playing = false
    @Published var paused = false
    private let voice = AVSpeechSynthesisVoice(language:"zh-CN")
    private let engine = AVSpeechSynthesizer()
    private var last: AVSpeechUtterance?
    var finished: (() -> Void)?
    override init() { super.init(); engine.delegate = self }
    func start(_ title: String, blocks: [Paragraph], speed: Double) {
        stop()
        let lines = [title] + blocks.filter { $0.image == nil }.map { $0.text.replacingOccurrences(of:"**",with:"") }
        playing = true
        for (i,line) in lines.enumerated() {
            let utterance = AVSpeechUtterance(string:line)
            utterance.voice = voice
            utterance.rate = AVSpeechUtteranceDefaultSpeechRate * Float(speed)
            utterance.postUtteranceDelay = 0.2
            if i == lines.count-1 { last = utterance }
            engine.speak(utterance)
        }
    }
    func toggle() {
        if paused { if engine.continueSpeaking() { paused = false } }
        else if engine.pauseSpeaking(at:.immediate) { paused = true }
    }
    func stop() {
        last = nil
        engine.stopSpeaking(at:.immediate)
        playing = false
        paused = false
    }
    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        DispatchQueue.main.async { [weak self] in
            guard let self, utterance === self.last else { return }
            self.last = nil
            self.playing = false
            self.finished?()
        }
    }
}
