import SwiftUI
import AVFoundation

enum Voices {
    static func resolve(_ id: String) -> AVSpeechSynthesisVoice? {
        if !id.isEmpty, let voice = AVSpeechSynthesisVoice(identifier:id) { return voice }
        return AVSpeechSynthesisVoice(language:"zh-CN")
    }
    static func region(_ voice:AVSpeechSynthesisVoice) -> String {
        let code = voice.language.lowercased()
        if code.hasPrefix("yue") || code.contains("hk") || code.contains("mo") { return "粤语" }
        if code.hasPrefix("zh") && (code.contains("tw") || code.contains("hant")) { return "台湾普通话" }
        if code.hasPrefix("zh") { return "普通话" }
        return "其他语言"
    }
    static func name(_ voice:AVSpeechSynthesisVoice) -> String {
        let names = ["tingting":"婷婷","sinji":"善怡","meijia":"美嘉","lili":"丽丽","binbin":"彬彬","yu-shu":"语舒","yushu":"语舒","yu-shu (premium)":"语舒","siri":"系统语音"]
        let raw = voice.name.components(separatedBy:" (").first ?? voice.name
        if let name = names[raw.lowercased().replacingOccurrences(of:" ",with:"")] { return name }
        if raw.unicodeScalars.contains(where:{ (0x4e00...0x9fff).contains($0.value) }) { return raw }
        let group = region(voice)
        let related = available().filter { region($0) == group }
        return "声音 " + String((related.firstIndex(where:{ $0.identifier == voice.identifier }) ?? 0)+1)
    }
    static func available() -> [AVSpeechSynthesisVoice] {
        AVSpeechSynthesisVoice.speechVoices().sorted { ($0.language,$0.name,$0.identifier) < ($1.language,$1.name,$1.identifier) }
    }
    static func detail(_ voice: AVSpeechSynthesisVoice) -> String {
        let quality = voice.quality == .premium ? "优质" : voice.quality == .enhanced ? "增强" : "标准"
        let kind = voice.gender == .male ? "男声" : voice.gender == .female ? "女声" : "系统声音"
        return kind + " · " + quality
    }
    static func selected(_ id:String) -> String {
        guard !id.isEmpty,let voice = AVSpeechSynthesisVoice(identifier:id) else { return "系统默认" }
        return region(voice) + " · " + name(voice)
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
    @AppStorage("followVoice") private var follow = true
    @State private var group = "普通话"
    private var groups:[String] { ["普通话","粤语","台湾普通话"].filter { key in key == "普通话" || voices.contains { Voices.region($0) == key } } }
    var body: some View {
        List {
            Section {
                Label(Voices.selected(id),systemImage:"waveform.circle.fill")
                    .font(.headline).foregroundStyle(Color.pageText)
                Picker(selection:$speed) {
                    ForEach([0.75,0.9,1.0,1.1,1.25,1.5,1.75],id:\.self) { rate in
                        Text(String(format:"%g 倍",rate)).tag(rate)
                    }
                } label: { Label("朗读速度",systemImage:"speedometer") }
                Toggle(isOn:$autoplay) { Label("本期自动连播",systemImage:"repeat") }
                Toggle(isOn:$follow) { Label("正文跟随朗读",systemImage:"text.alignleft") }
            }
            Section {
                if groups.count > 1 {
                    Picker("语言",selection:$group) {
                        ForEach(groups,id:\.self) { Text($0).tag($0) }
                    }.pickerStyle(.segmented)
                }
                if group == "普通话" { row("", "系统默认", "普通话") }
                ForEach(voices.filter { Voices.region($0) == group },id:\.identifier) { voice in
                    row(voice.identifier,Voices.name(voice),Voices.detail(voice))
                }
            } header: { Text("选择声音") }
              footer: { Text("点右侧播放键试听，点名称保存。可在系统设置的辅助功能中下载更多中文声音。") }
            if voices.contains(where:{ Voices.region($0) == "其他语言" }) {
                Section {
                    DisclosureGroup("其他语言") {
                        ForEach(voices.filter { Voices.region($0) == "其他语言" },id:\.identifier) { voice in
                            let language = Locale(identifier:"zh_CN").localizedString(forIdentifier:voice.language) ?? "其他"
                            row(voice.identifier,language,voice.name + " · " + Voices.detail(voice))
                        }
                    }
                }
            }
        }
        .navigationTitle("朗读设置").navigationBarTitleDisplayMode(.inline)
        .task(id:phase) {
            guard phase == .active else { preview.stop(); return }
            voices = Voices.available()
            if !id.isEmpty,let choice = voices.first(where:{ $0.identifier == id }),groups.contains(Voices.region(choice)) { group = Voices.region(choice) }

        }
        .onDisappear { finishPreview() }
        .onChange(of:player.paused) { _,paused in if !paused { preview.stop(); resumePlayback = false } }
    }
    private func finishPreview() {
        preview.finished = nil
        preview.stop()
        if resumePlayback && phase == .active { player.resume() }
        resumePlayback = false
    }
    private func row(_ key:String,_ name:String,_ detail:String) -> some View {
        let active = preview.playing && previewID == key
        return HStack {
            Button { id = key; player.changeVoice(key); finishPreview() } label: {
                HStack {
                    Image(systemName:id == key ? "checkmark.circle.fill":"circle").foregroundStyle(id == key ? Color.readerAccent:Color.secondary.opacity(0.4))
                    VStack(alignment:.leading,spacing:4) {
                        Text(name).foregroundStyle(.primary)
                        Text(detail).font(.caption).foregroundStyle(.secondary)
                    }.foregroundStyle(Color.primary)
                    Spacer()
                }.frame(minHeight:48).contentShape(Rectangle())
            }.buttonStyle(.borderless)
            Button {
                if active { finishPreview() }
                else {
                    if player.playing && !player.paused { resumePlayback = true; player.pause() }
                    preview.finished = { finishPreview() }
                    previewID = key
                    preview.start("读书之法，在循序而渐进，熟读而精思。",blocks:[],speed:speed,voiceID:key)
                }
            } label: {
                Image(systemName:active ? "stop.circle.fill" : "play.circle").font(.title2).frame(width:44,height:44)
            }.buttonStyle(.borderless).accessibilityLabel(active ? "停止试听" : "试听" + name)
        }
    }
}
