import SwiftUI
import VamoKit

enum AgendaLook {
    static let rowRadius: CGFloat = 12
    static let timeColumn: CGFloat = 62
    static let epTimeColumn: CGFloat = 64
    static let epIconColumn: CGFloat = 32
    static let epStatusColumn: CGFloat = 76
    static let epColumnGap: CGFloat = 8
    static let epRowMinHeight: CGFloat = 58
    static let epRowInset: CGFloat = 10
    static let chipRadius: CGFloat = 8
    static let chipInsetX: CGFloat = 9
    static let chipInsetY: CGFloat = 6
    static let target: CGFloat = 44
    static let underline: CGFloat = 2
    static let dash: [CGFloat] = [5, 3]
    static let dot: CGFloat = 6
    static let chipBorder = Color(hex: CalendarPaletteSpec.agendaChipBorder)
    static let flatRowInset: CGFloat = 12

    static func fill(_ slot: Int, light: Bool) -> Color {
        light ? Color(hex: CalendarPaletteSpec.agendaFills[slot]) : Color(.secondarySystemBackground)
    }

    static func ink(_ slot: Int, light: Bool) -> Color {
        light ? Color(hex: CalendarPaletteSpec.agendaInks[slot]) : Color.primary
    }

    static func dotColor(_ slot: Int, light: Bool) -> Color {
        if light { return Color(hex: CalendarPaletteSpec.agendaInks[slot]) }
        return [Color.green, Color.blue, Color.purple, Color.orange][slot]
    }

    static func sub(_ light: Bool) -> Color { light ? CalendarPalette.muted : Color.secondary }

    static func clash(_ light: Bool) -> Color { light ? Color(hex: CalendarPaletteSpec.agendaClash) : Color.red }
}

struct AgendaRowSurface: ViewModifier {
    let slot: Int
    let dashed: Bool
    let cancelled: Bool
    var bar: Color? = nil
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var epActive

    @ViewBuilder
    func body(content: Content) -> some View {
        if epActive {
            let shape = RoundedRectangle(cornerRadius: AgendaLook.rowRadius, style: .continuous)
            content
                .foregroundStyle(EP.ink)
                .strikethrough(cancelled)
                .padding(.horizontal, dashed ? 12 : 0)
                .padding(.vertical, AgendaLook.epRowInset)
                .frame(maxWidth: .infinity, minHeight: AgendaLook.epRowMinHeight, alignment: .leading)
                .overlay {
                    if dashed { shape.strokeBorder(EP.green, style: StrokeStyle(lineWidth: 1.5, dash: AgendaLook.dash)) }
                }
                .overlay(alignment: .leading) {
                    if let bar, !dashed {
                        RoundedRectangle(cornerRadius: 2).fill(bar).frame(width: 4).padding(.vertical, 8).offset(x: -10)
                    }
                }
                .overlay(alignment: .bottom) {
                    if !dashed { Rectangle().fill(EP.line).frame(height: EmeraldPearl.Geometry.hairline).accessibilityHidden(true) }
                }
        } else {
            legacy(content)
        }
    }

    @ViewBuilder
    private func legacy(_ content: Content) -> some View {
        let light = scheme == .light
        let ink = AgendaLook.ink(slot, light: light)
        let base: Color = dashed ? (light ? CalendarPalette.surface : Color.clear) : AgendaLook.fill(slot, light: light)
        content
            .foregroundStyle(ink)
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(base, in: RoundedRectangle(cornerRadius: AgendaLook.rowRadius))
            .overlay {
                if dashed {
                    RoundedRectangle(cornerRadius: AgendaLook.rowRadius).strokeBorder(ink, style: StrokeStyle(lineWidth: 1.5, dash: AgendaLook.dash))
                }
            }
            .opacity(cancelled ? 0.5 : 1)
    }
}

struct AgendaChipLook: ViewModifier {
    let selected: Bool
    var minHeight: CGFloat = 31
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var epActive
    @Environment(\.epSurface) private var surface

    @ViewBuilder
    func body(content: Content) -> some View {
        if epActive {
            epChip(content)
        } else {
            legacy(content)
        }
    }

    @ViewBuilder
    private func epChip(_ content: Content) -> some View {
        let spec = EmeraldPearl.chip(selected: selected, on: surface)
        let shape = RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.chipRadius, style: .continuous)
        content
            .font(.subheadline.weight(.medium))
            .lineLimit(1)
            .foregroundStyle(Color(ep: spec.foreground))
            .padding(.horizontal, 12)
            .frame(minHeight: minHeight)
            .background(shape.fill(spec.fill.map { Color(ep: $0) } ?? Color.clear))
            .contentShape(Rectangle())
    }

    @ViewBuilder
    private func legacy(_ content: Content) -> some View {
        let light = scheme == .light
        content
            .font(.footnote.weight(selected ? .bold : .semibold))
            .lineLimit(1)
            .foregroundStyle(light ? (selected ? CalendarPalette.accent : CalendarPalette.ink) : (selected ? Color.accentColor : Color.primary))
            .padding(.horizontal, AgendaLook.chipInsetX)
            .padding(.vertical, AgendaLook.chipInsetY)
            .background(light ? (selected ? CalendarPalette.tint : CalendarPalette.surface) : (selected ? Color.accentColor.opacity(0.15) : Color.clear), in: RoundedRectangle(cornerRadius: AgendaLook.chipRadius))
            .overlay(RoundedRectangle(cornerRadius: AgendaLook.chipRadius).strokeBorder(light ? (selected ? CalendarPalette.accent : AgendaLook.chipBorder) : (selected ? Color.accentColor : Color.secondary.opacity(0.4)), lineWidth: 1))
            .frame(minHeight: AgendaLook.target)
            .contentShape(Rectangle())
    }
}

struct AgendaTabLook: ViewModifier {
    let selected: Bool
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        let light = scheme == .light
        content
            .font(.footnote.weight(selected ? .bold : .semibold))
            .foregroundStyle(light ? (selected ? CalendarPalette.accent : CalendarPalette.muted) : (selected ? Color.accentColor : Color.secondary))
            .frame(maxWidth: .infinity, minHeight: AgendaLook.target)
            .overlay(alignment: .bottom) {
                Rectangle()
                    .fill(selected ? (light ? CalendarPalette.accent : Color.accentColor) : Color.clear)
                    .frame(height: AgendaLook.underline)
            }
            .contentShape(Rectangle())
    }
}

struct AgendaPayTagLook: ViewModifier {
    let notPaid: Bool
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var epActive

    @ViewBuilder
    func body(content: Content) -> some View {
        if epActive {
            content
                .font(.caption2.weight(.semibold))
                .foregroundStyle(EP.ink)
                .padding(.horizontal, 8)
                .padding(.vertical, 3)
                .background(EP.tintMint, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        } else {
            legacy(content)
        }
    }

    @ViewBuilder
    private func legacy(_ content: Content) -> some View {
        let light = scheme == .light
        let ink: Color = light ? (notPaid ? Color(hex: CalendarPaletteSpec.agendaClash) : CalendarPalette.muted) : (notPaid ? Color.red : Color.secondary)
        let fill: Color = light ? (notPaid ? Color(hex: CalendarPaletteSpec.agendaNotPaidFill) : CalendarPalette.surface) : Color.secondary.opacity(0.2)
        content
            .font(.caption2.weight(.semibold))
            .foregroundStyle(ink)
            .padding(.horizontal, 7)
            .padding(.vertical, 2)
            .background(fill, in: RoundedRectangle(cornerRadius: 8))
    }
}

struct TodoActionStyle: ButtonStyle {
    let primary: Bool
    @Environment(\.colorScheme) private var scheme
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        let light = scheme == .light
        let accent: Color = light ? CalendarPalette.accent : Color.accentColor
        let fill: Color = light ? EP.green : Color.primary
        let label: Color = primary ? (light ? Color.white : Color(.systemBackground)) : accent
        configuration.label
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(label)
            .padding(.horizontal, 14)
            .frame(minHeight: AgendaLook.target)
            .background(primary ? fill : Color.clear, in: RoundedRectangle(cornerRadius: 10))
            .overlay {
                if !primary { RoundedRectangle(cornerRadius: 10).strokeBorder(accent, lineWidth: 1.5) }
            }
            .opacity(configuration.isPressed ? 0.7 : (enabled ? 1 : 0.5))
            .contentShape(Rectangle())
    }
}

struct AgendaFlow: Layout {
    var spacing: CGFloat = 8

    private func place(_ width: CGFloat, _ subviews: Subviews) -> (frames: [CGRect], size: CGSize) {
        var frames: [CGRect] = []
        var x: CGFloat = 0
        var y: CGFloat = 0
        var rowHeight: CGFloat = 0
        var used: CGFloat = 0
        for view in subviews {
            let size = view.sizeThatFits(.unspecified)
            if x > 0, x + size.width > width {
                x = 0
                y += rowHeight + spacing
                rowHeight = 0
            }
            frames.append(CGRect(x: x, y: y, width: size.width, height: size.height))
            x += size.width + spacing
            used = max(used, x - spacing)
            rowHeight = max(rowHeight, size.height)
        }
        return (frames, CGSize(width: used, height: y + rowHeight))
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        place(proposal.width ?? .infinity, subviews).size
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let laid = place(bounds.width, subviews)
        for (view, frame) in zip(subviews, laid.frames) {
            view.place(at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY), proposal: ProposedViewSize(frame.size))
        }
    }
}

extension View {
    func agendaRowSurface(slot: Int, dashed: Bool, cancelled: Bool, bar: Color? = nil) -> some View { modifier(AgendaRowSurface(slot: slot, dashed: dashed, cancelled: cancelled, bar: bar)) }
    func agendaChipLook(selected: Bool, minHeight: CGFloat = 31) -> some View { modifier(AgendaChipLook(selected: selected, minHeight: minHeight)) }
    func agendaTabLook(selected: Bool) -> some View { modifier(AgendaTabLook(selected: selected)) }
    func agendaPayTagLook(notPaid: Bool) -> some View { modifier(AgendaPayTagLook(notPaid: notPaid)) }
}
