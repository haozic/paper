import SwiftUI

struct SavedContents:View {
    let issue:Issue
    @State private var rows:[Article]?
    var body:some View {
        Group {
            if let rows {
                ForEach(rows) { ArticleLink(entry:Entry(source:issue.source,article:$0)) }
                if rows.isEmpty { Text("未找到可读正文") }
            } else { ProgressView() }
        }.task { rows = await ReadingCache.shared.local(issue)?.readable ?? [] }
    }
}

struct StoryPreview:View {
    let entry:Entry
    @State private var text = ""
    var body:some View {
        VStack(alignment:.leading,spacing:12) {
            Text(entry.subtitle).font(.caption).foregroundStyle(Color.detailText)
            Text(entry.article.t).font(.headline).lineLimit(4)
            if !entry.article.author.isEmpty { Text(entry.article.author).font(.caption) }
            if !text.isEmpty { Text(text).lineSpacing(5).lineLimit(10).foregroundStyle(Color.pageText) }
        }.padding(22).frame(width:316,alignment:.leading).background(Color.pageBase)
        .task {
            guard let book = await ReadingCache.shared.local(entry.issue),
                  let body = book.bodies[entry.article.u] else { return }
            text = Paragraph.parse(body,article:entry.article).filter { $0.image == nil && !$0.caption }
                .prefix(3).map { $0.text.replacingOccurrences(of:"**",with:"") }.joined(separator:"\n")
        }
    }
}

struct StoryRow:View {
    let entry:Entry
    @Binding var detail:Entry?
    let wide:Bool
    var reference = false
    @EnvironmentObject private var store:Personal
    @EnvironmentObject private var player:Player
    @State private var open = false
    @State private var feedback = false
    private var item:Article { entry.article }
    private var percent:Int { store.records.progress?[entry.id] ?? 0 }
    private var saved:Bool { store.records.favorites.contains { $0.id == entry.id } }
    private var missing:Bool { item.h == .missing }
    private func bookmark() {
        let wasSaved = saved
        if store.change({ data in
            if wasSaved {
                data.favorites.removeAll { $0.id == entry.id }
                data.tags[entry.id] = nil
                data.pinned?.remove(entry.id)
            } else { data.favorites.insert(entry,at:0) }
        }) { feedback.toggle() }
    }
    private func mark() {
        let newValue = percent == 100 ? 0 : 100
        store.change { data in
            if data.progress == nil { data.progress = [:] }
            data.progress?[entry.id] = newValue
            if newValue == 0 { data.positions[entry.id] = nil; data.offsets?[entry.id] = nil }
        }
    }
    private func listen(add:Bool) {
        Task {
            do {
                let book = try await Library.resolve(entry)
                guard let i = book.edition.readable.firstIndex(where:{ $0.u == item.u }) else { throw LibraryError.unavailable }
                if add && player.playing { player.enqueue(entry,book:book) }
                else { player.start(book.issue,book.edition,index:i,from:-1) }
            } catch { store.problem = "无法打开这篇文章" }
        }
    }
    private var saveButton:some View {
        Button(saved ? "取消收藏":"收藏",systemImage:saved ? "bookmark.slash":"bookmark",action:bookmark)
    }
    private var enqueueButton:some View {
        Button(player.playing ? "加入待播":"开始朗读",systemImage:"text.badge.plus") { listen(add:true) }
    }
    var body:some View {
        Button {
            if wide { detail = entry } else { open = true }
        } label: {
            VStack(alignment:.leading,spacing:5) {
                if let intro = item.intro,!intro.isEmpty { Text(intro).font(.subheadline).foregroundStyle(Color.detailText) }
                if reference { Text("接" + item.section.components(separatedBy:"：")[0]).font(.caption).foregroundStyle(Color.selectedInk) }
                Text(item.t).font(reference ? .subheadline:.body).lineSpacing(4)
                    .foregroundStyle(missing || percent == 100 || reference ? Color.detailText:Color.pageText)
                if let subtitle = item.subtitle,!subtitle.isEmpty {
                    Text(subtitle).font(.subheadline).foregroundStyle(Color.detailText)
                }
                metadata
            }.multilineTextAlignment(.leading).fixedSize(horizontal:false,vertical:true)
                .frame(maxWidth:.infinity,minHeight:44,alignment:.leading).padding(.vertical,5).contentShape(Rectangle())
        }.buttonStyle(.plain).disabled(missing)
        .sensoryFeedback(.selection,trigger:feedback)
        .background { NavigationLink(isActive:$open) { OpenEntry(entry:entry,mark:nil,query:"") } label:{ EmptyView() }.hidden() }
        .listRowBackground(wide && detail?.id == entry.id ? Color.selectionFill : Color(uiColor:.secondarySystemGroupedBackground))
        .swipeActions(edge:.trailing,allowsFullSwipe:false) {
            if !missing { saveButton.tint(Color.readerAccent); enqueueButton.tint(.indigo) }
        }
        .swipeActions(edge:.leading) {
            if !missing { Button(percent == 100 ? "未读":"已读",systemImage:"checkmark.circle",action:mark).tint(.teal) }
        }
        .contextMenu {
            if !missing {
                saveButton
                Button("从头朗读",systemImage:"headphones") { listen(add:false) }
                if player.playing { enqueueButton }
                if let url = URL(string:item.u) { ShareLink(item:url,subject:Text(item.t)) }
            }
            Button("复制标题",systemImage:"doc.on.doc") { UIPasteboard.general.string = item.t }
        } preview: { StoryPreview(entry:entry) }
    }
    @ViewBuilder private var metadata:some View {
        let note = store.records.notes.contains { $0.entry.id == entry.id }
        let extra = reference ? "" : (item.also ?? []).map { $0.components(separatedBy:"：")[0] }.joined(separator:"、")
        if !item.author.isEmpty || !extra.isEmpty || percent > 0 || saved || note || missing {
            HStack(spacing:7) {
                if !item.author.isEmpty { Text(item.author) }
                if !extra.isEmpty { Text("另见 "+extra) }
                Spacer(minLength:0)
                if missing { Text("暂无正文") }
                else if percent == 100 { Image(systemName:"checkmark").accessibilityLabel("已读") }
                else if percent > 0 { Text("\(percent)%").monospacedDigit() }
                if saved { Image(systemName:"bookmark.fill").foregroundStyle(Color.selectedInk) }
                if note { Image(systemName:"pencil.line").accessibilityLabel("笔记") }
            }.font(.subheadline).foregroundStyle(Color.detailText)
        }
    }
}
