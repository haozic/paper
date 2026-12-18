import Foundation

func json<T: Decodable>(_ path: String) throws -> T {
    try JSONDecoder().decode(T.self, from: Data(contentsOf: URL(fileURLWithPath: path)))
}

for source in Publication.allCases {
    let issues: [Issue]
    if source == .studytimes {
        issues = Library.paperIssues(try json("data/studytimes/catalog.json"))
    } else {
        issues = Library.magazineIssues(source, try json("\(source.root)/meta.json"))
    }
    precondition(!issues.isEmpty)
    for issue in [issues.first!, issues.last!] {
        let edition: Edition
        if source == .studytimes {
            let days: [String: Edition] = try json(issue.path)
            edition = days[issue.date]!
        } else {
            edition = Edition(articles: issue.articles, bodies: try json(issue.path))
        }
        let articles = edition.readable
        precondition(!articles.isEmpty)
        for article in articles {
            let blocks = Paragraph.parse(edition.bodies[article.u]!, article: article)
            precondition(!blocks.isEmpty, article.t)
        }
        print(source.name, issue.label, articles.count)
    }
}
