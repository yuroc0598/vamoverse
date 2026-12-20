import SwiftUI

enum VamoBrand {
    static let deepGreen = Color(hex: 0x124B3D)
    static let darkGreen = Color(hex: 0x0B241D)
    static let lime = Color(hex: 0xB7D987)
    static let markLightBack = Color(hex: 0x479B7A)
    static let markLightFront = Color(hex: 0x124B3D)

    static let markBack: [CGPoint] = [
        CGPoint(x: 80.0, y: 183.2), CGPoint(x: 318.7, y: 183.2), CGPoint(x: 586.5, y: 519.9),
        CGPoint(x: 251.2, y: 889.3), CGPoint(x: 141.3, y: 889.3), CGPoint(x: 425.5, y: 522.6),
    ]
    static let markFront: [CGPoint] = [
        CGPoint(x: 413.4, y: 110.7), CGPoint(x: 652.2, y: 110.7), CGPoint(x: 920.0, y: 447.5),
        CGPoint(x: 608.1, y: 789.0), CGPoint(x: 498.2, y: 789.0), CGPoint(x: 759.1, y: 450.3),
    ]

    static let iconBack: [CGPoint] = [
        CGPoint(x: 180.0, y: 258.6), CGPoint(x: 361.9, y: 258.6), CGPoint(x: 565.9, y: 515.1),
        CGPoint(x: 310.5, y: 796.6), CGPoint(x: 226.7, y: 796.6), CGPoint(x: 443.2, y: 517.3),
    ]
    static let iconFront: [CGPoint] = [
        CGPoint(x: 434.1, y: 203.4), CGPoint(x: 616.0, y: 203.4), CGPoint(x: 820.0, y: 460.0),
        CGPoint(x: 582.4, y: 720.2), CGPoint(x: 498.6, y: 720.2), CGPoint(x: 697.4, y: 462.1),
    ]
}

struct VamoBrandMark: View {
    enum Style {
        case onDark
        case onLight
        case mono
    }

    let style: Style
    var size: CGFloat = 36

    private var back: Color {
        switch style {
        case .onDark:
            VamoBrand.lime
        case .onLight:
            VamoBrand.markLightBack
        case .mono:
            .white.opacity(0.65)
        }
    }

    private var front: Color {
        switch style {
        case .onDark:
            .white
        case .onLight:
            VamoBrand.markLightFront
        case .mono:
            .white
        }
    }

    var body: some View {
        ZStack {
            VamoBrandPolygon(points: VamoBrand.markBack).fill(back)
            VamoBrandPolygon(points: VamoBrand.markFront).fill(front)
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

struct VamoTileMark: View {
    var size: CGFloat = 25

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 8, style: .continuous).fill(VamoBrand.deepGreen)
            VamoBrandPolygon(points: VamoBrand.iconBack).fill(VamoBrand.lime)
            VamoBrandPolygon(points: VamoBrand.iconFront).fill(.white)
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

private struct VamoBrandPolygon: Shape {
    let points: [CGPoint]

    func path(in rect: CGRect) -> Path {
        var path = Path()
        for (index, point) in points.enumerated() {
            let scaled = CGPoint(x: point.x / 1000 * rect.width, y: point.y / 1000 * rect.height)
            if index == 0 { path.move(to: scaled) } else { path.addLine(to: scaled) }
        }
        path.closeSubpath()
        return path
    }
}

struct VamoBrandWord: View {
    var color: Color = .white
    var font: Font = .title3.weight(.bold)

    var body: some View {
        Text("Vamoverse")
            .font(font)
            .foregroundStyle(color)
    }
}

struct VamoSplashView: View {
    var body: some View {
        ZStack {
            VamoBrand.deepGreen.ignoresSafeArea()
            VamoBrandMark(style: .onDark, size: 84)
            VStack(spacing: 14) {
                VamoBrandWord()
                ProgressView()
                    .controlSize(.large)
                    .tint(.white)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .offset(y: 96)
        }
        .ignoresSafeArea()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Vamoverse")
        .accessibilityIdentifier("splash.brand")
    }
}
