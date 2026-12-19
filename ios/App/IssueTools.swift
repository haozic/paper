import SwiftUI

struct ArticleState:View {
    @EnvironmentObject private var store:Personal
    let key:String
    var body:some View {
        let data = store.records
        VStack(alignment:.trailing,spacing:4) {
            HStack(spacing:5) {
                if data.favorites.contains(where:{ $0.id == key }) { Image(systemName:"bookmark.fill").accessibilityLabel("收藏") }
                if data.notes.contains(where:{ $0.entry.id == key }) { Image(systemName:"pencil.line").accessibilityLabel("笔记") }
            }
            if let percent = data.progress?[key],percent > 0 {
                Text(percent == 100 ? "已读" : "\(percent)%")
            }
        }.fixedSize().font(.caption).foregroundStyle(Color.selectedInk)
    }
}

struct IssueGrid:View {
    let issues:[Issue]
    @Binding var selected:String
    @State var year:Int
    @EnvironmentObject private var store:Personal
    @Environment(\.dismiss) private var dismiss
    var body:some View {
        VStack {
            ScrollViewReader { proxy in
                ScrollView(.horizontal) {
                    HStack {
                        ForEach(Set(issues.map(\.year)).sorted(by:>),id:\.self) { value in
                            Button(String(value)) { year = value }.buttonStyle(.bordered)
                                .tint(year == value ? Color.readerAccent : Color.secondary).id(value)
                        }
                    }.padding(.horizontal)
                }.scrollIndicators(.hidden).onAppear { proxy.scrollTo(year,anchor:.center) }
            }
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVGrid(columns:Array(repeating:GridItem(.flexible()),count:4),spacing:12) {
                        ForEach(issues.filter { $0.year == year }) { item in
                            Button { selected = item.id; dismiss() } label: {
                                VStack(spacing:5) {
                                    Text("第\(item.number)期").font(.subheadline.bold())
                                    HStack(spacing:3) {
                                        if store.downloads.contains(where:{ $0.id == item.id }) { Image(systemName:"arrow.down.circle.fill") }
                                        if issues.first?.id == item.id { Text("最新") }
                                        else { Text("\(item.count)篇") }
                                    }.font(.caption2)
                                }.lineLimit(1).minimumScaleFactor(0.7).frame(maxWidth:.infinity,minHeight:68)
                                .foregroundStyle(selected == item.id ? Color.white:Color.pageText)
                                .background(selected == item.id ? Color.readerAccent:Color.pageBase,in:RoundedRectangle(cornerRadius:16))
                            }.id(item.id)
                        }
                    }.padding()
                }.id(year).onAppear { proxy.scrollTo(selected,anchor:.center) }
            }
        }
    }
}

struct IssueBar:View {
    let issue:Issue
    let choose:(()->Void)?
    @EnvironmentObject private var store:Personal
    @EnvironmentObject private var player:Player
    @State private var busy = false
    @State private var notes = false
    @State private var reading = false
    private var saved:Bool { store.downloads.contains { $0.id == issue.id } }
    private var rows:[Entry] { issue.articles.filter { $0.h != .missing }.map { Entry(source:issue.source,article:$0) } }
    private func load(listen:Bool) {
        busy = true
        Task {
            defer { busy = false }
            do {
                let edition = try await ReadingCache.shared.edition(issue,version:Library.stamp)
                guard !edition.readable.isEmpty else { throw LibraryError.unavailable }
                if listen { player.start(issue,edition,index:0,from:-1); player.presented = true }
                else { store.save(Download(issue:issue,edition:edition)) }
            } catch { store.problem = "本期正文暂不可用，请重试。" }
        }
    }
    var body:some View {
        let done = rows.filter { store.records.progress?[$0.id] == 100 }.count
        HStack(spacing:2) {
            VStack(alignment:.leading,spacing:6) {
                if let choose {
                    Button(action:choose) {
                        HStack { Text(issue.label).font(.headline); Image(systemName:"chevron.down").font(.caption) }
                    }.foregroundStyle(Color.pageText)
                }
                Text("\(issue.count) 篇 · 已读 \(done) 篇").font(.caption).foregroundStyle(Color.detailText)
                ProgressView(value:Double(done),total:Double(max(1,rows.count))).frame(maxWidth:148)
            }
            Spacer()
            if busy { ProgressView().frame(width:44) }
            else {
                Button { load(listen:false) } label: {
                    Image(systemName:saved ? "checkmark.circle.fill":"arrow.down.circle").frame(width:44,height:44)
                }.disabled(saved).accessibilityLabel(saved ? "已下载":"下载本期")
            }
            Menu {
                Button("继续阅读",systemImage:"book") { reading = true }
                Button("从头朗读",systemImage:"headphones") { load(listen:true) }
                Button("本期笔记",systemImage:"pencil.line") { notes = true }
                Button("全部标为已读",systemImage:"checkmark.circle") {
                    let entries = rows
                    store.change { data in
                        var values = data.progress ?? [:]
                        for entry in entries { values[entry.id] = 100 }
                        data.progress = values
                    }
                }
                if saved { Button("移除下载",systemImage:"trash",role:.destructive) { store.remove(issue) } }
            } label: { Image(systemName:"ellipsis.circle").frame(width:44,height:44) }.disabled(busy)
        }.buttonStyle(.borderless)
        .background { NavigationLink(isActive:$reading) { StartReading(issue:issue) } label: { EmptyView() }.hidden() }
        .sheet(isPresented:$notes) {
            NavigationStack {
                let items = store.records.notes.filter { $0.entry.issue.id == issue.id }
                List(items) { ArticleLink(entry:$0.entry,mark:$0) }
                    .overlay { if items.isEmpty { ContentUnavailableView("本期暂无笔记",systemImage:"pencil.line") } }
                    .navigationTitle("本期笔记").navigationBarTitleDisplayMode(.inline)
                    .toolbar { ClosePanel { notes = false } }
            }
        }
    }
}
