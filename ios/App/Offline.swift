import SwiftUI

@MainActor
final class Downloads:ObservableObject {
    @Published var running = false
    @Published var status = ""
    @Published var completed = 0
    @Published var total = 0
    private var task:Task<Void,Never>?
    func cancel() { task?.cancel() }
    func begin(_ store:Personal,sources:[Publication],year:Int? = nil,latest:Bool = false) {
        guard !running else { return }
        running = true
        total = 0
        completed = 0
        status = "检查目录…"
        task = Task {
            defer { running = false }
            var failures = 0
            var list:[Issue] = []
            let version = Library.stamp
            let saved = Set(store.downloads.map(\.id))
            for source in sources {
                if Task.isCancelled { break }
                do {
                    let cache = ReadingCache.shared
                    let existing = await cache.catalog(source)
                    let issues: [Issue]
                    if latest || existing.isEmpty {
                        do { issues = try await cache.refresh(source,version:version) }
                        catch { if existing.isEmpty { throw error }; issues = existing; failures += 1 }
                    } else { issues = existing }
                    list += issues.prefix(latest ? 1 : issues.count).filter { issue in
                        (year == nil || issue.year == year) && !saved.contains(issue.id)
                    }
                } catch { failures += 1 }
            }
            total = list.count
            var batch:[String:Edition] = [:]
            var last = ""
            for issue in list {
                if Task.isCancelled { break }
                status = issue.source.name + " · " + issue.label
                do {
                    let edition:Edition
                    if let local = await ReadingCache.shared.local(issue) { edition = local }
                    else if issue.source == .studytimes {
                        if last != issue.path {
                            batch = try await Library.fetch(issue.path,version:version)
                            last = issue.path
                        }
                        guard let value = batch[issue.date] else { throw LibraryError.unavailable }
                        edition = value
                    } else { edition = try await Library.edition(issue,version:version) }
                    try Task.checkCancellation()
                    if !edition.readable.isEmpty {
                        let book = Download(issue:issue,edition:edition)
                        try await Task.detached { try LocalFiles.write(book,to:LocalFiles.path(issue)) }.value
                        store.register(issue)
                        _ = try? await Task.detached(priority:.utility) { try SearchIndex.search(issue,"") }.value
                    }
                } catch { failures += 1 }
                completed += 1
            }
            status = Task.isCancelled ? "已暂停，再次下载时跳过已有期次" : (failures > 0 ? "\(failures) 项未完成，可重试" : "已完成，跳过已有期次及无正文目录")
        }
    }
}

struct OfflinePage:View {
    @EnvironmentObject private var store:Personal
    @EnvironmentObject private var job:Downloads
    @AppStorage("autoOffline") private var automatic = false
    @AppStorage("sources") private var sources = allSources
    @State private var year = 0
    @State private var source = ""
    @State private var confirm = false
    @State private var bytes:Int64 = 0
    var body:some View {
        List {
            Section {
                Toggle(isOn:$automatic) { Label("自动保存最新一期",systemImage:"arrow.triangle.2.circlepath") }
                Picker("刊物",selection:$source) {
                    Text("书架全部").tag("")
                    ForEach(Publication.allCases.filter { enabled(sources,$0) }) { Text($0.name).tag($0.id) }
                }
                Picker("范围",selection:$year) {
                    Text("全部年份").tag(0)
                    Text("最新一期").tag(-1)
                    ForEach(Array((2019...max(2019,Calendar.current.component(.year,from:Date()))).reversed()),id:\.self) { Text(String($0)).tag($0) }
                }
                if job.running {
                    ProgressView(value:Double(job.completed),total:Double(max(1,job.total)))
                    Button("暂停下载") { job.cancel() }
                } else {
                    Button("批量下载正文",systemImage:"arrow.down.circle") { confirm = true }
                }
                if !job.status.isEmpty { Text(job.status).font(.caption).foregroundStyle(Color.detailText) }
            } footer:{ Text("自动下载仅针对书架最新一期。下载可能使用移动数据，建议连接 Wi-Fi。已下载的期次可从书架直接打开，插图仍需联网。") }
            Section("已下载 \(store.downloads.count) 期 · " + ByteCountFormatter.string(fromByteCount:bytes,countStyle:.file)) {
                DownloadList(query:"")
            }
        }.navigationTitle("下载与存储")
        .confirmationDialog("下载所选范围内的正文？全部年份可能占用较多流量和存储空间。",isPresented:$confirm,titleVisibility:.visible) {
            Button("开始下载") {
                let chosen = Publication.allCases.filter { enabled(sources,$0) && (source.isEmpty || $0.id == source) }
                job.begin(store,sources:chosen,year:year > 0 ? year:nil,latest:year == -1)
            }
        }
        .task(id:"\(job.running)-\(store.downloads.count)") {
            guard !job.running else { return }
            bytes = await Task.detached {
                let urls = (try? FileManager.default.contentsOfDirectory(at:LocalFiles.offline,includingPropertiesForKeys:[.fileSizeKey])) ?? []
                return urls.reduce(Int64(0)) { $0 + Int64((try? $1.resourceValues(forKeys:[.fileSizeKey]).fileSize) ?? 0) }
            }.value
        }
    }
}
