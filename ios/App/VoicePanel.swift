import SwiftUI
import AVFoundation

enum Voices {
    static func resolve(_ id: String) -> AVSpeechSynthesisVoice? {
        if !id.isEmpty, let voice = AVSpeechSynthesisVoice(identifier:id) { return voice }
        return AVSpeechSynthesisVoice(language:"zh-CN")
    }
    static func detail(_ voice: AVSpeechSynthesisVoice) -> String {
        let locale = Locale(identifier:"zh_CN").localizedString(forIdentifier:voice.language) ?? voice.language
        let quality = voice.quality == .premium ? "优质" : voice.quality == .enhanced ? "增强" : "标准"
        return locale + " · " + quality
    }
}

struct VoicePanel: View {
    @AppStorage("voiceID") private var id = ""
    @AppStorage("speed") private var speed = 1.0
    @AppStorage("autoplay") private var autoplay = true
    @Environment(\.scenePhase) private var phase
    @State private var voices: [AVSpeechSynthesisVoice] = []
    @EnvironmentObject private var player: Player
    @State private var resumePlayback = false
    @StateObject private var preview = Narrator()
    @State private var previewID = ""
    @State private var all = false
    var body: some View {
        List {
            Section {
                HStack {
                    Label("语速",systemImage:"gauge.with.dots.needle.50percent")
                    Spacer()
                    Text(String(format:"%g×",speed)).monospacedDigit().foregroundStyle(Color.accentColor)
                }.listRowSeparator(.hidden)
                Picker("语速",selection:$speed) {
                    ForEach([0.75,1.0,1.25,1.5],id:\.self) { rate in
                        Text(String(format:"%g×",rate)).tag(rate)
                    }
                }.pickerStyle(.segmented)
                Toggle("本期自动连播",isOn:$autoplay)
            }
            Section {
                row("", "系统默认", "普通话")
                ForEach(voices.filter { all || $0.language.hasPrefix("zh") || $0.language.hasPrefix("yue") || $0.identifier == id },id:\.identifier) { voice in
                    row(voice.identifier, voice.name, Voices.detail(voice))
                }
            } header: {
                HStack {
                    Text("朗读声音")
                    Spacer()
                    Button(all ? "只看中文" : "全部语言") { all.toggle() }
                }
            } footer: {
                Text("点名称选用，点播放键试听。可在 iPhone 或 iPad 的辅助功能中下载更多朗读声音。")
            }
        }
        .navigationTitle("朗读设置").navigationBarTitleDisplayMode(.inline)
        .task(id:phase) {
            guard phase == .active else { preview.stop(); return }
            voices = AVSpeechSynthesisVoice.speechVoices().sorted { ($0.language,$0.name) < ($1.language,$1.name) }
            if !voices.isEmpty && !voices.contains(where:{ $0.identifier == id }) { id = "" }
        }
        .onAppear {
            resumePlayback = player.playing && !player.paused
            if resumePlayback { player.pause() }
        }
        .onDisappear {
            preview.stop()
            if resumePlayback { player.resume() }
        }
    }
    private func row(_ key:String,_ name:String,_ detail:String) -> some View {
        let active = preview.playing && previewID == key
        return HStack {
            Button { id = key; preview.stop() } label: {
                HStack {
                    Image(systemName:"checkmark").opacity(id == key ? 1 : 0)
                    VStack(alignment:.leading,spacing:4) {
                        Text(name).foregroundStyle(.primary)
                        Text(detail).font(.caption).foregroundStyle(.secondary)
                    }.foregroundStyle(Color.primary)
                    Spacer()
                }.frame(minHeight:48).contentShape(Rectangle())
            }.buttonStyle(.borderless)
            Button {
                if active { preview.stop() }
                else {
                    previewID = key
                    preview.start("欢迎使用知更助手。选一个喜欢的声音，开始今天的阅读。",blocks:[],speed:speed,voiceID:key)
                }
            } label: {
                Image(systemName:active ? "stop.circle.fill" : "play.circle").font(.title2).frame(width:44,height:44)
            }.buttonStyle(.borderless).accessibilityLabel(active ? "停止试听" : "试听" + name)
        }
    }
}
