import Foundation

// Each issue has an independent, disposable bigram filter. Confirm all hits in
// the original paragraph so collisions never produce incorrect search results.
struct SearchIndex:Codable {
    let modified:Date
    var origin:String? = nil
    var bits = Data(repeating:0,count:16384)
    static func pairs(_ text:String,_ visit:(Int)->Bool) -> Bool {
        var previous:UInt32?
        for scalar in text.lowercased().unicodeScalars {
            if let previous {
                let hash = (previous &* 2654435761) ^ (scalar.value &* 2246822519)
                if !visit(Int(hash >> 15)) { return false }
            }
            previous = scalar.value
        }
        return true
    }
    mutating func insert(_ text:String) {
        _ = Self.pairs(text) { i in bits[i/8] |= 1 << (i%8); return true }
    }
    func possible(_ term:String) -> Bool {
        guard bits.count == 16384 else { return true }
        return Self.pairs(term) { i in bits[i/8] & (1 << (i%8)) != 0 }
    }
    static func path(_ issue:Issue) -> URL {
        URL.cachesDirectory.appending(path:"TextIndex").appending(path:issue.id+".json")
    }
    static func lines(_ article:Article,_ book:Download) -> [String] {
        Paragraph.parse(book.edition.bodies[article.u] ?? "",article:article).filter { $0.image == nil }.map { $0.text.replacingOccurrences(of:"**",with:"") }
    }
    static func search(_ issue:Issue,_ term:String) throws -> [TextHit] {
        let file = issue.id+".json"
        let offline = LocalFiles.path(issue)
        let temporary = URL.cachesDirectory.appending(path:"Reader").appending(path:file)
        let seed = ReadingCache.starter.appending(path:file)
        func modified(_ url:URL) -> Date? { try? url.resourceValues(forKeys:[.contentModificationDateKey]).contentModificationDate }
        let disk = modified(offline)
        let cache = modified(temporary)
        let source = (cache ?? .distantPast) > (disk ?? .distantPast) ? temporary : (disk == nil ? seed:offline)
        guard let date = modified(source) else { throw LibraryError.unavailable }
        let url = path(issue)
        var old = try? JSONDecoder().decode(Self.self,from:Data(contentsOf:url))
        if old?.origin != source.path { old = nil }
        if source == seed,let filter = try? Data(contentsOf:ReadingCache.starter.appending(path:issue.id+".bits")) {
            var ready = Self(modified:date)
            ready.bits = filter
            old = ready
        }
        if let old,old.modified == date,!old.possible(term) { return [] }
        let book:Download
        if source == offline { book = try LocalFiles.read(issue) }
        else { book = Download(issue:issue,edition:try JSONDecoder().decode(Edition.self,from:Data(contentsOf:source))) }
        var index = Self(modified:date)
        index.origin = source.path
        var results = [TextHit]()
        for article in book.edition.readable {
            try Task.checkCancellation()
            let lines = lines(article,book)
            if old?.modified != date { for line in lines { index.insert(line) } }
            if term.isEmpty { continue }
            for line in lines {
                guard let range = line.range(of:term,options:.caseInsensitive) else { continue }
                let snippet = String(line[..<range.lowerBound].suffix(24)) + line[range] + String(line[range.upperBound...].prefix(54))
                results.append(TextHit(entry:Entry(source:issue.source,article:article),snippet:String(snippet)))
                break
            }
        }
        if old?.modified != date { try? LocalFiles.write(index,to:url) }
        return results
    }
}

struct TextHit {
    let entry:Entry
    let snippet:String
}
