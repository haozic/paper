import Foundation

struct Archive: Codable {
    let version: Int
    let created: Date
    let records: Records
    let preferences: Data
    let listening: [String:Double]?
    static let keys = ["justified","tracking","mediumText","redTitles","paragraphGap","keepAwake","hideOnScroll","font","size","spacing","margin","indent","paper","appearance","sources","speed","voiceID","autoplay","followVoice","collapseIssues","newBadges","shelfOrder"]
    static let rollback = LocalFiles.root.appending(path:"before-restore.json")

    init(_ data: Records, defaults: UserDefaults = .standard) throws {
        version = 1
        created = Date()
        records = data
        listening = defaults.dictionaryRepresentation().reduce(into:[String:Double]()) { result,pair in
            if Self.listeningKey(pair.key),let value = pair.value as? Double { result[pair.key] = value }
        }
        var prefs = [String:Any]()
        for key in Self.keys { prefs[key] = defaults.object(forKey:key) }
        preferences = try PropertyListSerialization.data(fromPropertyList:prefs,format:.binary,options:0)
    }
    static func listeningKey(_ key:String) -> Bool {
        key.range(of:#"^(listen\.[0-9]{4}-[0-9]{2}-[0-9]{2}|(speech|sentence)\.https?://.+)$"#,options:.regularExpression) != nil
    }
    func validated() throws -> [String:Any] {
        guard version == 1,
              listening?.allSatisfy({ Self.listeningKey($0.key) && (-1...10000000).contains($0.value) }) ?? true,
              let prefs = try PropertyListSerialization.propertyList(from:preferences,format:nil) as? [String:Any],
              Set(prefs.keys).isSubset(of:Set(Self.keys)),
              records.notes.allSatisfy({ (0...3).contains($0.color) && $0.offset >= 0 && $0.offset < 10_000_000 && $0.paragraph >= 0 && !$0.quote.isEmpty }),
              records.days.values.allSatisfy({ day in day.values.allSatisfy { (0...864000).contains($0.seconds) && (0...1000000).contains($0.count) } }),
              records.offsets?.values.allSatisfy({ (0...10000000).contains($0) }) ?? true,
              records.progress?.values.allSatisfy({ (0...100).contains($0) }) ?? true,
              Set(records.notes.map(\.id)).count == records.notes.count else { throw LibraryError.unavailable }
        let ranges:[String:ClosedRange<Double>] = ["tracking":0...2,"paragraphGap":0...2,"appearance":0...2,"size":15...30,"spacing":0.2...0.8,"margin":14...32,"paper":0...4,"speed":0.75...1.75]
        for (key,value) in prefs {
            if let range = ranges[key] {
                guard let number = value as? NSNumber, range.contains(number.doubleValue) else { throw LibraryError.unavailable }
            } else if ["font","sources","voiceID","shelfOrder"].contains(key) {
                guard value is String else { throw LibraryError.unavailable }
            } else if !(value is Bool) { throw LibraryError.unavailable }
        }
        let entries = records.favorites + records.notes.map(\.entry) + records.days.values.flatMap { $0.values.map(\.entry) }
        guard entries.allSatisfy({ (1900...2200).contains($0.article.y) && (1...1231).contains($0.article.i) &&
            ["https","http"].contains(URL(string:$0.article.u)?.scheme ?? "") }) else { throw LibraryError.unavailable }
        return prefs
    }
}

extension Records {
    mutating func merge(_ other:Records) {
        var ids = Set(favorites.map(\.id))
        for item in other.favorites where ids.insert(item.id).inserted { favorites.append(item) }
        for (id,values) in other.tags { tags[id] = Set((tags[id] ?? []) + values).sorted() }
        var seen = Set(notes.map(\.id))
        for note in other.notes where seen.insert(note.id).inserted { notes.append(note) }
        notes.sort { $0.created > $1.created }
        pinned = (pinned ?? []).union(other.pinned ?? [])
        for (key,value) in other.offsets ?? [:] where positions[key] == nil {
            if offsets == nil { offsets = [:] }
            offsets?[key] = value
        }
        positions.merge(other.positions) { local,_ in local }
        progress = (progress ?? [:]).merging(other.progress ?? [:]) { local,_ in local }
        for (date,visits) in other.days {
            days[date,default:[:]].merge(visits) { local,incoming in
                var result = local
                result.last = max(local.last,incoming.last)
                result.seconds = max(local.seconds,incoming.seconds)
                result.count = max(local.count,incoming.count)
                return result
            }
        }
    }
}

extension Mark {
    var markdown:String {
        let quoteLines = quote.replacingOccurrences(of:"\n",with:"\n> ")
        return "## \(entry.article.t)\n\n\(note)\n\n> \(quoteLines)\n\n\(entry.subtitle) · \(Records.key(created))\n\n\(entry.article.u)"
    }
}
