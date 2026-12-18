import SwiftUI

@main
struct ZhigengApp: App {
    var body: some Scene {
        WindowGroup {
            Home()
                .tint(.red)
        }
    }
}

struct Retry: View {
    let message: String
    let action: () -> Void
    var body: some View {
        VStack(spacing: 12) {
            Text(message).foregroundStyle(.secondary)
            Button("重新加载", action: action)
        }.frame(maxWidth: .infinity).padding()
    }
}

struct Shelf: View {
    @Environment(\.scenePhase) private var phase
    @State private var versions: [String: Revision] = [:]
    @State private var latestPaper = ""
    @State private var stamp = ""

    var body: some View {
        ScrollView {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 128, maximum: 205), spacing: 26)], spacing: 32) {
                ForEach(Publication.allCases) { source in
                    NavigationLink {
                        Catalog(source: source, version: versions[source.id]?.version ?? stamp)
                    } label: {
                        Book(source: source, revision: versions[source.id], paperDate: latestPaper, stamp: stamp)
                    }.buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 24).padding(.vertical, 22)
            .frame(maxWidth: 850).frame(maxWidth: .infinity)
        }
        .background(Color(uiColor: .systemGroupedBackground))
        .navigationTitle("知更助手")
        .toolbar { NavigationLink { HistoryPage() } label: { Label("阅读记录",systemImage:"clock") } }
        .task(id: phase) {
            if phase == .active { await update() }
        }
        .refreshable { await update() }
    }

    private func update() async {
        let key = String(Int(Date().timeIntervalSince1970) / 300)
        stamp = key
        async let info: [String: Revision] = Library.fetch("data/reader/versions.json", version: key)
        async let paper: [Issue] = Library.issues(.studytimes, version: key)
        versions = (try? await info) ?? [:]
        latestPaper = (try? await paper)?.first?.date ?? ""
    }
}

struct Book: View {
    let source: Publication
    let revision: Revision?
    let paperDate: String
    let stamp: String
    private var subtitle: String {
        if source == .studytimes { return paperDate.isEmpty ? "按日期阅读" : paperDate }
        guard let pair = revision?.latest, pair.count == 2 else { return "浏览各期" }
        return "\(pair[0])年第\(pair[1])期"
    }
    var body: some View {
        VStack(spacing: 0) {
            Color.clear.aspectRatio(0.71, contentMode: .fit)
                .overlay {
                    AsyncImage(url: stamp.isEmpty ? nil : Library.url(source.cover, version: revision?.cover ?? stamp)) { image in
                        image.resizable().scaledToFit()
                    } placeholder: {
                        ZStack {
                            Color(uiColor: .secondarySystemGroupedBackground)
                            Text(source.name).font(.title3.bold()).foregroundStyle(.secondary)
                        }
                    }
                    .shadow(color: .black.opacity(0.18), radius: 7, x: 2, y: 6)
                }
            Text(source.name).font(.headline).padding(.top, 16)
            Text(subtitle).font(.caption).foregroundStyle(.secondary).padding(.top, 4)
        }.contentShape(Rectangle())
    }
}

struct Catalog: View {
    let source: Publication
    let version: String
    @State private var issues: [Issue] = []
    @State private var failed = false
    @State private var year = 0
    @State private var selected = ""
    @State private var revision = ""
    @State private var retry = 0
    private var years: [Int] { Array(Set(issues.map(\.year))).sorted(by: >) }
    private var visible: [Issue] { issues.filter { $0.year == year } }

    var body: some View {
        List {
            ForEach(visible) { issue in
                Section {
                    DisclosureGroup(isExpanded: Binding(
                        get: { selected == issue.id },
                        set: { selected = $0 ? issue.id : "" }
                    )) {
                        if selected == issue.id {
                            Contents(issue: issue, version: revision).id(issue.id + revision)
                        }
                    } label: {
                        HStack {
                            Text(issue.label).font(.headline)
                            Spacer()
                            Text("\(issue.count) 篇").font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
            }
        }
        .listSectionSpacing(10)
        .overlay {
            if failed {
                Retry(message: "暂时无法读取目录") { retry += 1 }
            } else if issues.isEmpty { ProgressView() }
        }
        .navigationTitle(source.name)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if year > 0 {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        ForEach(years, id: \.self) { value in
                            Button(String(value) + " 年") {
                                year = value
                                selected = visible.first?.id ?? ""
                            }
                        }
                    } label: { Label(String(year), systemImage: "calendar").labelStyle(.titleAndIcon) }
                }
            }
        }
        .task(id: retry) { await load(version.isEmpty ? String(Int(Date().timeIntervalSince1970)) : version) }
        .refreshable { await load(String(Int(Date().timeIntervalSince1970))) }
    }

    private func load(_ key: String) async {
        failed = false
        do {
            let list = try await Library.issues(source, version: key)
            guard let newest = list.first else { throw LibraryError.unavailable }
            try Task.checkCancellation()
            revision = key
            issues = list
            year = newest.year
            selected = newest.id
        } catch {
            if !Task.isCancelled { failed = true }
        }
    }
}

struct Contents: View {
    @EnvironmentObject private var store: Personal
    let issue: Issue
    let version: String
    @State private var edition: Edition?
    @State private var failed = false
    @State private var retry = 0

    var body: some View {
        Group {
            if let edition {
                let articles = edition.articles
                let readable = edition.readable
                if !readable.isEmpty {
                    if store.downloads.contains(where: { $0.id == issue.id }) {
                        Label("正文已下载",systemImage:"checkmark.circle").foregroundStyle(.secondary)
                    } else {
                        Button("下载本期正文（不含图片）",systemImage:"arrow.down.circle") {
                            store.save(Download(issue:issue,edition:edition))
                        }
                    }
                }
                ForEach(articles.indices, id: \.self) { index in
                    let item = articles[index]
                    if !item.section.isEmpty && (index == 0 || item.section != articles[index-1].section) {
                        Text(item.section).font(.subheadline.bold()).foregroundStyle(.secondary)
                    }
                    if let position = readable.firstIndex(where: { $0.id == item.id }) {
                        NavigationLink {
                            Reader(issue: issue, edition: edition, articles: readable, index: position)
                        } label: {
                            VStack(alignment: .leading, spacing: 5) {
                                Text(item.t).fixedSize(horizontal: false, vertical: true)
                                if !item.author.isEmpty {
                                    Text(item.author).font(.caption).foregroundStyle(.secondary)
                                }
                            }.padding(.vertical, 4)
                        }
                    } else {
                        VStack(alignment: .leading, spacing: 5) {
                            Text(item.t)
                            Text("暂无正文").font(.caption)
                        }.foregroundStyle(.secondary)
                    }
                }
            } else if failed {
                Retry(message: "本期内容暂不可用") { retry += 1 }
            } else {
                ProgressView().frame(maxWidth: .infinity)
            }
        }
        .task(id: retry) {
            guard edition == nil else { return }
            failed = false
            do {
                if version == "offline" {
                    edition = try LocalFiles.read(issue).edition
                    return
                }
                let result = try await Library.edition(issue, version: version)
                guard !result.articles.isEmpty else { throw LibraryError.unavailable }
                edition = result
            } catch { if !Task.isCancelled { failed = true } }
        }
    }
}
