import SwiftUI

@MainActor
final class Downloads:ObservableObject {
    @Published var running = false
    @Published var status = ""
    @Published var completed = 0
    @Published var total = 0
    private var task:Task<Void,Never>?
    func cancel() { task?.cancel() }
    func begin(_ store:Personal,sources:[Publication],year:Int? = nil,latest:Bool = false,month:Int = 0) {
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
                        (year == nil || issue.year == year) && (month == 0 || issue.number/100 == month) && !saved.contains(issue.id) && !issue.included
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
    @State private var month = 0
    @State private var confirm = false
    @State private var sizes = [Int64](repeating:0,count:4)
    @State private var clearing = false
    private func bytes(_ i:Int) -> String { ByteCountFormatter.string(fromByteCount:sizes[i],countStyle:.file) }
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
                if source == Publication.studytimes.id && year > 0 {
                    Picker("月份",selection:$month) {
                        Text("全年").tag(0)
                        ForEach(1...12,id:\.self) { Text("\($0) 月").tag($0) }
                    }
                }
                if job.running {
                    ProgressView(value:Double(job.completed),total:Double(max(1,job.total)))
                    Button("暂停下载") { job.cancel() }
                } else {
                    Button("批量下载正文",systemImage:"arrow.down.circle") { confirm = true }
                }
                if !job.status.isEmpty { Text(job.status).font(.caption).foregroundStyle(Color.detailText) }
            } footer:{ Text("三刊已有历史正文随包保存，批量下载会跳过内置期次。下载可能使用移动数据，建议连接 Wi-Fi。已下载的期次可从书架直接打开，插图仍需联网。") }
            Section {
                LabeledContent("随包目录和正文",value:bytes(2))
                LabeledContent("主动下载",value:bytes(3))
                LabeledContent("临时目录和正文",value:bytes(0))
                LabeledContent("搜索索引",value:bytes(1))
                Button("清理临时文件",role:.destructive) { clearing = true }
                    .disabled(job.running || sizes[0]+sizes[1] == 0)
                    .confirmationDialog("清除临时正文、目录和搜索索引？",isPresented:$clearing,titleVisibility:.visible) {
                        Button("清理",role:.destructive) {
                            Task {
                                do { sizes = try await ReadingCache.shared.storage(clear:true) }
                                catch { store.problem = "部分缓存未能清除" }
                            }
                        }
                    }
            } header: { Text("存储空间") } footer: {
                Text("清理后可重新联网获取。保留随包内容、主动下载、收藏、笔记及阅读记录。")
            }
            Section("已下载 \(store.downloads.count) 期") {
                DownloadList(query:"")
            }
        }.navigationTitle("下载与存储")
        .confirmationDialog("下载所选范围内的正文？全部年份可能占用较多流量和存储空间。",isPresented:$confirm,titleVisibility:.visible) {
            Button("开始下载") {
                let chosen = Publication.allCases.filter { enabled(sources,$0) && (source.isEmpty || $0.id == source) }
                job.begin(store,sources:chosen,year:year > 0 ? year:nil,latest:year == -1,month:source == Publication.studytimes.id && year > 0 ? month:0)
            }
        }
        .sensoryFeedback(.success,trigger:job.running) { was,isRunning in was && !isRunning && job.status.hasPrefix("已完成") && job.completed > 0 }
        .task(id:"\(job.running)-\(store.downloads.count)") {
            guard !job.running else { return }
            if let values = try? await ReadingCache.shared.storage(clear:false) { sizes = values }
        }
    }
}
