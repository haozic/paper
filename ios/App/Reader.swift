import SwiftUI

struct Reader: View {
    let issue: Issue
    let edition: Edition
    let articles: [Article]
    @State var index: Int
    @ScaledMetric private var size: CGFloat = 19
    private var article: Article { articles[index] }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 15) {
                Text(article.t).font(.title2.bold()).multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity).padding(.top, 18)
                Text([article.author, issue.label].filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(.subheadline).foregroundStyle(.secondary)
                    .multilineTextAlignment(.center).frame(maxWidth: .infinity).padding(.bottom, 12)
                let blocks = Paragraph.parse(edition.bodies[article.u] ?? "", article: article)
                ForEach(blocks.indices, id: \.self) { i in
                    ParagraphView(block: blocks[i], size: size)
                }
            }
            .textSelection(.enabled)
            .frame(maxWidth: 680).padding(.horizontal, 22).padding(.bottom, 35)
            .frame(maxWidth: .infinity)
        }
        .id(article.u)
        .navigationTitle(issue.source.name)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .bottomBar) {
                Button { index -= 1 } label: { Label("上一篇", systemImage: "chevron.left") }
                    .disabled(index == 0)
            }
            ToolbarItem(placement: .bottomBar) {
                Menu {
                    ForEach(articles.indices, id: \.self) { i in
                        Button { index = i } label: {
                            if i == index { Label(articles[i].t, systemImage: "checkmark") }
                            else { Text(articles[i].t) }
                        }
                    }
                } label: { Text("目录 \(index+1)/\(articles.count)").font(.subheadline) }
            }
            ToolbarItem(placement: .bottomBar) {
                Button { index += 1 } label: { Label("下一篇", systemImage: "chevron.right") }
                    .disabled(index + 1 == articles.count)
            }
        }
    }
}

struct ParagraphView: View {
    let block: Paragraph
    let size: CGFloat
    var body: some View {
        if let url = block.image {
            AsyncImage(url: url) { phase in
                switch phase {
                case .success(let image): image.resizable().scaledToFit()
                case .failure: Label("图片暂不可用", systemImage: "photo").foregroundStyle(.secondary)
                default: ProgressView()
                }
            }.frame(maxWidth: .infinity)
        } else {
            let inset = block.centered || block.caption || block.heading ? "" : "　　"
            let content = (try? AttributedString(markdown: inset + block.text,
                options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(block.text)
            Text(content)
                .font(.system(size: block.caption ? size * 0.82 : size, weight: block.heading ? .semibold : .regular))
                .foregroundStyle(block.caption ? Color.secondary : Color.primary)
                .lineSpacing(size * 0.42)
                .multilineTextAlignment(block.centered ? .center : .leading)
                .frame(maxWidth: .infinity, alignment: block.centered ? .center : .leading)
        }
    }
}
