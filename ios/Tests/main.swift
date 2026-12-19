import Foundation

func json<T: Decodable>(_ path: String) throws -> T {
    try JSONDecoder().decode(T.self, from: Data(contentsOf: URL(fileURLWithPath: path)))
}

let starter = URL(fileURLWithPath:"ios/build/Starter",isDirectory:true)
try FileManager.default.createDirectory(at:starter,withIntermediateDirectories:true)
for source in Publication.allCases {
    let issues: [Issue]
    if source == .studytimes {
        issues = Library.paperIssues(try json("data/studytimes/catalog.json"))
    } else {
        issues = Library.magazineIssues(source, try json("\(source.root)/meta.json"))
    }
    precondition(!issues.isEmpty)
    try LocalFiles.write(issues,to:starter.appending(path:source.id+".json"))
    try Data(contentsOf:URL(fileURLWithPath:source.cover)).write(to:starter.appending(path:source.id+".jpg"))
    try Data("latest".utf8).write(to:starter.appending(path:issues[0].id+".latest"))
    let selected = source == .studytimes ? [issues.first!,issues.last!] : issues
    for issue in selected {
        if source != .studytimes && issue.articles.allSatisfy({ $0.h == .missing }) { continue }
        let edition: Edition
        if source == .studytimes {
            let days: [String: Edition] = try json(issue.path)
            edition = days[issue.date]!
            let plates = Plate.group(edition.articles)
            precondition(Set(plates.flatMap { $0.rows.map(\.u) }) == Set(edition.articles.map(\.u)))
            for article in edition.articles {
                for name in [article.section] + (article.also ?? []) {
                    let references = plates.first { $0.id == name }?.rows.filter { $0.u == article.u }
                    precondition(references?.count == 1)
                }
            }
        } else {
            edition = Edition(articles: issue.articles, bodies: try json(issue.path))
        }
        if source != .studytimes || issue.id == issues.first?.id {
            var index = SearchIndex(modified:.distantPast)
            let book = Download(issue:issue,edition:edition)
            for article in edition.readable {
                for line in SearchIndex.lines(article,book) { index.insert(line) }
            }
            try index.bits.write(to:starter.appending(path:issue.id+".bits"))
            precondition(edition.articles.allSatisfy { $0.h == .missing || !(edition.bodies[$0.u] ?? "").isEmpty })
            try LocalFiles.write(edition,to:starter.appending(path:issue.id+".json"))
        }
        let articles = edition.readable
        precondition(!articles.isEmpty)
        for article in articles where issue.id == issues.first?.id || issue.id == issues.last?.id {
            let blocks = Paragraph.parse(edition.bodies[article.u]!, article: article)
            precondition(!blocks.isEmpty, article.t)
        }
        print(source.name, issue.label, articles.count)
    }
}

let coldCache = ReadingCache(root:starter.appending(path:"unused"),bundled:starter)
for source in Publication.allCases {
    let list = await coldCache.catalog(source)
    if source != .studytimes {
        for issue in list where issue.articles.contains(where:{ $0.h != .missing }) {
            let stored = await coldCache.local(issue)
            let filterURL = starter.appending(path:issue.id+".bits")
            let bits = try Data(contentsOf:filterURL)
            precondition(bits.count == 16384)
            var filter = SearchIndex(modified:.distantPast)
            filter.bits = bits
            if let book = stored,let row = book.readable.first {
                let entry = Entry(source:source,article:row)
                let reopened = try await coldCache.resolve(entry)
                precondition(reopened.edition.bodies[row.u] != nil)
                let lines = SearchIndex.lines(row,reopened)
                if let sample = lines.first(where:{ $0.count > 3 }) {
                    precondition(filter.possible(String(sample.prefix(4))))
                }
            }
            precondition(stored?.readable.count == issue.articles.filter { $0.h != .missing }.count)
        }
    }
    let first = list.first!
    let local = await coldCache.local(first)
    precondition(local?.readable.isEmpty == false)
    let entry = Entry(source:source,article:local!.readable[0])
    let resolved = try await coldCache.resolve(entry)
    precondition(resolved.edition.bodies[entry.article.u] != nil)
    print("Starter offline OK:",source.name,first.label)
}
let sample: [Article] = try json("data/qs/meta.json")
let item = Entry(source: .qs, article: sample[0])
var records = Records()
let now = Date()
records.visit(item, at: now)
records.visit(item, at: now, seconds: 45)
let note = Mark(entry:item, paragraph:2, offset:2, quote:"读书")
precondition(note.range(in:"📖读书")?.length == 2 && note.range(in:"📖读报") == nil)
records.update(note)
var changed = note
changed.note = "重读"
records.update(changed)
records.favorites.append(item)
records.tags[item.id] = ["学习"]
let restored = try JSONDecoder().decode(Records.self, from: JSONEncoder().encode(records))
precondition(restored.days[Records.key(now)]?[item.id]?.seconds == 45)
precondition(restored.notes.count == 1 && restored.notes.first?.note == "重读")
precondition(restored.tags[item.id] == ["学习"] && restored.favorites.first?.id == item.id)
let local = Download(issue: item.issue, edition: Edition(articles: [item.article], bodies: [item.article.u:"离线正文"]))
let copy = try JSONDecoder().decode(Download.self, from: JSONEncoder().encode(local))
precondition(copy.edition.readable.first?.id == item.article.u)
// A 1.x backup has positions but no progress key.
var upgraded = restored
precondition(upgraded.progress == nil)
precondition(Records.percent(offset:-20,height:2000,viewport:600) == 0)
precondition(Records.percent(offset:0,height:300,viewport:600) == 100)
upgraded.remember(item.id,position:8,total:25,percent:Records.percent(offset:360,height:1800,viewport:800))
precondition(upgraded.progress?[item.id] == 36)
upgraded.remember(item.id,position:21,total:25,percent:Records.percent(offset:1000,height:1800,viewport:800))
let reopened = try JSONDecoder().decode(Records.self,from:JSONEncoder().encode(upgraded))
precondition(reopened.progress?[item.id] == 100 && reopened.positions[item.id] == 21)
precondition(reopened.notes.first?.note == "重读")
let headings = Paragraph.parse("**一、标题**\n**（一）小节**\n正文", article:item.article)
precondition(headings.map(\.primaryHeading) == [true,false,false])
let layout = Paragraph.parse("""
<div style="text-align:center">开篇<br>续行</div>
**一**
<div style="text-align:right">责任编辑：示例</div>
## 小标题
正文**强调**后续
**开头**正文**结尾**
<div align='left'>**二**</div>
![](https://example.org/photo.png)
图为会场
""",article:item.article)
precondition(layout.count == 10 && layout[0].centered && layout[1].centered)
precondition(layout[2].primaryHeading && layout[2].centered && !layout[2].indents)
precondition(layout[3].credit && layout[3].alignment == .right && !layout[3].indents)
precondition(layout[4].prefixLength == 3 && layout[4].text == "小标题" && layout[4].heading)
precondition(layout[5].strongRanges == [NSRange(location:2,length:2)] && layout[5].indents)
precondition(!layout[6].heading && layout[6].strongRanges.count == 2)
precondition(layout[7].alignment == .left && layout[8].image != nil && layout[9].caption && layout[9].centered)
let annotated = Paragraph.parse("## 读📖笔记",article:item.article)[0]
let oldMark = Mark(entry:item,paragraph:0,offset:6,quote:"笔记")
let wholeMark = Mark(entry:item,paragraph:0,offset:0,quote:"## 读📖笔记")
precondition(annotated.visibleRange(oldMark,in:annotated.text) == NSRange(location:3,length:2))
precondition(annotated.visibleRange(wholeMark,in:annotated.text) == NSRange(location:0,length:5))
let suite = "ZhigengTest-" + UUID().uuidString
let isolated = UserDefaults(suiteName:suite)!
isolated.set(150.5,forKey:"listen.2026-12-01")
isolated.set(4,forKey:"speech.https://example.org/sample")
isolated.set(2,forKey:"paragraphGap")
isolated.set(false,forKey:"justified")
let archive = try Archive(reopened,defaults:isolated)
precondition(archive.listening?["listen.2026-12-01"] == 150.5)
precondition(archive.listening?["speech.https://example.org/sample"] == 4)
isolated.removePersistentDomain(forName:suite)
let decoded = try JSONDecoder().decode(Archive.self,from:JSONEncoder().encode(archive))
let restoredLayout = try decoded.validated()
precondition(restoredLayout["paragraphGap"] as? Int == 2 && restoredLayout["justified"] as? Bool == false)
var merged = Records()
merged.merge(decoded.records)
merged.merge(decoded.records)
precondition(merged.notes.count == 1 && merged.favorites.count == 1 && merged.tags[item.id] == ["学习"])
var corrupt = merged
corrupt.notes[0].color = 42
precondition((try? Archive(corrupt).validated()) == nil)
var searchIndex = SearchIndex(modified:now)
searchIndex.insert("现代化产业体系 ABC 📖学习")
precondition(searchIndex.possible("产业体系") && searchIndex.possible("abc") && searchIndex.possible("📖学习"))
precondition(!searchIndex.possible("数据库检索"))
let pieces = "“中文📖。”第二句！最后一句"
let ranges = TextMap.sentences(pieces)
precondition(ranges.count == 3)
precondition(ranges.map { (pieces as NSString).substring(with:$0) }.joined() == pieces)
precondition(TextMap.hits("📖读书读书","读书").map(\.location) == [2,4])
let bundledIssues = await coldCache.searchable([])
let expected = try Publication.allCases.map { source -> Int in
    let rows:[Issue] = try json(starter.appending(path:source.id+".json").path)
    return source == .studytimes ? 1 : rows.filter { $0.articles.contains(where:{ $0.h != .missing }) }.count
}.reduce(0,+)
precondition(bundledIssues.count == expected)
let unique = await coldCache.searchable(bundledIssues)
precondition(unique.count == expected)
var next = merged
next.tags[item.id] = ["学习","工作"]
next.renameTag("学习",to:"工作")
precondition(next.tags[item.id] == ["工作"])
next.pinned = [item.id]
next.offsets = [item.id:155.5]
isolated.set(1.75,forKey:"speed")
let newArchive = try Archive(next,defaults:isolated)
_ = try newArchive.validated()
isolated.removePersistentDomain(forName:suite)
var destination = Records()
destination.merge(next)
precondition(destination.offsets?[item.id] == 155.5 && destination.pinned?.contains(item.id) == true)
print("Archive, text index, records, sentence ranges, tags and offline tests passed")
