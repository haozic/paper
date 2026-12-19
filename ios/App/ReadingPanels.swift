import SwiftUI

struct ReadingControls: View {
    var close:(() -> Void)? = nil
    @State private var more = false
    @State private var reset = false
    @AppStorage("appearance") private var appearance = 0
    @AppStorage("font") private var font = ""
    @AppStorage("size") private var size = 19.0
    @AppStorage("spacing") private var spacing = 0.42
    @AppStorage("indent") private var indent = true
    @AppStorage("paper") private var paper = 4
    @AppStorage("margin") private var margin = 22
    @AppStorage("justified") private var justified = true
    @AppStorage("tracking") private var tracking = 1
    @AppStorage("mediumText") private var medium = false
    @AppStorage("redTitles") private var red = true
    @AppStorage("paragraphGap") private var gap = 1
    @AppStorage("keepAwake") private var awake = false
    @AppStorage("hideOnScroll") private var hide = true
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        VStack(spacing:2) {
            if close != nil || more {
                HStack {
                    if more {
                        Button { more = false } label: {
                            Image(systemName:"chevron.left").frame(width:44,height:44)
                        }.accessibilityLabel("返回")
                    }
                    Text(more ? "更多排版":"排版").font(.headline)
                    Spacer()
                    if let close { ClosePanel(close:close) }
                }.frame(minHeight:44)
            }
            if more { details } else { quick }
        }.font(.subheadline).tint(Color.selectedInk)
            .confirmationDialog("恢复默认排版？",isPresented:$reset,titleVisibility:.visible) {
                Button("恢复默认排版",role:.destructive) {
                    font = ""; size = 19; spacing = 0.42; margin = 22; indent = true; paper = 4
                    justified = true; tracking = 1; medium = false; red = true; gap = 1
                }
            }
    }
    private func options(_ title:String,_ labels:[String],_ selection:Binding<Int>) -> some View {
        HStack(spacing:16) {
            Text(title).fixedSize()
            Picker(title,selection:selection) {
                ForEach(labels.indices,id:\.self) { i in Text(labels[i]).tag(i) }
            }.pickerStyle(.segmented).labelsHidden()
        }.frame(minHeight:44)
    }
    private func choice(_ title:String,_ labels:[String],_ value:Binding<Bool>) -> some View {
        options(title,labels,Binding(get:{value.wrappedValue ? 1:0},set:{value.wrappedValue = $0 == 1}))
    }
    private var quick:some View {
        Group {
            HStack {
                Menu {
                    Picker("字体",selection:$font) {
                        Text("系统默认").tag("")
                        ForEach(ReaderFont.all,id:\.id) { face in Text(face.name).tag(face.id) }
                    }
                } label: {
                    HStack {
                        Image(systemName:"textformat")
                        Text(ReaderFont.all.first { $0.id == font }?.name ?? "系统默认")
                            .font(font.isEmpty ? .headline : .custom(font,size:18))
                        Image(systemName:"chevron.up.chevron.down").font(.caption)
                    }.frame(minHeight:44)
                }
                Spacer()
                Menu {
                    Picker("外观",selection:$appearance) {
                        Text("跟随系统").tag(0)
                        Text("浅色").tag(1)
                        Text("深色").tag(2)
                    }
                } label: {
                    Label(["自动","浅色","深色"][appearance],systemImage:["circle.lefthalf.filled","sun.max","moon"][appearance])
                        .frame(minHeight:44)
                }
            }.tint(.primary)
            HStack(spacing:14) {
                Button { size = max(15,size-1) } label: { Text("小").frame(width:44,height:44) }.accessibilityLabel("减小字号")
                Slider(value:$size,in:15...30,step:1).accessibilityLabel("字号")
                Button { size = min(30,size+1) } label: { Text("大").font(.title3).frame(width:44,height:44) }.accessibilityLabel("增大字号")
            }.buttonStyle(.plain)
            options("行距",["紧凑","标准","宽松"],Binding(get:{spacing < 0.35 ? 0 : spacing > 0.51 ? 2:1},
                set:{spacing = [0.26,0.42,0.62][$0]}))
            options("边距",["较窄","标准","较宽"],Binding(get:{margin < 19 ? 0 : margin > 27 ? 2:1},
                set:{margin = [14,22,32][$0]}))
            swatches
            Button { more = true } label: {
                HStack { Label("更多排版",systemImage:"slider.horizontal.3"); Spacer(); Image(systemName:"chevron.right").font(.caption.bold()) }
                    .frame(minHeight:44).contentShape(Rectangle())
            }.buttonStyle(.plain)
        }
    }
    private var swatches:some View {
        HStack(spacing:0) {
            ForEach([0,4,1,2,3,5],id:\.self) { i in
                let selected = scheme == .dark ? i == 5 : i == paper
                Button {
                    if i == 5 { appearance = 2 }
                    else { paper = i; if scheme == .dark { appearance = 1 } }
                } label: {
                    Circle().fill(i == 5 ? Color.nightPaper : Color.papers[i])
                        .frame(width:31,height:31)
                        .overlay { Circle().stroke(.gray.opacity(0.3)) }
                        .overlay { if selected { Image(systemName:"checkmark").font(.caption.bold()).foregroundStyle(i == 5 ? Color.white : Color.black) } }
                        .frame(maxWidth:.infinity,minHeight:44)
                }.buttonStyle(.plain).accessibilityLabel(["纯白","米黄","青绿","雾灰","暖白","夜间"][i])
                    .accessibilityAddTraits(selected ? .isSelected : [])
            }
        }
    }
    private var details:some View {
        Group {
            choice("正文对齐",["左对齐","两端对齐"],$justified)
            Toggle("首行缩进两字",isOn:$indent).frame(minHeight:44)
            options("段落间距",["小","中","大"],$gap)
            options("字间距",["紧","标准","松"],$tracking)
            choice("正文字重",["常规","适中"],$medium)
            choice("一级标题",["正文色","朱红"],$red)
            Divider()
            Toggle("阅读时保持屏幕常亮",isOn:$awake).frame(minHeight:44)
            Toggle("上滑时隐藏工具栏",isOn:$hide).frame(minHeight:44)
            Button("恢复默认排版") { reset = true }.frame(minHeight:44)
        }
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
                                    Text(item.section).font(.subheadline.bold()).foregroundStyle(Color.detailText).padding(.leading,12).padding(.top,16).padding(.bottom,6)
                                }
                                Button { select(i) } label: {
                                    HStack(alignment:.firstTextBaseline) {
                                        Text(String(format:"%02d",i+1)).font(.caption.monospacedDigit()).foregroundStyle(Color.detailText)
                                        Text(item.t).multilineTextAlignment(.leading).lineSpacing(4).fixedSize(horizontal:false,vertical:true)
                                        Spacer(minLength:0)
                                    }.padding(12).frame(minHeight:48).contentShape(Rectangle())
                                }.buttonStyle(.plain)
                                    .foregroundStyle(i == index ? Color.selectedInk : Color.pageText)
                                    .background(i == index ? Color.selectionFill : .clear,in:RoundedRectangle(cornerRadius:14))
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
            Image(systemName:"xmark").font(.subheadline.bold()).foregroundStyle(Color.detailText)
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
                    .foregroundStyle(Color.selectedInk)
                Spacer()
                Text(mark.created,format:.dateTime.year().month().day()).foregroundStyle(Color.detailText)
            }.font(.caption)
            if !mark.note.isEmpty { Text(mark.note).lineSpacing(5) }
            Text(mark.quote).font(mark.note.isEmpty ? .body : .subheadline).lineSpacing(4).lineLimit(3)
                .foregroundStyle(mark.note.isEmpty ? Color.primary : Color.secondary)
                .padding(.leading,12).overlay(alignment:.leading) { Capsule().fill(Ink.colors[mark.color]).frame(width:3) }
        }.padding(.vertical,6)
    }
}
