import SwiftUI
import UniformTypeIdentifiers

struct ExportFile: FileDocument {
    static var readableContentTypes:[UTType] { [.json,.plainText] }
    let data:Data
    init(data:Data) { self.data = data }
    init(configuration:ReadConfiguration) throws { data = configuration.file.regularFileContents ?? Data() }
    func fileWrapper(configuration:WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents:data) }
}

struct BackupPage: View {
    @EnvironmentObject private var store:Personal
    @State private var importing = false
    @State private var exporting = false
    @State private var notes = false
    @State private var file:ExportFile?
    @State private var candidate: Archive?
    @State private var restorePrefs = true
    @State private var status = ""
    @State private var rollback = false

    var body:some View {
        Form {
            Section("本机记录") {
                LabeledContent("收藏文章",value:"\(store.records.favorites.count) 篇")
                LabeledContent("划线和想法",value:"\(store.records.notes.count) 条")
                LabeledContent("阅读天数",value:"\(store.records.days.count) 天")
            }
            Section {
                Button("导出完整备份",systemImage:"square.and.arrow.up") { export(false) }
                Button("导出 Markdown 笔记",systemImage:"doc.text") { export(true) }.disabled(store.records.notes.isEmpty)
            } footer: { Text("备份包含收藏、标签、划线、想法、阅读记录及偏好。不含离线正文和图片。文件未加密，请保存到可信位置。") }
            Section {
                Button("从文件恢复",systemImage:"square.and.arrow.down") { importing = true }
                Toggle("同时恢复阅读偏好",isOn:$restorePrefs)
                if FileManager.default.fileExists(atPath:Archive.rollback.path) {
                    Button("撤回上次恢复") { load(Archive.rollback,undo:true) }
                }
            } footer: { Text("合并时同一条笔记和进度保留本机版本。恢复前会在本机保存一份快照。") }
            if !status.isEmpty { Text(status).font(.subheadline) }
        }.navigationTitle("备份与恢复").navigationBarTitleDisplayMode(.inline)
        .fileExporter(isPresented:$exporting,document:file,contentType:notes ? .plainText : .json,
                      defaultFilename:"知更助手-\(Records.key(Date()))" + (notes ? ".md" : ".json")) { result in
            do {
                _ = try result.get()
                if !notes { UserDefaults.standard.set(Date().timeIntervalSince1970,forKey:"lastBackup") }
                status = "文件已导出"
            } catch { status = "未能导出文件" }
        }
        .fileImporter(isPresented:$importing,allowedContentTypes:[.json]) { result in
            if let url = try? result.get() { load(url,undo:false) }
        }
        .alert(rollback ? "回到恢复前？" : "合并备份？",isPresented:Binding(get:{candidate != nil},set:{ if !$0 {candidate = nil} }),presenting:candidate) { archive in
            Button("取消",role:.cancel) {}
            Button(rollback ? "回到快照" : "合并") { restore(archive) }
        } message:{ archive in
            Text("\(Records.key(archive.created)) · \(archive.records.favorites.count) 篇收藏、\(archive.records.notes.count) 条笔记。" + (rollback ? "此后新增的记录将被替换。" : "当前收藏与笔记会保留。"))
        }
    }
    private func export(_ asNotes:Bool) {
        do {
            let bytes = asNotes ? Data(store.records.notes.map(\.markdown).joined(separator:"\n\n---\n\n").utf8) : try JSONEncoder().encode(Archive(store.records))
            notes = asNotes
            file = ExportFile(data:bytes)
            exporting = true
        } catch { status = "生成文件失败" }
    }
    private func load(_ url:URL,undo:Bool) {
        let granted = url.startAccessingSecurityScopedResource()
        defer { if granted { url.stopAccessingSecurityScopedResource() } }
        do {
            guard (try url.resourceValues(forKeys:[.fileSizeKey]).fileSize ?? 0) <= 100_000_000 else { throw LibraryError.unavailable }
            let archive = try JSONDecoder().decode(Archive.self,from:Data(contentsOf:url))
            _ = try archive.validated()
            rollback = undo
            candidate = archive
        } catch { status = "无法读取或校验备份，原记录未改动" }
    }
    private func restore(_ archive:Archive) {
        do {
            let prefs = try archive.validated()
            try LocalFiles.write(Archive(store.records),to:Archive.rollback)
            guard store.change({ if rollback { $0 = archive.records } else { $0.merge(archive.records) } }) else { return }
            let defaults = UserDefaults.standard
            if let listening = archive.listening {
                if rollback {
                    for key in defaults.dictionaryRepresentation().keys where Archive.listeningKey(key) { defaults.removeObject(forKey:key) }
                }
                for (key,value) in listening {
                    if key.hasPrefix("listen.") { defaults.set(max(value,defaults.double(forKey:key)),forKey:key) }
                    else if defaults.object(forKey:key) == nil { defaults.set(Int(value),forKey:key) }
                }
            }
            if restorePrefs {
                for key in Archive.keys { UserDefaults.standard.set(prefs[key],forKey:key) }
            }
            status = "已恢复，现有 \(store.records.notes.count) 条笔记"
        } catch { status = "备份校验或快照保存失败，未恢复" }
    }
}

struct QuoteCard: View {
    let mark:Mark
    @Environment(\.dismiss) private var dismiss
    var card:some View {
        VStack(alignment:.leading,spacing:20) {
            Image(systemName:"quote.opening").font(.title).foregroundStyle(Color.readerAccent)
            Text(mark.quote).font(.system(size:19,design:.serif)).lineSpacing(7)
            if !mark.note.isEmpty { Divider(); Text(mark.note).font(.body).lineSpacing(5) }
            Text(mark.entry.article.t + "\n" + mark.entry.subtitle).font(.footnote).foregroundStyle(.secondary).lineSpacing(4)
            Text("知更助手   ·   " + Records.key(mark.created)).font(.caption).foregroundStyle(.secondary)
        }.frame(maxWidth:.infinity,alignment:.leading).padding(24).background(Color(uiColor:.systemBackground))
    }
    var body:some View {
        NavigationStack {
            ScrollView { card.clipShape(RoundedRectangle(cornerRadius:18)).padding() }
                .background(Color.pageBase).navigationTitle("分享摘录").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement:.cancellationAction) { ClosePanel { dismiss() } }
                    ToolbarItem(placement:.confirmationAction) {
                        if let image = rendered {
                            ShareLink(item:image,preview:SharePreview(mark.entry.article.t,image:image))
                        } else { ShareLink(item:mark.markdown) }
                    }
                }
        }
    }
    @MainActor private var rendered: Image? {
        guard mark.quote.count + mark.note.count < 3000 else { return nil }
        let renderer = ImageRenderer(content:card.frame(width:360).environment(\.colorScheme,.light))
        renderer.scale = 2
        return renderer.uiImage.map { Image(uiImage:$0) }
    }
}
