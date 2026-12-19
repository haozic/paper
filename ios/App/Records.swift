import Foundation

struct Entry: Codable, Identifiable {
    let source: Publication
    let article: Article
    var id: String { source.id + "|" + article.u }
    var issue: Issue {
        Issue(source: source, year: article.y, number: article.i, count: 1, articles: [article])
    }
    var subtitle: String { source.name + " · " + issue.label }
    func matches(_ query: String) -> Bool {
        [article.t, article.author, article.section].contains { $0.localizedStandardContains(query) }
    }
}

struct Mark: Codable, Identifiable {
    var id = UUID()
    let entry: Entry
    let paragraph: Int
    let offset: Int
    let quote: String
    var note = ""
    var color = 0
    var created = Date()
    func range(in text: String) -> NSRange? {
        let source = text as NSString
        let range = NSRange(location: offset, length: (quote as NSString).length)
        guard offset >= 0, NSMaxRange(range) <= source.length, source.substring(with: range) == quote else { return nil }
        return range
    }
}

struct Visit: Codable, Identifiable {
    let entry: Entry
    var last: Date
    var seconds = 0
    var count = 0
    var id: String { entry.id }
}

struct Records: Codable {
    var favorites: [Entry] = []
    var tags: [String: [String]] = [:]
    var notes: [Mark] = []
    var days: [String: [String: Visit]] = [:]
    var positions: [String: Int] = [:]

    var progress: [String:Int]? = nil
    static func percent(offset:Double, height:Double, viewport:Double) -> Int {
        let distance = height - viewport
        guard distance > 1 else { return 100 }
        if offset >= distance - 1 { return 100 }
        return Int(max(0,min(99,100 * offset / distance)))
    }
    mutating func remember(_ id:String, position:Int, total:Int, percent:Int) {
        guard total > 0 else { return }
        positions[id] = min(position,total-1)
        if progress == nil { progress = [:] }
        progress?[id] = percent
    }
    static func key(_ date: Date) -> String {
        let p = Calendar.current.dateComponents([.year,.month,.day], from: date)
        return String(format: "%04d-%02d-%02d", p.year!, p.month!, p.day!)
    }
    mutating func visit(_ entry: Entry, at date: Date, seconds: Int = 0) {
        let key = Self.key(date)
        var v = days[key]?[entry.id] ?? Visit(entry: entry, last: date)
        v.last = date
        if seconds == 0 || v.count == 0 { v.count += 1 }
        v.seconds += seconds
        days[key, default: [:]][entry.id] = v
    }
    mutating func update(_ mark: Mark) {
        notes.removeAll { $0.id == mark.id }
        notes.insert(mark, at: 0)
    }
}

struct Download: Codable, Identifiable {
    let issue: Issue
    let edition: Edition
    var id: String { issue.id }
}

enum LocalFiles {
    static let root = URL.applicationSupportDirectory.appending(path: "Zhigeng", directoryHint: .isDirectory)
    static let personal = root.appending(path: "records.json")
    static let offline = root.appending(path: "Offline", directoryHint: .isDirectory)
    static func path(_ issue: Issue) -> URL { offline.appending(path: issue.id + ".json") }
    static func write<T: Encodable>(_ value: T, to url: URL) throws {
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try JSONEncoder().encode(value).write(to: url, options: .atomic)
    }
    static func read(_ issue: Issue) throws -> Download {
        try JSONDecoder().decode(Download.self, from: Data(contentsOf: path(issue)))
    }
    static func list() -> [Issue] {
        let files = (try? FileManager.default.contentsOfDirectory(at: offline, includingPropertiesForKeys: nil)) ?? []
        struct Header: Decodable { let issue: Issue }
        return files.compactMap { url in
            try? JSONDecoder().decode(Header.self, from: Data(contentsOf: url)).issue
        }.sorted { ($0.year, $0.number) > ($1.year, $1.number) }
    }
}

extension Library {
    static var stamp: String { String(Int(Date().timeIntervalSince1970) / 300) }
    static func resolve(_ entry: Entry) async throws -> Download {
        if let local = try? LocalFiles.read(entry.issue) { return local }
        let source = entry.source
        let issue: Issue
        if source == .studytimes { issue = entry.issue }
        else {
            let list = try await issues(source, version: stamp)
            guard let found = list.first(where: { $0.id == entry.issue.id }) else { throw LibraryError.unavailable }
            issue = found
        }
        let content = try await edition(issue, version: stamp)
        return Download(issue: issue, edition: content)
    }

    static func search(_ source: Publication, query: String) async throws -> [Entry] {
        var results: [Entry] = []
        func append(_ rows: [Article]) {
            for article in rows where article.h != .missing {
                let entry = Entry(source: source, article: article)
                if entry.matches(query) { results.append(entry) }
            }
        }
        if source == .studytimes {
            let index: PaperIndex = try await fetch("data/studytimes/catalog.json", version: stamp)
            let years = Set(index.months.keys.map { String($0.prefix(4)) })
            for year in years.sorted(by: >) {
                try Task.checkCancellation()
                let rows: [Article] = try await fetch("data/studytimes/years/\(year).json", version: stamp)
                append(rows)
            }
        } else {
            let rows: [Article] = try await fetch("\(source.root)/meta.json", version: stamp)
            append(rows)
        }
        return results.sorted { ($0.article.y,$0.article.i) > ($1.article.y,$1.article.i) }
    }

    static func localSearch(_ issues: [Issue], query: String) async -> [Entry] {
        var matches = [Entry]()
        for issue in issues {
            if Task.isCancelled { break }
            guard let book = try? LocalFiles.read(issue) else { continue }
            for article in book.edition.readable {
                let e = Entry(source: issue.source, article: article)
                if e.matches(query) || book.edition.bodies[article.u]?.localizedStandardContains(query) == true { matches.append(e) }
            }
        }
        return matches
    }
}
