import Foundation

struct Paragraph {
    var text = ""
    var image: URL?
    enum Alignment { case automatic, center, right, left, justified }
    var alignment: Alignment = .automatic
    var heading = false
    var caption = false
    var credit = false
    var secondary = false
    // Notes use the UTF-16 coordinate space of the original 4.0 paragraph.
    var prefixLength = 0
    var primaryHeading: Bool { heading && !secondary }
    var centered: Bool { alignment == .center }
    var indents: Bool { !caption && !credit && !centered && alignment != .right }
    var strongRanges: [NSRange] {
        let pieces = text.components(separatedBy:"**")
        var start = 0
        var ranges:[NSRange] = []
        for (i,piece) in pieces.enumerated() {
            let count = piece.utf16.count
            if i % 2 == 1 && i < pieces.count-1 && count > 0 {
                ranges.append(NSRange(location:start,length:count))
            }
            start += count
        }
        return ranges
    }

    static func parse(_ body: String, article: Article) -> [Paragraph] {
        var result: [Paragraph] = []
        let source = body.replacingOccurrences(of: #"<br\s*/?>"#, with: "\n", options: [.regularExpression, .caseInsensitive])
            .replacingOccurrences(of: #"<img[^>]*\bsrc=["']([^"']+)["'][^>]*>"#, with: "![]($1)", options: [.regularExpression, .caseInsensitive])
            .replacingOccurrences(of: #"(!\[[^\]]*\]\(https?://[^)\s]+\))"#, with: "\n$1\n", options: .regularExpression)
        var inherited: Alignment = .automatic
        for raw in source.split(whereSeparator: \.isNewline) {
            let line = String(raw)
            var alignment = inherited
            if line.contains("<") {
                let lower = line.lowercased()
                if lower.contains("<center") { alignment = .center }
                else if let match = lower.range(of:#"(?:text-align\s*:|align\s*=)\s*["']?(center|right|left|justify)"#,options:.regularExpression) {
                    let tag = lower[match]
                    if tag.hasSuffix("right") { alignment = .right }
                    else if tag.hasSuffix("left") { alignment = .left }
                    else if tag.hasSuffix("justify") { alignment = .justified }
                    else { alignment = .center }
                }
                inherited = lower.range(of:#"</(?:div|p|center)\s*>"#,options:.regularExpression) == nil ? alignment : .automatic
            }
            let text = line.replacingOccurrences(of: #"</?[a-zA-Z][^>]*>"#, with: "", options: .regularExpression)
                .replacingOccurrences(of: "&nbsp;", with: " ")
                .replacingOccurrences(of: "&amp;", with: "&")
                .replacingOccurrences(of: "&quot;", with: "\"")
                .replacingOccurrences(of: "&lt;", with: "<")
                .replacingOccurrences(of: "&gt;", with: ">")
                .trimmingCharacters(in: .whitespacesAndNewlines)
            let plain = text.replacingOccurrences(of: "**", with: "")
            guard !plain.isEmpty else { continue }
            if result.isEmpty && (plain == article.t || plain == article.author) { continue }
            if plain.hasPrefix("!["), let start = plain.range(of: "]("), plain.hasSuffix(")") {
                let address = String(plain[start.upperBound...].dropLast())
                    .replacingOccurrences(of: "http://", with: "https://")
                if let url = URL(string: address), url.scheme == "https" {
                    result.append(Paragraph(image: url))
                    continue
                }
            }
            var block = Paragraph(text:text, alignment:alignment)
            if let prefix = text.range(of:#"^#{1,3}\s+(?=\S)"#,options:.regularExpression) {
                block.prefixLength = text[prefix].utf16.count
                block.text = String(text[prefix.upperBound...])
                block.secondary = text.hasPrefix("###")
            }
            let label = block.text.replacingOccurrences(of:"**",with:"")
            let short = label.count < 90
            let bold = text.hasPrefix("**") && text.hasSuffix("**") && text.components(separatedBy:"**").count == 3
            let number = short && label.range(of:#"^[一二三四五六七八九十百]{1,4}$"#,options:.regularExpression) != nil
            let byline = short && !article.author.isEmpty && label.filter { !$0.isWhitespace } == article.author.filter { !$0.isWhitespace }
            block.caption = result.last?.image != nil && label.count <= 400 &&
                (alignment == .center || label.range(of:#"图为|图中|^图[：:注片]|(?:供图|提供|制图|摄影|摄)[。）)]?$"#,options:.regularExpression) != nil)
            block.credit = !block.caption && (byline || (short && label.range(of:#"^(?:[（(]?作者(?:为|系|单位|[：:])|责任编辑[：:]|[（(]?(?:19|20)\d{2}年\d{1,2}月\d{1,2}日[）)]?$)"#,options:.regularExpression) != nil))
            block.heading = !block.caption && !block.credit && (block.prefixLength > 0 || (short && bold) || number)
            if block.heading && label.range(of:#"^(?:[（(]|[0-9]+[.、])"#,options:.regularExpression) != nil { block.secondary = true }
            if alignment == .automatic {
                if number || byline || (block.caption && label.count <= 16) { block.alignment = .center }
                else if block.credit { block.alignment = .right }
            }
            result.append(block)
        }
        return result
    }
}
