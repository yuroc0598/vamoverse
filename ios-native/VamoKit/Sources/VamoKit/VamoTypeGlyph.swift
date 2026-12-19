import SwiftUI

/// Item-2: Tabler outline glyphs for the List type filter, ported point-for-point
/// from the mock's `vvSymbols` (24×24, stroke 2, round caps/joins — no redrawing).
/// Geometry below mirrors the mock path data exactly; arc centers were solved
/// from the SVG endpoint parameterization (see per-glyph comments).
public enum VamoTypeGlyphKind: String, Sendable, CaseIterable {
    case apps, user, users, ballTennis, tent, trophy, check, chevronDown
}

public struct VamoTypeGlyph: View {
    public let kind: VamoTypeGlyphKind
    public var size: CGFloat = 22

    public init(kind: VamoTypeGlyphKind, size: CGFloat = 22) {
        self.kind = kind
        self.size = size
    }

    private var width: CGFloat { 2 * size / 24 }

    private func stroked(_ path: Path) -> some View {
        path.stroke(style: StrokeStyle(lineWidth: width, lineCap: .round, lineJoin: .round))
            .frame(width: size, height: size)
    }

    public var body: some View {
        Group {
            switch kind {
            case .apps: stroked(apps)
            case .user: stroked(user)
            case .users: stroked(users)
            case .ballTennis: stroked(ballTennis)
            case .tent: stroked(tent)
            case .trophy: stroked(trophy)
            case .check: stroked(check)
            case .chevronDown: stroked(chevronDown)
            }
        }
        .accessibilityHidden(true)
    }

    private func polyline(_ pts: [CGPoint]) -> Path {
        var p = Path()
        guard let first = pts.first else { return p }
        p.move(to: first)
        for q in pts.dropFirst() { p.addLine(to: q) }
        return p
    }

    private func arc(center: CGPoint, radius: CGFloat, start: Double, end: Double, clockwise: Bool) -> Path {
        var p = Path()
        p.addArc(center: center, radius: radius, startAngle: .degrees(start), endAngle: .degrees(end), clockwise: clockwise)
        return p
    }

    /// icon-tabler-apps: three 6×6 rounded squares (r1) + plus.
    private var apps: Path {
        var p = Path()
        p.addRoundedRect(in: CGRect(x: 4, y: 4, width: 6, height: 6), cornerSize: CGSize(width: 1, height: 1))
        p.addRoundedRect(in: CGRect(x: 4, y: 14, width: 6, height: 6), cornerSize: CGSize(width: 1, height: 1))
        p.addRoundedRect(in: CGRect(x: 14, y: 14, width: 6, height: 6), cornerSize: CGSize(width: 1, height: 1))
        p.move(to: CGPoint(x: 14, y: 7)); p.addLine(to: CGPoint(x: 20, y: 7))
        p.move(to: CGPoint(x: 17, y: 4)); p.addLine(to: CGPoint(x: 17, y: 10))
        return p
    }

    /// icon-tabler-user: head circle (8,3,8,8) + shoulders (centers (6,15),(18,15)).
    private var user: Path {
        var p = Path()
        p.addEllipse(in: CGRect(x: 8, y: 3, width: 8, height: 8))
        p.move(to: CGPoint(x: 6, y: 21)); p.addLine(to: CGPoint(x: 6, y: 19))
        p.addArc(center: CGPoint(x: 6, y: 15), radius: 4, startAngle: .degrees(90), endAngle: .degrees(0), clockwise: false)
        p.addLine(to: CGPoint(x: 14, y: 15))
        p.addArc(center: CGPoint(x: 18, y: 15), radius: 4, startAngle: .degrees(180), endAngle: .degrees(90), clockwise: false)
        p.addLine(to: CGPoint(x: 18, y: 21))
        return p
    }

    /// icon-tabler-users: left person + right head arc (center (15.008,7.005))
    /// + right shoulder (center (17.47,19.11)).
    private var users: Path {
        var p = Path()
        p.addEllipse(in: CGRect(x: 5, y: 3, width: 8, height: 8))
        p.move(to: CGPoint(x: 3, y: 21)); p.addLine(to: CGPoint(x: 3, y: 19))
        p.addArc(center: CGPoint(x: 3, y: 15), radius: 4, startAngle: .degrees(90), endAngle: .degrees(0), clockwise: false)
        p.addLine(to: CGPoint(x: 11, y: 15))
        p.addArc(center: CGPoint(x: 15, y: 15), radius: 4, startAngle: .degrees(180), endAngle: .degrees(90), clockwise: false)
        p.addLine(to: CGPoint(x: 15, y: 21))
        p.move(to: CGPoint(x: 16, y: 3.13))
        p.addArc(center: CGPoint(x: 15.008, y: 7.005), radius: 4, startAngle: .degrees(-75.6), endAngle: .degrees(75.6), clockwise: true)
        p.move(to: CGPoint(x: 21, y: 21)); p.addLine(to: CGPoint(x: 21, y: 19))
        p.addArc(center: CGPoint(x: 17.47, y: 19.11), radius: 4, startAngle: .degrees(-1.9), endAngle: .degrees(-82.4), clockwise: false)
        return p
    }

    /// icon-tabler-ball-tennis: ball + two inward seams (centers (0,12),(24,12)).
    private var ballTennis: Path {
        var p = Path()
        p.addEllipse(in: CGRect(x: 3, y: 3, width: 18, height: 18))
        p.move(to: CGPoint(x: 6, y: 5.3))
        p.addArc(center: CGPoint(x: 0, y: 12), radius: 9, startAngle: .degrees(-48.1), endAngle: .degrees(48.1), clockwise: true)
        p.move(to: CGPoint(x: 18, y: 5.3))
        p.addArc(center: CGPoint(x: 24, y: 12), radius: 9, startAngle: .degrees(-131.9), endAngle: .degrees(131.9), clockwise: false)
        return p
    }

    /// icon-tabler-tent: single open polyline.
    private var tent: Path {
        polyline([CGPoint(x: 11, y: 14), CGPoint(x: 15, y: 20), CGPoint(x: 21, y: 20),
                  CGPoint(x: 12, y: 4), CGPoint(x: 3, y: 20), CGPoint(x: 9, y: 20), CGPoint(x: 13, y: 14)])
    }

    /// icon-tabler-trophy: base, stem, rim, bowl (semicircle below), two handles.
    private var trophy: Path {
        var p = Path()
        p.move(to: CGPoint(x: 8, y: 21)); p.addLine(to: CGPoint(x: 16, y: 21))
        p.move(to: CGPoint(x: 12, y: 17)); p.addLine(to: CGPoint(x: 12, y: 21))
        p.move(to: CGPoint(x: 7, y: 4)); p.addLine(to: CGPoint(x: 17, y: 4))
        p.move(to: CGPoint(x: 17, y: 4)); p.addLine(to: CGPoint(x: 17, y: 12))
        p.addArc(center: CGPoint(x: 12, y: 12), radius: 5, startAngle: .degrees(0), endAngle: .degrees(180), clockwise: true)
        p.addLine(to: CGPoint(x: 7, y: 4))
        p.addEllipse(in: CGRect(x: 3, y: 7, width: 4, height: 4))
        p.addEllipse(in: CGRect(x: 17, y: 7, width: 4, height: 4))
        return p
    }

    /// icon-tabler-check.
    private var check: Path {
        polyline([CGPoint(x: 5, y: 12), CGPoint(x: 10, y: 17), CGPoint(x: 20, y: 7)])
    }

    /// icon-tabler-chevron-down.
    private var chevronDown: Path {
        polyline([CGPoint(x: 6, y: 9), CGPoint(x: 12, y: 15), CGPoint(x: 18, y: 9)])
    }
}
