import Foundation

actor ReadingCache {
    static let shared = ReadingCache()
    static let starter = Bundle.main.bundleURL.appending(path:"Starter",directoryHint:.isDirectory)
    private let root:URL
    private let bundled:URL
    private var catalogs:[Publication:[Issue]] = [:]
    private var tasks:[String:Task<Edition,Error>] = [:]
    private var refreshing:[Publication:Task<[Issue],Error>] = [:]
    private var lastCheck:[Publication:String] = [:]

    init(root:URL = URL.cachesDirectory.appending(path:"Reader",directoryHint:.isDirectory), bundled:URL = ReadingCache.starter) {
        self.root = root
        self.bundled = bundled
    }

    private func decode<T:Decodable>(_ type:T.Type,_ url:URL) -> T? {
        guard let data = try? Data(contentsOf:url) else { return nil }
        return try? JSONDecoder().decode(type,from:data)
    }
    func catalog(_ source:Publication) -> [Issue] {
        if let memory = catalogs[source] { return memory }
        let name = source.id + ".json"
        let seed = decode([Issue].self,bundled.appending(path:name)) ?? []
        let disk = decode([Issue].self,root.appending(path:name)) ?? []
        let list = Self.newest(disk,seed)
        if !list.isEmpty { catalogs[source] = list }
        return list
    }
    static func newest(_ disk:[Issue],_ seed:[Issue]) -> [Issue] {
        guard let a = disk.first else { return seed }
        guard let b = seed.first else { return disk }
        return (a.year,a.number) >= (b.year,b.number) ? disk : seed
    }
    func refresh(_ source:Publication,version:String,force:Bool = false) async throws -> [Issue] {
        if !force && lastCheck[source] == version { return catalog(source) }
        if let task = refreshing[source] { return try await task.value }
        let task = Task { try await Library.issues(source,version:version) }
        refreshing[source] = task
        defer { refreshing[source] = nil }
        let rows = try await task.value
        guard !rows.isEmpty else { throw LibraryError.unavailable }
        let list = Self.newest(rows,catalog(source))
        catalogs[source] = list
        lastCheck[source] = version
        try? LocalFiles.write(list,to:root.appending(path:source.id+".json"))
        return list
    }
    func local(_ issue:Issue) -> Edition? {
        let file = issue.id + ".json"
        let cached = root.appending(path:file)
        let offline = LocalFiles.path(issue)
        if let cacheDate = try? cached.resourceValues(forKeys:[.contentModificationDateKey]).contentModificationDate,
           let downloaded = try? offline.resourceValues(forKeys:[.contentModificationDateKey]).contentModificationDate,
           cacheDate > downloaded, let fresh = decode(Edition.self,cached) { return fresh }
        if let book = try? LocalFiles.read(issue), !book.edition.readable.isEmpty { return book.edition }
        return decode(Edition.self,cached) ?? decode(Edition.self,bundled.appending(path:file))
    }
    func edition(_ issue:Issue,version:String,force:Bool = false) async throws -> Edition {
        if !force, let saved = local(issue) { return saved }
        if let pending = tasks[issue.id] { return try await pending.value }
        let task = Task { try await Library.edition(issue,version:version) }
        tasks[issue.id] = task
        defer { tasks[issue.id] = nil }
        let result = try await task.value
        if !result.readable.isEmpty {
            try? LocalFiles.write(result,to:root.appending(path:issue.id+".json"))
            prune()
        }
        return result
    }
    func resolve(_ entry:Entry) async throws -> Download {
        let short = entry.issue
        let saved = local(short)
        if let saved, saved.readable.contains(where:{ $0.u == entry.article.u }) {
            return Download(issue:Issue(source:entry.source,year:short.year,number:short.number,count:saved.articles.count,articles:entry.source == .studytimes ? [] : saved.articles),edition:saved)
        }
        var issue = catalog(entry.source).first { $0.id == short.id }
        if issue == nil || (entry.source != .studytimes && issue?.articles.contains(where:{ $0.u == entry.article.u }) == false) {
            issue = try await refresh(entry.source,version:Library.stamp,force:true).first { $0.id == short.id }
        }
        guard let issue else { throw LibraryError.unavailable }
        let value = try await edition(issue,version:Library.stamp,force:saved != nil)
        return Download(issue:issue,edition:value)
    }
    private func prune() {
        let fm = FileManager.default
        let urls = (try? fm.contentsOfDirectory(at:root,includingPropertiesForKeys:[.contentModificationDateKey])) ?? []
        let files = urls.filter { $0.lastPathComponent.contains("-") }.map { url in
            (url,(try? url.resourceValues(forKeys:[.contentModificationDateKey]).contentModificationDate) ?? Date.distantPast)
        }.sorted { $0.1 > $1.1 }
        for file in files.dropFirst(32) { try? fm.removeItem(at:file.0) }
    }
}
