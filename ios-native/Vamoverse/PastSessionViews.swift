import SwiftUI
import VamoKit

enum PastSessionKind {
    static let order = ["private", "group", "hitting", "camp", "tournament"]

    static func key(_ kind: String) -> String? {
        switch kind {
        case "private", "semi_private": return "private"
        case "group", "clinic": return "group"
        case "hitting": return "hitting"
        case "camp": return "camp"
        case "tournament", "event", "match": return "tournament"
        default: return nil
        }
    }

    static func label(_ kind: String) -> String {
        switch key(kind) ?? "" {
        case "private": return "Private lessons"
        case "group": return "Group lessons"
        case "hitting": return "Paid hitting"
        case "camp": return "Camps"
        case "tournament": return "Tournaments"
        default: return "Session"
        }
    }

    static func short(_ kind: String) -> String {
        switch key(kind) ?? "" {
        case "private": return "Private"
        case "group": return "Group"
        case "hitting": return "Hitting"
        case "camp": return "Camps"
        case "tournament": return "Tournaments"
        default: return "Session"
        }
    }

    static func symbol(_ kind: String) -> String {
        switch key(kind) ?? "" {
        case "private": return "person"
        case "group": return "person.2"
        case "hitting": return "figure.tennis"
        case "camp": return "tent"
        case "tournament": return "trophy"
        default: return "calendar"
        }
    }

    static func fill(_ kind: String) -> Color {
        switch key(kind) ?? "" {
        case "private": return Color(hex: 0xE7F0FB)
        case "group": return Color(hex: 0xF0EAFA)
        case "hitting": return Color(hex: 0xFBF1DA)
        case "camp": return Color(hex: 0xDFF3F2)
        case "tournament": return Color(hex: 0xF7E8F6)
        default: return EP.tintMint
        }
    }

    static func ink(_ kind: String) -> Color {
        switch key(kind) ?? "" {
        case "private": return Color(hex: 0x1F5FA8)
        case "group": return Color(hex: 0x6B3FA0)
        case "hitting": return Color(hex: 0x8A5A00)
        case "camp": return Color(hex: 0x0B6E73)
        case "tournament": return Color(hex: 0x93348F)
        default: return EP.green
        }
    }
}

enum VectorArt {
    static let piggyCredit = "Lucide piggy-bank, ISC License, Lucide contributors. Path data embedded verbatim."
    static let piggyBody = "M19 5c-1.5 0-2.8 1.4-3 2-3.5-1.5-11-.3-11 5 0 1.8 0 3 2 4.5V20h4v-2h3v2h4v-4c1-.5 1.7-1 2-2h2v-4h-2c0-1-.5-1.5-1-2V5z"
    static let piggySnout = "M2 9v1c0 1.1.9 2 2 2h1"
    static let piggyEye = "M16 11h.01"
    static let childCredit = "Material Design Icons human-male-child, Apache-2.0, Google. Path data embedded verbatim."
    static let mdiChild = "M7 2C5.9 2 5 2.9 5 4S5.9 6 7 6 9 5.11 9 4 8.11 2 7 2M5 7C3.89 7 3 7.89 3 9V15H5V22H10V11.6L12.53 16H14.97L16 14.66V22H20V17H21V14C21 12.89 20.11 12 19 12H16.5C15.9 12 15.37 12.26 15 12.68C14.67 13.1 14.32 13.56 14 14H13.69L10 7.66C9.84 7.38 9.22 7 8.5 7H5M18 8C17.17 8 16.5 8.67 16.5 9.5S17.17 11 18 11 19.5 10.33 19.5 9.5 18.83 8 18 8Z"
    static let plusA = "M5 12h14"
    static let plusB = "M12 5v14"
}

struct SvgPathShape: Shape {
    let data: [String]

    func path(in rect: CGRect) -> Path {
        SvgPathRenderer.stroked(data, in: rect)
    }
}

struct SvgDotsShape: Shape {
    let data: String

    func path(in rect: CGRect) -> Path {
        SvgPathRenderer.dots(data, in: rect)
    }
}

enum SvgPathRenderer {
    static func stroked(_ data: [String], in rect: CGRect) -> Path {
        var out = Path()
        var dots: [CGPoint] = []
        for d in data {
            draw(d, in: rect, strokes: &out, dots: &dots)
        }
        return out
    }

    static func dots(_ d: String, in rect: CGRect) -> Path {
        var out = Path()
        var strokes = Path()
        var found: [CGPoint] = []
        draw(d, in: rect, strokes: &strokes, dots: &found)
        let r = min(rect.width, rect.height) / 24 * 1.15
        for c in found {
            out.addEllipse(in: CGRect(x: c.x - r, y: c.y - r, width: r * 2, height: r * 2))
        }
        return out
    }

    private static func draw(_ d: String, in rect: CGRect, strokes: inout Path, dots: inout [CGPoint]) {
        let s = min(rect.width, rect.height) / 24
        func pt(_ x: Double, _ y: Double) -> CGPoint {
            CGPoint(x: rect.midX + CGFloat(x - 12) * s, y: rect.midY + CGFloat(y - 12) * s)
        }
        var current = (0.0, 0.0)
        var start = current
        var prevCubic: (Double, Double)? = nil
        var subpath: [(Double, Double)] = []
        func note(_ p: (Double, Double)) {
            subpath.append(p)
        }
        for (cmd, args) in segments(d) {
            let rel = cmd.isLowercase
            func at(_ x: Double, _ y: Double) -> (Double, Double) {
                rel ? (current.0 + x, current.1 + y) : (x, y)
            }
            switch cmd.lowercased() {
            case "m":
                var first = true
                subpath = []
                for pair in chunks(args, 2) {
                    let p = at(pair[0], pair[1])
                    if first {
                        strokes.move(to: pt(p.0, p.1))
                        start = p
                        first = false
                    } else {
                        strokes.addLine(to: pt(p.0, p.1))
                    }
                    current = p
                    note(p)
                }
                prevCubic = nil
            case "l":
                for pair in chunks(args, 2) {
                    let p = at(pair[0], pair[1])
                    strokes.addLine(to: pt(p.0, p.1))
                    current = p
                    note(p)
                }
                prevCubic = nil
            case "h":
                for x in args {
                    let p = (rel ? current.0 + x : x, current.1)
                    strokes.addLine(to: pt(p.0, p.1))
                    current = p
                    note(p)
                }
                prevCubic = nil
            case "v":
                for y in args {
                    let p = (current.0, rel ? current.1 + y : y)
                    strokes.addLine(to: pt(p.0, p.1))
                    current = p
                    note(p)
                }
                prevCubic = nil
            case "c":
                for triple in chunks(args, 6) {
                    let c1 = at(triple[0], triple[1])
                    let c2 = at(triple[2], triple[3])
                    let p = at(triple[4], triple[5])
                    strokes.addCurve(to: pt(p.0, p.1), control1: pt(c1.0, c1.1), control2: pt(c2.0, c2.1))
                    prevCubic = c2
                    current = p
                    note(p)
                }
            case "s":
                for pair in chunks(args, 4) {
                    let c1 = prevCubic.map { (2 * current.0 - $0.0, 2 * current.1 - $0.1) } ?? current
                    let c2 = at(pair[0], pair[1])
                    let p = at(pair[2], pair[3])
                    strokes.addCurve(to: pt(p.0, p.1), control1: pt(c1.0, c1.1), control2: pt(c2.0, c2.1))
                    prevCubic = c2
                    current = p
                    note(p)
                }
            case "z":
                strokes.closeSubpath()
                if subpath.count <= 2 {
                    let xs = subpath.map { $0.0 }
                    let ys = subpath.map { $0.1 }
                    if (xs.max() ?? 0) - (xs.min() ?? 0) <= 0.06, (ys.max() ?? 0) - (ys.min() ?? 0) <= 0.06 {
                        dots.append(pt(current.0, current.1))
                    }
                }
                current = start
                prevCubic = nil
                subpath = []
            default:
                prevCubic = nil
            }
        }
        if !subpath.isEmpty, subpath.count <= 2 {
            let xs = subpath.map { $0.0 }
            let ys = subpath.map { $0.1 }
            if (xs.max() ?? 0) - (xs.min() ?? 0) <= 0.06, (ys.max() ?? 0) - (ys.min() ?? 0) <= 0.06 {
                dots.append(pt(current.0, current.1))
            }
        }
    }

    private static func segments(_ d: String) -> [(Character, [Double])] {
        var out: [(Character, [Double])] = []
        var cmd: Character? = nil
        var buf = ""
        func flush() {
            guard let c = cmd else { return }
            out.append((c, numbers(buf)))
            buf = ""
        }
        for ch in d {
            if ch.isLetter {
                flush()
                cmd = ch
            } else {
                buf.append(ch)
            }
        }
        flush()
        return out
    }

    private static func numbers(_ s: String) -> [Double] {
        var out: [Double] = []
        var i = s.startIndex
        while i < s.endIndex {
            let c = s[i]
            if c.isNumber || c == "." || c == "-" || c == "+" {
                var j = i
                if s[j] == "-" || s[j] == "+" { j = s.index(after: j) }
                while j < s.endIndex, s[j].isNumber { j = s.index(after: j) }
                if j < s.endIndex, s[j] == "." {
                    j = s.index(after: j)
                    while j < s.endIndex, s[j].isNumber { j = s.index(after: j) }
                }
                if let v = Double(String(s[i..<j])) { out.append(v) }
                i = j
            } else {
                i = s.index(after: i)
            }
        }
        return out
    }

    private static func chunks(_ args: [Double], _ n: Int) -> [[Double]] {
        var out: [[Double]] = []
        var i = 0
        while i + n <= args.count {
            out.append(Array(args[i..<i + n]))
            i += n
        }
        return out
    }
}

struct PiggyBankIcon: View {
    var size: CGFloat = 20

    var body: some View {
        ZStack {
            SvgPathShape(data: [VectorArt.piggyBody, VectorArt.piggySnout])
                .stroke(style: StrokeStyle(lineWidth: 2 * size / 24, lineCap: .round, lineJoin: .round))
            SvgDotsShape(data: VectorArt.piggyEye)
                .fill()
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

struct PastFlowMark: View {
    let income: Bool
    let expense: Bool
    let pending: Bool
    var ring = true

    var body: some View {
        if income || expense {
            Group {
                if income {
                    PiggyBankIcon(size: 20).foregroundStyle(EP.green)
                } else {
                    Text("💸").font(.body).accessibilityHidden(true)
                }
            }
            .frame(width: ring ? 32 : nil, height: ring ? 32 : 22)
            .background(
                Circle()
                    .strokeBorder(pending && ring ? EP.readable : Color.clear, style: StrokeStyle(lineWidth: 1, dash: [5, 4]))
            )
            .accessibilityLabel(Text(verbatim: speech))
        }
    }

    private var speech: String {
        let kind = income ? "Income" : "Expense"
        return pending ? "Pending payment · \(kind)" : kind
    }
}

struct AddChildIcon: View {
    var body: some View {
        ZStack(alignment: .topTrailing) {
            SvgPathShape(data: [VectorArt.mdiChild])
                .fill()
                .frame(width: 24, height: 24)
            SvgPathShape(data: [VectorArt.plusA, VectorArt.plusB])
                .stroke(style: StrokeStyle(lineWidth: 3 * 10 / 24, lineCap: .round))
                .frame(width: 10, height: 10)
                .background(Circle().fill(Color(.systemBackground)))
                .offset(x: 4, y: -4)
        }
        .frame(width: 24)
        .frame(minHeight: 30)
        .foregroundStyle(Color.accentColor)
        .accessibilityHidden(true)
    }
}
