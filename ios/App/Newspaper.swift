import SwiftUI

struct Newspaper:View {
    let days:[Issue]
    let day:Issue
    let version:String
    @Binding var selected:String
    @Binding var detail:Entry?
    let wide:Bool
    let target:Entry?
    @State private var groups:[Plate] = []
    @State private var active = ""
    @State private var pinned = ""
    @State private var failed = false
    @State private var retry = 0
    @State private var calendar = false
    @State private var chooser = false
    @Environment(\.accessibilityReduceMotion) private var reduce
    @Environment(\.dynamicTypeSize) private var type
    private var current:Plate? { groups.first { $0.id == active } }
    private var index:Int { days.firstIndex { $0.id == selected } ?? 0 }
    private var shortDate:String { "\(day.number/100)月\(day.number%100)日" }
    private var key:String { "plate."+day.id }
    private func select(_ id:String,_ proxy:ScrollViewProxy) {
        chooser = false
        pinned = id
        active = id
        withAnimation(reduce ? nil:.snappy(duration:0.25)) { proxy.scrollTo(id,anchor:.top) }
    }
    var body:some View {
        ScrollViewReader { proxy in
            HStack(spacing:0) {
                if wide {
                    ScrollView {
                        calendarView
                        Divider()
                        ForEach(groups) { group in
                            Button { select(group.id,proxy) } label: {
                                Text(group.id).font(.subheadline).multilineTextAlignment(.leading)
                                    .frame(maxWidth:.infinity,minHeight:44,alignment:.leading)
                                    .foregroundStyle(group.id == active ? Color.selectedInk:Color.pageText)
                            }
                        }
                    }.padding(.horizontal,10).frame(width:202)
                    Divider()
                }
                VStack(spacing:0) {
                    if !wide { navigation(proxy) }
                    feed(proxy)
                }
            }
            .task(id:retry) {
                guard groups.isEmpty else { return }
                failed = false
                do {
                    let edition = try await ReadingCache.shared.edition(day,version:version.isEmpty ? Library.stamp:version)
                    try Task.checkCancellation()
                    let list = Plate.group(edition.articles)
                    guard let first = list.first else { throw LibraryError.unavailable }
                    groups = list
                    let previous = self.target?.issue.id == day.id ? self.target?.article.section : UserDefaults.standard.string(forKey:key)
                    let target = list.first { $0.id == previous } ?? first
                    active = target.id
                    if target.id != first.id {
                        try await Task.sleep(for:.milliseconds(100))
                        select(target.id,proxy)
                    }
                } catch { if !Task.isCancelled { failed = true } }
            }
        }
        .onChange(of:active) { _,value in if !value.isEmpty { UserDefaults.standard.set(value,forKey:key) } }
        .sensoryFeedback(.selection,trigger:day.id)
    }
    private func feed(_ proxy:ScrollViewProxy) -> some View {
        List {
            ForEach(groups) { group in
                Section {
                    ForEach(group.rows) { item in
                        StoryRow(entry:Entry(source:.studytimes,article:item),detail:$detail,wide:wide,reference:item.section != group.id)
                            .onGeometryChange(for:Bool.self) { geo in
                                let rect = geo.frame(in:.named("newspaper"))
                                return rect.minY <= 64 && rect.maxY > 64
                            } action:{ visible in
                                if visible && pinned.isEmpty { active = group.id }
                            }
                    }
                } header:{
                    HStack {
                        Text(group.number).font(.system(size:26,weight:.semibold,design:.serif)).foregroundStyle(Color.selectedInk)
                        Text(group.topic).font(.headline).foregroundStyle(Color.pageText).fixedSize(horizontal:false,vertical:true)
                        Spacer()
                        Text("\(group.rows.count) 篇").font(.caption)
                    }.textCase(nil).padding(.vertical,4)
                }.id(group.id)
            }
            if let last = groups.last {
                Color.clear.frame(height:1).listRowSeparator(.hidden)
                    .onGeometryChange(for:Bool.self) { geo in
                        let rect = geo.frame(in:.named("newspaper"))
                        return rect.minY > 0 && rect.minY <= (geo.bounds(of:.scrollView)?.height ?? 0)
                    } action: { bottom in if bottom && pinned.isEmpty { active = last.id } }
            }
        }.listStyle(.plain).coordinateSpace(name:"newspaper")
        .simultaneousGesture(DragGesture(minimumDistance:5).onChanged { _ in pinned = "" })
        .overlay {
            if failed { Retry(message:"本期未保存在本机，联网后重试") { retry += 1 } }
            else if groups.isEmpty { ProgressView() }
        }
    }
    private func navigation(_ proxy:ScrollViewProxy) -> some View {
        let layout = type.isAccessibilitySize ? AnyLayout(VStackLayout(spacing:6)):AnyLayout(HStackLayout(spacing:8))
        return layout {
            HStack(spacing:0) {
                Button { if days.indices.contains(index+1) { selected = days[index+1].id } } label: {
                    Image(systemName:"chevron.left").frame(width:44,height:44)
                }.disabled(index+1 >= days.count).accessibilityLabel("上一期")
                Button { calendar = true } label: {
                    VStack(spacing:1) {
                        Text(String(day.year)+"年").font(.caption2).foregroundStyle(Color.detailText)
                        Text(shortDate).font(.subheadline.bold()).lineLimit(1).minimumScaleFactor(0.8)
                    }.frame(minWidth:78,minHeight:46)
                }.popover(isPresented:$calendar,arrowEdge:.top) {
                    calendarView.padding().frame(idealWidth:344).presentationCompactAdaptation(.popover)
                }
                Button { if index > 0 { selected = days[index-1].id } } label: {
                    Image(systemName:"chevron.right").frame(width:44,height:44)
                }.disabled(index == 0).accessibilityLabel("下一期")
            }.floatingSurface(Capsule())
            Button { chooser = true } label: {
                HStack(spacing:5) {
                    if let current {
                        Text(current.number).font(.subheadline.bold()).foregroundStyle(Color.selectedInk)
                        Text(current.topic).font(.subheadline).lineLimit(2).minimumScaleFactor(0.78)
                    } else { Text("选版") }
                    Image(systemName:"chevron.down").font(.caption)
                }.padding(.horizontal,10).frame(maxWidth:.infinity,minHeight:46)
            }.floatingSurface(Capsule()).disabled(groups.isEmpty)
                .popover(isPresented:$chooser,arrowEdge:.top) {
                    VStack {
                        HStack { Text("选择版面").font(.headline); Spacer(); ClosePanel { chooser = false } }
                        ScrollView {
                            LazyVGrid(columns:Array(repeating:GridItem(.flexible()),count:type.isAccessibilitySize ? 1:2),spacing:5) {
                                ForEach(groups) { group in
                                    Button { select(group.id,proxy) } label: {
                                        HStack(spacing:5) {
                                            Text(group.number).monospacedDigit()
                                            Text(group.topic).multilineTextAlignment(.leading).fixedSize(horizontal:false,vertical:true)
                                            Spacer(minLength:0)
                                            if active == group.id { Image(systemName:"checkmark").font(.caption) }
                                        }.frame(maxWidth:.infinity,minHeight:44)
                                            .foregroundStyle(active == group.id ? Color.selectedInk:Color.pageText)
                                    }
                                }
                            }
                        }
                    }.font(.subheadline).padding().frame(idealWidth:350,idealHeight:394).presentationCompactAdaptation(.popover)
                }
        }.buttonStyle(.plain).padding(.horizontal,14).padding(.vertical,7)
    }
    private var calendarView:some View {
        PaperCalendar(days:days,day:day,compact:wide) { issue in
            calendar = false
            selected = issue.id
        }
    }
}

struct PaperCalendar:View {
    let days:[Issue]
    let day:Issue
    let compact:Bool
    let select:(Issue)->Void
    @State private var value = ""
    private var month:String { value.isEmpty ? String(day.date.prefix(7)):value }
    private var months:[String] { Set(days.map { String($0.date.prefix(7)) }).sorted(by:>) }
    private func shift(_ delta:Int) {
        let target = (months.firstIndex(of:month) ?? 0)+delta
        if months.indices.contains(target) { value = months[target] }
    }
    var body:some View {
        let dates = days.filter { $0.date.hasPrefix(month) }
        let cal = Calendar(identifier:.gregorian)
        let start = cal.date(from:DateComponents(year:Int(month.prefix(4)),month:Int(month.suffix(2)),day:1)) ?? Date()
        let offset = (cal.component(.weekday,from:start)+5)%7
        let count = cal.range(of:.day,in:.month,for:start)?.count ?? 31
        VStack(spacing:5) {
            HStack {
                Button { shift(1) } label: { Image(systemName:"chevron.left").frame(width:36,height:44) }.disabled(month == months.last)
                Menu {
                    ForEach(Set(months.map { String($0.prefix(4)) }).sorted(by:>),id:\.self) { year in
                        Menu(year+" 年") {
                            ForEach(months.filter { $0.hasPrefix(year) },id:\.self) { m in
                                Button(String(m.suffix(2))+" 月") { value = m }
                            }
                        }
                    }
                } label: { Text(month).font(.headline).minimumScaleFactor(0.8) }
                Button { shift(-1) } label: { Image(systemName:"chevron.right").frame(width:36,height:44) }.disabled(month == months.first)
            }
            LazyVGrid(columns:Array(repeating:GridItem(.flexible(),spacing:0),count:7),spacing:3) {
                ForEach(["一","二","三","四","五","六","日"],id:\.self) { Text($0).font(.caption).foregroundStyle(Color.detailText) }
                ForEach(0..<offset,id:\.self) { _ in Color.clear.frame(height:compact ? 26:38) }
                ForEach(1...count,id:\.self) { d in
                    let issue = dates.first { $0.number % 100 == d }
                    let active = issue?.id == day.id
                    Button { if let issue { select(issue) } } label: {
                        Text(String(d)).font(compact ? .caption:.body).frame(maxWidth:.infinity,minHeight:compact ? 26:38)
                            .foregroundStyle(active ? Color.white:issue == nil ? Color.secondary.opacity(0.42):Color.pageText)
                            .background(active ? Color.readerAccent:.clear,in:Circle())
                            .overlay(alignment:.bottom) {
                                if let issue,!active {
                                    Circle().fill(UserDefaults.standard.string(forKey:"plate."+issue.id) == nil ? Color.readerAccent:Color.secondary).frame(width:4,height:4)
                                }
                            }
                    }.disabled(issue == nil)
                }
            }.gesture(DragGesture(minimumDistance:35).onEnded { drag in
                if abs(drag.translation.width) > abs(drag.translation.height) { shift(drag.translation.width < 0 ? -1:1) }
            })
            Button("最新一期") { if let first = days.first { select(first) } }.frame(minHeight:44)
        }.sensoryFeedback(.selection,trigger:month)
    }
}
