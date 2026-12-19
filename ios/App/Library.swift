import Foundation

enum Publication: String, Codable, CaseIterable, Identifiable, Hashable {
    case qs, hqwg, djyj, studytimes
    var id: String { rawValue }
    var name: String {
        switch self {
        case .qs: return "求是"
        case .hqwg: return "红旗文稿"
        case .djyj: return "党建研究"
        case .studytimes: return "学习时报"
        }
    }
    var root: String { self == .djyj ? "data" : "data/\(rawValue)" }
    var cover: String { self == .studytimes ? "\(root)/cover.jpg" : "assets/img/cover_\(rawValue).jpg" }
}

struct Article: Codable, Identifiable {
    enum Availability: String, Codable {
        case available, missing
        init(from decoder: Decoder) throws {
            let value = try decoder.singleValueContainer()
            if let key = try? value.decode(String.self), let state = Self(rawValue: key) { self = state; return }
            if let flag = try? value.decode(Bool.self) {
                self = flag ? .available : .missing
            } else {
                self = try value.decode(Int.self) == 0 ? .missing : .available
            }
        }
    }
    let h: Availability?
    let t: String
    let u: String
    let s: String?
    let a: String?
    let intro:String?
    let subtitle:String?
    let also:[String]?
    let y: Int
    let i: Int
    var id: String { u }
    var author: String { (a ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }
    var section: String { (s ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }
}

struct Issue: Codable, Identifiable {
    let source: Publication
    let year: Int
    let number: Int
    let count: Int
    let articles: [Article]
    var id: String { "\(source.rawValue)-\(year)-\(number)" }
    var date: String { String(format: "%04d-%02d-%02d", year, number / 100, number % 100) }
    var label: String {
        source == .studytimes ? "\(year)年\(number / 100)月\(number % 100)日" : "\(year)年第\(number)期"
    }
    var included:Bool { Self.files.contains(id+".json") }
    private static let files = Set((try? FileManager.default.contentsOfDirectory(atPath:ReadingCache.starter.path)) ?? [])
    var path: String {
        if source == .studytimes {
            let part = min(3, (number % 100 + 9) / 10)
            return "\(source.root)/issues/\(date.prefix(7))-\(part).json"
        }
        return "\(source.root)/issues/\(year)-\(number).json"
    }
}

struct Edition: Codable {
    let articles: [Article]
    let bodies: [String: String]
    var readable: [Article] {
        articles.filter { !(bodies[$0.u] ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    }
}

struct PaperIndex: Decodable {
    struct Day: Decodable { let date: String; let count: Int }
    let months: [String: [Day]]
}

struct Revision: Codable {
    let latest: [Int]
    let version: String
    let cover: String?
}

enum LibraryError: Error { case unavailable }

enum Library {
    static func url(_ path: String, version: String) -> URL {
        URL(string: "https://paper.zhouhao.cn/\(path)")!.appending(queryItems: [URLQueryItem(name: "v", value: version)])
    }

    static func fetch<T: Decodable>(_ path: String, version: String) async throws -> T {
        let request = URLRequest(url: url(path, version: version), timeoutInterval: 12)
        let (data, response) = try await URLSession.shared.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw LibraryError.unavailable }
        return try JSONDecoder().decode(T.self, from: data)
    }

    static func issues(_ source: Publication, version: String) async throws -> [Issue] {
        if source == .studytimes {
            let index: PaperIndex = try await fetch("\(source.root)/catalog.json", version: version)
            return paperIssues(index)
        }
        let entries: [Article] = try await fetch("\(source.root)/meta.json", version: version)
        return magazineIssues(source, entries)
    }

    static func paperIssues(_ index: PaperIndex) -> [Issue] {
        index.months.values.flatMap { $0 }.compactMap { day -> Issue? in
            let parts = day.date.split(separator: "-").compactMap { Int($0) }
            guard parts.count == 3 else { return nil }
            return Issue(source: .studytimes, year: parts[0], number: parts[1]*100 + parts[2],
                         count: day.count, articles: [])
        }.sorted { $0.date > $1.date }
    }

    static func magazineIssues(_ source: Publication, _ articles: [Article]) -> [Issue] {
        Dictionary(grouping: articles, by: { $0.y * 100 + $0.i }).values.compactMap { rows -> Issue? in
            guard let first = rows.first else { return nil }
            return Issue(source: source, year: first.y, number: first.i, count: rows.count, articles: rows)
        }.sorted { ($0.year, $0.number) > ($1.year, $1.number) }
    }

    static func edition(_ issue: Issue, version: String) async throws -> Edition {
        if issue.source == .studytimes {
            let batch: [String: Edition] = try await fetch(issue.path, version: version)
            guard let edition = batch[issue.date] else { throw LibraryError.unavailable }
            return edition
        }
        if issue.articles.allSatisfy({ $0.h == .missing }) {
            return Edition(articles: issue.articles, bodies: [:])
        }
        let bodies: [String: String] = try await fetch(issue.path, version: version)
        return Edition(articles: issue.articles, bodies: bodies)
    }
}

struct Plate:Identifiable {
    let id:String
    var rows:[Article] = []
    var number:String { id.components(separatedBy:"：").first?.replacingOccurrences(of:"版",with:"") ?? "" }
    var topic:String { id.components(separatedBy:"：").dropFirst().joined(separator:"：") }
    static func group(_ rows:[Article]) -> [Plate] {
        var names = Set<String>()
        for row in rows {
            names.insert(row.section)
            names.formUnion(row.also ?? [])
        }
        return names.sorted { $0.localizedStandardCompare($1) == .orderedAscending }.map { name in
            var seen = Set<String>()
            let articles = rows.filter { ($0.section == name || ($0.also ?? []).contains(name)) && seen.insert($0.u).inserted }
            return Plate(id:name,rows:articles)
        }
    }
}
