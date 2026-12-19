import SwiftUI

enum Palette {
    static func rgb(_ hex: Int) -> UIColor {
        UIColor(red: CGFloat(hex >> 16) / 255, green: CGFloat((hex >> 8) & 255) / 255,
                blue: CGFloat(hex & 255) / 255, alpha: 1)
    }
    static func pair(_ day: Int, _ night: Int) -> UIColor {
        UIColor { $0.userInterfaceStyle == .dark ? rgb(night) : rgb(day) }
    }
    static let text = pair(0x252527, 0xc6c6c8)
    static let detail = pair(0x66666c, 0xa1a1a7)
    static func ink(_ id:Int) -> UIColor {
        let inks = [0x252525,0x393329,0x28372d,0x303236,0x302e2a]
        return pair(inks[inks.indices.contains(id) ? id : 4],0xb9bbc1)
    }
    static let heading = pair(0xa83232, 0xdc8585)
}

extension Color {
    static let readerAccent = Color(uiColor: Palette.pair(0xd9363e, 0xff696d))
    static let selectedInk = Color(uiColor: Palette.pair(0xb52430, 0xff888b))
    static let selectionFill = Color(uiColor: Palette.pair(0xfcebec, 0x402729))
    static let pageBase = Color(uiColor: Palette.pair(0xf5f5f7, 0x161618))
    static let pageText = Color(uiColor: Palette.text)
    static let detailText = Color(uiColor: Palette.detail)
    static let nightPaper = Color(uiColor: Palette.rgb(0x191a1d))
    // Preserve persisted paper IDs from 1.x.
    static let papers = [0xffffff,0xf3ebd8,0xe4ede3,0xe9eaec,0xfaf8f3].map { Color(uiColor: Palette.rgb($0)) }
    static func paper(_ id:Int, _ scheme:ColorScheme) -> Color {
        scheme == .dark ? nightPaper : papers[papers.indices.contains(id) ? id : 4]
    }
}

struct ReadingRing: View {
    let percent: Int
    var body: some View {
        ZStack {
            Circle().stroke(.secondary.opacity(0.15),lineWidth:2)
            Circle().trim(from:0,to:CGFloat(percent)/100).stroke(Color.readerAccent,style:StrokeStyle(lineWidth:2,lineCap:.round))
                .rotationEffect(.degrees(-90))
            Text("\(percent)%").font(.system(size:11,weight:.medium)).monospacedDigit().foregroundStyle(Color.detailText)
        }.frame(width:42,height:42).accessibilityLabel("已读 \(percent)%")
    }
}

extension View {
    @ViewBuilder func floatingSurface<S: Shape>(_ shape:S) -> some View {
        if #available(iOS 26.0, *) {
            self.glassEffect(.regular, in:shape)
        } else {
            self.background(.regularMaterial,in:shape).overlay { shape.stroke(.primary.opacity(0.07)) }
        }
    }
}
