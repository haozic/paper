import SwiftUI

struct MagazineList:View {
    let issues:[Issue]
    @Binding var selected:String
    @Binding var detail:Entry?
    let wide:Bool
    let focus:UUID
    let search:(Int,Int)->Void
    let target:Entry?
    @EnvironmentObject private var store:Personal
    @EnvironmentObject private var player:Player
    @EnvironmentObject private var job:Downloads
    @Environment(\.accessibilityReduceMotion) private var reduce
    @AppStorage("collapseIssues") private var automatic = false
    @State private var expanded:Int?
    @State private var opened = ""
    @State private var restored = false
    @State private var scrolled = false
    @State private var indexVisible = false
    @State private var indexTimer:Task<Void,Never>?
    @State private var resume:Entry?
    @State private var showingNotes = false
    @State private var reading = false
    @State private var readingIssue:Issue?
    @State private var annual:Int?
    @State private var confirmYear:Int?
    @State private var seek:String?
    @State private var menuIssue:Issue?
    @State private var pendingJump:Task<Void,Never>?
    private var years:[Int] { Set(issues.map(\.year)).sorted(by:>) }
    private var source:Publication { issues[0].source }
    private var current:Issue? { issues.first { $0.id == opened } }
    private var animation:Animation? { reduce ? nil : .snappy(duration:0.24) }
    private func jump(_ target:String,_ proxy:ScrollViewProxy,animated:Bool = true) {
        pendingJump?.cancel()
        pendingJump = Task {
            do { try await Task.sleep(for:.milliseconds(45)) } catch { return }
            withAnimation(animated ? animation:nil) { proxy.scrollTo(target,anchor:.top) }
        }
    }
    private func select(_ issue:Issue,_ proxy:ScrollViewProxy) {
        scrolled = false
        selected = issue.id
        withAnimation(animation) { expanded = issue.year; opened = issue.id }
        jump(issue.id,proxy)
    }
    private func collapse(_ proxy:ScrollViewProxy) {
        scrolled = false
        let id = opened
        withAnimation(animation) { opened = "" }
        jump(id,proxy)
    }
    private func restore(_ proxy:ScrollViewProxy,latest:Bool = false) {
        guard let day = issues.first(where:{ $0.id == selected }) else { return }
        opened = day.id
        expanded = day.year
        if !latest,let target,target.issue.id == day.id {
            jump(target.id,proxy,animated:false)
        } else if latest || day.id != issues.first?.id { jump(day.id,proxy,animated:false) }
    }
    var body:some View {
        ScrollViewReader { proxy in
            HStack(spacing:0) {
                if wide { rail(proxy); Divider() }
                catalog(proxy)
            }
            .onAppear { if !restored && !issues.isEmpty { restored = true; restore(proxy) }
                if !issues.isEmpty {
                    resume = store.records.days.values.flatMap { $0.values }.filter { $0.entry.source == source }.max { $0.last < $1.last }?.entry
                } }
            .onChange(of:focus) { _,_ in restore(proxy,latest:true) }
            .onChange(of:wide) { _,_ in restore(proxy) }
            .onChange(of:issues.first?.id) { _,_ in restore(proxy) }
            .sensoryFeedback(.selection,trigger:opened)
            .onDisappear { pendingJump?.cancel(); indexTimer?.cancel(); indexVisible = false }
        }
        .confirmationDialog("将全年可读文章标为已读？",isPresented:Binding(get:{ confirmYear != nil },set:{ if !$0 { confirmYear = nil } }),titleVisibility:.visible,presenting:confirmYear) { year in
            Button("标记 "+String(year)+" 年已读") { mark(issues.filter { $0.year == year }) }
            Button("取消",role:.cancel) {}
        }
        .navigationDestination(isPresented:$reading) {
            if let readingIssue { StartReading(issue:readingIssue) }
        }
        .navigationDestination(isPresented:$showingNotes) {
            if let menuIssue {
                let notes = store.records.notes.filter { $0.entry.issue.id == menuIssue.id }
                List(notes) { ArticleLink(entry:$0.entry,mark:$0) }.navigationTitle("本期笔记")
                    .overlay { if notes.isEmpty { ContentUnavailableView("本期暂无笔记",systemImage:"pencil.line") } }
            }
        }
        .navigationDestination(isPresented:Binding(get:{ annual != nil },set:{ if !$0 { annual = nil } })) {
            if let annual {
                List(issues.filter { $0.year == annual }) { issue in
                    Section(issue.label) {
                        ForEach(issue.articles) { row in
                            ArticleLink(entry:Entry(source:issue.source,article:row)).disabled(row.h == .missing)
                        }
                    }
                }.navigationTitle(String(annual)+" 年")
            }
        }
    }

    private func catalog(_ proxy:ScrollViewProxy) -> some View {
        List {
            if !wide {
                Section {
                    Text("共 \(issues.count) 期 · \(issues.reduce(0) { $0+$1.count }) 篇")
                        .font(.subheadline).foregroundStyle(Color.detailText).listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets(top:0,leading:0,bottom:0,trailing:0))
                }
                ForEach(years,id:\.self) { year in
                    yearRow(year,proxy).id("y\(year)")
                    if expanded == year {
                        ForEach(issues.filter { $0.year == year }) { issue in
                            if opened == issue.id {
                                contents(issue,proxy)
                            } else { issueRow(issue,proxy).id(issue.id) }
                        }
                    }
                }
            } else if let current { contents(current,proxy) }
        }
        .listStyle(.plain)
        .simultaneousGesture(DragGesture(minimumDistance:18).onChanged { gesture in
            if gesture.translation.height < -26 && !scrolled { scrolled = true } else if gesture.translation.height > 10 { scrolled = false }
            if !wide && abs(gesture.velocity.height) > 850 {
                indexVisible = true
                indexTimer?.cancel()
                indexTimer = Task {
                    do { try await Task.sleep(for:.milliseconds(1800)) } catch { return }
                    indexVisible = false
                }
            }
        })
        .overlay(alignment:.trailing) {
            if indexVisible && !wide {
                GeometryReader { geo in
                    let step = geo.size.height/CGFloat(max(1,years.count))
                    VStack(spacing:0) {
                        ForEach(years,id:\.self) { y in
                            Text(String(y).suffix(2)).font(.caption.bold()).frame(maxWidth:.infinity,maxHeight:.infinity)
                                .foregroundStyle(expanded == y ? Color.selectedInk:Color.detailText)
                        }
                    }.frame(width:36,height:geo.size.height).floatingSurface(Capsule())
                    .gesture(DragGesture(minimumDistance:0).onChanged { value in
                        indexTimer?.cancel()
                        let idx = max(0,min(years.count-1,Int(value.location.y/max(1,step))))
                        let y = years[idx]
                        guard seek != String(y) else { return }
                        seek = String(y)
                        scrolled = false
                        expanded = y
                        opened = ""
                        jump("y\(y)",proxy,animated:false)
                    }.onEnded { _ in indexVisible = false; seek = nil })
                }.frame(width:36,height:min(320,CGFloat(years.count)*36)).sensoryFeedback(.selection,trigger:seek)
            }
        }
        .overlay { if let seek { Text(seek+" 年").font(.title2.bold()).padding().floatingSurface(Capsule()).allowsHitTesting(false) } }
        .safeAreaInset(edge:.bottom) {
            if let resume,!player.playing,!wide,let p = store.records.progress?[resume.id],p > 0,p < 100 {
                NavigationLink { OpenEntry(entry:resume,mark:nil,query:"") } label: {
                    Label("继续阅读 \(p)%",systemImage:"book").font(.subheadline.bold()).padding(.horizontal,18)
                        .frame(minHeight:44).floatingSurface(Capsule())
                }.padding(.bottom,5).accessibilityHint(resume.article.t)
            }
        }

    }

    private func rail(_ proxy:ScrollViewProxy) -> some View {
        List {
            ForEach(years,id:\.self) { year in
                yearRow(year,proxy)
                if year == expanded {
                    ForEach(issues.filter { $0.year == year }) { issue in
                        Button("第 \(issue.number) 期") { select(issue,proxy) }
                            .foregroundStyle(issue.id == opened ? Color.selectedInk:Color.pageText)
                            .listRowBackground(issue.id == opened ? Color.selectionFill:Color.clear)
                    }
                }
            }
        }.listStyle(.plain).frame(width:144)
    }
    private func yearRow(_ year:Int,_ proxy:ScrollViewProxy) -> some View {
        let list = issues.filter { $0.year == year }
        return Button {
            let show = expanded != year
            scrolled = false
            withAnimation(animation) {
                expanded = show ? year:nil
                if !wide { opened = "" }
            }
            if !wide && show { jump("y\(year)",proxy) }
        } label: {
            HStack {
                Text(String(year)+" 年").font(wide ? .headline:.title2.bold())
                Spacer()
                if !wide { Text("\(list.count) 期").font(.subheadline).foregroundStyle(Color.detailText) }
                Image(systemName:"chevron.right").font(.caption.bold()).rotationEffect(.degrees(expanded == year ? 90:0))
            }.frame(minHeight:44).contentShape(Rectangle())
        }.buttonStyle(.plain).listRowBackground(Color.pageBase)
        .contextMenu {
            Button("查看全年文章",systemImage:"list.bullet") { annual = year }
            Button("搜索本年",systemImage:"magnifyingglass") { search(year,0) }
            Button("下载全年新增正文",systemImage:"arrow.down.circle") { job.begin(store,sources:[source],year:year) }
                .disabled(job.running || list.allSatisfy { $0.included || $0.articles.allSatisfy { $0.h == .missing } })
            Button("标记全年已读",systemImage:"checkmark.circle") { confirmYear = year }
        }
    }
    private func mark(_ list:[Issue]) {
        store.change { data in
            var progress = data.progress ?? [:]
            for issue in list {
                for row in issue.articles where row.h != .missing {
                    progress[Entry(source:issue.source,article:row).id] = 100
                }
            }
            data.progress = progress
        }
    }
    private func issueRow(_ issue:Issue,_ proxy:ScrollViewProxy) -> some View {
        let rows = issue.articles.filter { $0.h != .missing }
        let count = rows.filter { store.records.progress?[Entry(source:issue.source,article:$0).id] == 100 }.count
        return Button { select(issue,proxy) } label: {
            HStack(spacing:10) {
                Text("第 \(issue.number) 期").font(.headline)
                Spacer()
                if count > 0 && count == rows.count { Image(systemName:"checkmark").foregroundStyle(Color.selectedInk) }
                if rows.isEmpty { Text("仅目录").font(.caption) }
                Text("\(issue.count) 篇").font(.subheadline).foregroundStyle(Color.detailText)
                Image(systemName:"chevron.right").font(.caption.weight(.medium)).foregroundStyle(.tertiary)
            }.frame(minHeight:44).contentShape(Rectangle())
            .overlay(alignment:.bottomLeading) {
                if count > 0 && count < rows.count {
                    Capsule().fill(Color.readerAccent).frame(width:80*CGFloat(count)/CGFloat(rows.count),height:2)
                }
            }
        }.buttonStyle(.plain).contextMenu { actions(issue) }
    }
    @ViewBuilder private func actions(_ issue:Issue) -> some View {
        Button("搜索本期",systemImage:"magnifyingglass") { search(issue.year,issue.number) }
        Button("继续阅读",systemImage:"book") { readingIssue = issue; reading = true }
        Button("从头朗读",systemImage:"headphones") {
            Task {
                if let edition = try? await ReadingCache.shared.edition(issue,version:Library.stamp),!edition.readable.isEmpty {
                    player.start(issue,edition,index:0,from:-1)
                } else { store.problem = "本期暂无可朗读的正文" }
            }
        }
        Button("本期笔记",systemImage:"pencil.line") { menuIssue = issue; showingNotes = true }
        Button("标记本期已读",systemImage:"checkmark.circle") { mark([issue]) }
    }
    private func contents(_ issue:Issue,_ proxy:ScrollViewProxy) -> some View {
        Section {
            ForEach(Array(issue.articles.enumerated()),id:\.offset) { i,item in
                if !item.section.isEmpty && (i == 0 || issue.articles[i-1].section != item.section) {
                    Text(item.section).font(.subheadline.bold()).foregroundStyle(Color.selectedInk).listRowSeparator(.hidden)
                }
                let entry = Entry(source:issue.source,article:item)
                StoryRow(entry:entry,detail:$detail,wide:wide).id(entry.id)
            }
            if let idx = issues.firstIndex(where:{ $0.id == issue.id }),issues.indices.contains(idx+1) {
                let next = issues[idx+1]
                if automatic || wide {
                    Button("继续浏览 · "+next.label) { select(next,proxy) }
                        .onGeometryChange(for:Bool.self) { g in
                            let frame = g.frame(in:.scrollView)
                            return frame.minY > 0 && frame.maxY < (g.bounds(of:.scrollView)?.height ?? 0)
                        } action: { visible in
                            if visible && automatic && scrolled && opened == issue.id { select(next,proxy) }
                        }
                }
            }
        } header: {
            HStack {
                Button { if !wide { collapse(proxy) } } label: {
                    HStack {
                        Text(issue.label).font(.headline)
                        if !wide { Image(systemName:"chevron.down").font(.caption.bold()) }
                        Spacer()
                        Text("\(issue.count) 篇").font(.caption)
                    }.frame(minHeight:44).contentShape(Rectangle())
                }.buttonStyle(.plain)
                Menu { actions(issue) } label: { Image(systemName:"ellipsis").frame(width:44,height:44) }
            }.textCase(nil).foregroundStyle(Color.selectedInk)
        }.id(issue.id)
    }
}
