import SwiftUI

extension Color {
    static let readerAccent = Color(uiColor:UIColor { mode in
        mode.userInterfaceStyle == .dark ? UIColor(red:0.51,green:0.81,blue:0.74,alpha:1) : UIColor(red:0.03,green:0.41,blue:0.37,alpha:1)
    })
    static let papers = [Color.white,Color(red:0.973,green:0.949,blue:0.886),Color(red:0.894,green:0.937,blue:0.898),Color(red:0.93,green:0.94,blue:0.95)]
}

struct ReadingControls: View {
    @AppStorage("appearance") private var appearance = 0
    @AppStorage("font") private var font = ""
    @AppStorage("size") private var size = 19.0
    @AppStorage("spacing") private var spacing = 0.42
    @AppStorage("indent") private var indent = true
    @AppStorage("paper") private var paper = 1
    @AppStorage("margin") private var margin = 22
    var body: some View {
        VStack(spacing:14) {
            HStack {
                Menu {
                    Picker("字体",selection:$font) {
                        Text("系统默认").tag("")
                        ForEach(ReaderFont.all,id:\.id) { face in
                            Text(face.name).font(.custom(face.id,size:18)).tag(face.id)
                        }
                    }
                } label: {
                    HStack {
                        Text(ReaderFont.all.first { $0.id == font }?.name ?? "系统默认")
                            .font(font.isEmpty ? .headline : .custom(font,size:18))
                        Image(systemName:"chevron.up.chevron.down").font(.caption)
                    }.frame(minHeight:44)
                }
                Spacer()
                Toggle("首行缩进",isOn:$indent).fixedSize().font(.subheadline)
            }
            HStack(spacing:16) {
                Image(systemName:"textformat.size").frame(width:24)
                Slider(value:$size,in:15...30,step:1).accessibilityLabel("字号")
                Text("大").font(.title3)
            }
            HStack(spacing:16) {
                Image(systemName:"line.3.horizontal.decrease").frame(width:24)
                Slider(value:$spacing,in:0.2...0.8).accessibilityLabel("行距")
                Text("松").font(.subheadline)
            }
            HStack {
                Text("页宽").font(.subheadline)
                Picker("页宽",selection:$margin) {
                    Text("窄").tag(32)
                    Text("标准").tag(22)
                    Text("宽").tag(14)
                }.pickerStyle(.segmented)
            }
            HStack(spacing:0) {
                ForEach(Color.papers.indices,id:\.self) { i in
                    Button {
                        paper = i
                        if appearance == 2 { appearance = 1 }
                    } label: {
                        Circle().fill(Color.papers[i]).frame(width:30,height:30)
                            .overlay { Circle().stroke(.black.opacity(0.12)) }
                            .overlay { if paper == i { Image(systemName:"checkmark").foregroundStyle(.black.opacity(0.7)) } }
                            .frame(width:44,height:44)
                    }.accessibilityLabel(["纯白","米纸","青绿","雾灰"][i])
                }
                Spacer()
                Menu {
                    Picker("外观",selection:$appearance) {
                        Text("跟随系统").tag(0)
                        Text("浅色").tag(1)
                        Text("深色").tag(2)
                    }
                } label: {
                    Label(["自动","浅色","深色"][appearance],systemImage:["circle.lefthalf.filled","sun.max","moon"][appearance]).font(.subheadline).frame(minHeight:44)
                }
            }
        }.tint(.readerAccent)
    }
}

struct ArticlePanel: View {
    let articles:[Article]
    let index:Int
    let notes:[Mark]
    let select:(Int)->Void
    let jump:(Mark)->Void
    @State private var tab = 0
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        VStack(spacing:0) {
            HStack(spacing:16) {
                Picker("目录",selection:$tab) {
                    Text("本期目录").tag(0)
                    Text("本篇笔记 \(notes.count)").tag(1)
                }.pickerStyle(.segmented)
                ClosePanel { dismiss() }
            }.padding(.horizontal).padding(.top,16).padding(.bottom,8)
            if tab == 0 {
                ScrollViewReader { proxy in
                    ScrollView {
                        VStack(alignment:.leading,spacing:0) {
                            ForEach(articles.indices,id:\.self) { i in
                                let item = articles[i]
                                if !item.section.isEmpty && (i == 0 || item.section != articles[i-1].section) {
                                    Text(item.section).font(.subheadline.bold()).foregroundStyle(.secondary).padding(.leading,12).padding(.top,16).padding(.bottom,6)
                                }
                                Button { select(i) } label: {
                                    HStack(alignment:.firstTextBaseline) {
                                        Text(String(format:"%02d",i+1)).font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                                        Text(item.t).multilineTextAlignment(.leading).lineSpacing(4).fixedSize(horizontal:false,vertical:true)
                                        Spacer(minLength:0)
                                    }.padding(12).frame(minHeight:48).contentShape(Rectangle())
                                }.buttonStyle(.plain)
                                    .foregroundStyle(i == index ? Color.readerAccent : Color.primary)
                                    .background(i == index ? Color.readerAccent.opacity(0.11) : .clear,in:RoundedRectangle(cornerRadius:14))
                                    .id(i)
                            }
                        }.padding(.horizontal).padding(.bottom)
                    }.task { await Task.yield(); proxy.scrollTo(index,anchor:.center) }
                }
            } else if notes.isEmpty {
                ContentUnavailableView("还没有笔记",systemImage:"pencil.line",description:Text("长按正文，划线或写想法。"))
            } else {
                List(notes) { note in
                    Button { jump(note) } label: { NotePreview(mark:note) }.buttonStyle(.plain)
                }.listStyle(.plain)
            }
        }.frame(maxHeight:.infinity,alignment:.top).presentationDetents([.fraction(0.68),.large]).presentationDragIndicator(.visible)
    }
}

struct ClosePanel: View {
    let close:()->Void
    var body: some View {
        Button(action:close) {
            Image(systemName:"xmark").font(.subheadline.bold()).foregroundStyle(.secondary)
                .frame(width:32,height:32).background(.quaternary,in:Circle()).frame(width:44,height:44)
        }.buttonStyle(.plain).accessibilityLabel("关闭")
    }
}

struct NotePreview: View {
    let mark:Mark
    var body: some View {
        VStack(alignment:.leading,spacing:10) {
            HStack {
                Label(mark.note.isEmpty ? "划线" : "我的想法",systemImage:mark.note.isEmpty ? "highlighter" : "text.bubble")
                    .foregroundStyle(Color.readerAccent)
                Spacer()
                Text(mark.created,format:.dateTime.year().month().day()).foregroundStyle(.secondary)
            }.font(.caption)
            if !mark.note.isEmpty { Text(mark.note).lineSpacing(5) }
            Text(mark.quote).font(mark.note.isEmpty ? .body : .subheadline).lineSpacing(4).lineLimit(3)
                .foregroundStyle(mark.note.isEmpty ? Color.primary : Color.secondary)
                .padding(.leading,12).overlay(alignment:.leading) { Capsule().fill(Ink.colors[mark.color]).frame(width:3) }
        }.padding(.vertical,6)
    }
}
