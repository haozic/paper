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

    var offsets:[String:Double]?
    var pinned:Set<String>?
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
    mutating func renameTag(_ old:String,to new:String) {
        for (id,labels) in tags where labels.contains(old) {
            var names = Set(labels)
            names.remove(old)
            if !new.isEmpty { names.insert(new) }
            tags[id] = names.sorted()
        }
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
        try await ReadingCache.shared.resolve(entry)
    }

    static func search(_ source: Publication, query: String, year selectedYear:Int = 0) async throws -> [Entry] {
        var results: [Entry] = []
        func append(_ rows: [Article]) {
            for article in rows where article.h != .missing {
                let entry = Entry(source: source, article: article)
                if entry.matches(query) { results.append(entry) }
            }
        }
        if source == .studytimes {
            let list = await ReadingCache.shared.catalog(source)
            let years = Set(list.map { String($0.year) })
            var missing = false
            for year in years.sorted(by: >) where selectedYear == 0 || year == String(selectedYear) {
                try Task.checkCancellation()
                let key = list.first(where:{ String($0.year) == year })?.date ?? stamp
                do { append(try await ReadingCache.shared.paperYear(year,revision:key)) }
                catch {
                    missing = true
                    let files = await ReadingCache.shared.searchable(LocalFiles.list())
                    for issue in files where issue.source == source && String(issue.year) == year {
                        if let edition = await ReadingCache.shared.local(issue) { append(edition.articles) }
                    }
                }
            }
            if missing && results.isEmpty { throw LibraryError.unavailable }
        } else {
            let list = await ReadingCache.shared.catalog(source)
            for issue in list { append(issue.articles) }
        }
        return results.sorted { ($0.article.y,$0.article.i) > ($1.article.y,$1.article.i) }
    }
}

enum TextMap {
    static func hits(_ text:String,_ query:String) -> [NSRange] {
        guard !query.isEmpty else { return [] }
        let line = text as NSString
        var ranges:[NSRange] = []
        var start = 0
        while start < line.length {
            let range = line.range(of:query,options:.caseInsensitive,range:NSRange(location:start,length:line.length-start))
            guard range.location != NSNotFound,range.length > 0 else { break }
            ranges.append(range)
            start = NSMaxRange(range)
        }
        return ranges
    }
    static func sentences(_ text:String) -> [NSRange] {
        var ranges:[NSRange] = []
        var start = 0, end = 0
        var boundary = false
        for c in text {
            if boundary && !"。！？!?；」』”’）…".contains(c) && !c.isWhitespace {
                ranges.append(NSRange(location:start,length:end-start))
                start = end
                boundary = false
            }
            end += c.utf16.count
            if "。！？!?；".contains(c) { boundary = true }
        }
        if end > start { ranges.append(NSRange(location:start,length:end-start)) }
        return ranges
    }
}

extension Paragraph {
    func visibleRange(_ mark:Mark,in plain:String) -> NSRange? {
        guard prefixLength > 0 else { return mark.range(in:plain) }
        let start = max(0,mark.offset-prefixLength)
        let quote = (mark.quote as NSString).substring(from:min(mark.quote.utf16.count,max(0,prefixLength-mark.offset)))
        let range = NSRange(location:start,length:quote.utf16.count)
        guard !quote.isEmpty,NSMaxRange(range) <= plain.utf16.count,(plain as NSString).substring(with:range) == quote else { return nil }
        return range
    }
}
