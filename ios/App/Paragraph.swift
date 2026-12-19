import Foundation

struct Paragraph {
    var text = ""
    var image: URL?
    var centered = false
    var heading = false
    var caption = false
    var primaryHeading: Bool {
        guard heading && !caption else { return false }
        let plain = text.replacingOccurrences(of:"**",with:"")
        return plain.range(of:#"^(?:[（(]|[0-9]+[.、])"#, options:.regularExpression) == nil
    }

    static func parse(_ body: String, article: Article) -> [Paragraph] {
        var result: [Paragraph] = []
        let source = body.replacingOccurrences(of: #"<br\s*/?>"#, with: "\n", options: [.regularExpression, .caseInsensitive])
            .replacingOccurrences(of: #"<img[^>]*\bsrc=["']([^"']+)["'][^>]*>"#, with: "![]($1)", options: [.regularExpression, .caseInsensitive])
            .replacingOccurrences(of: #"(!\[[^\]]*\]\(https?://[^)\s]+\))"#, with: "\n$1\n", options: .regularExpression)
        for raw in source.split(whereSeparator: \.isNewline) {
            let line = String(raw)
            let centered = line.range(of: #"<center|(?:text-align\s*:|align\s*=)\s*["']?center"#, options: [.regularExpression,.caseInsensitive]) != nil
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
            let heading = text.hasPrefix("**") && text.hasSuffix("**") && text.count < 90
            let caption = result.last?.image != nil && plain.count <= 400 &&
                plain.range(of: #"图为|图中|^图[：:注片]|(?:供图|提供|制图|摄)[。）)]?$"#, options: .regularExpression) != nil
            result.append(Paragraph(text: text, centered: centered, heading: heading, caption: caption))
        }
        return result
    }
}
