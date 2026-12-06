import SwiftUI
import VamoKit

enum FindLook {
    static let rowMinHeight: CGFloat = 62
    static let rowExtraPadding: CGFloat = 6
    static let fieldRadius: CGFloat = 8
    static let fieldHeight: CGFloat = 44
    static let fieldInset: CGFloat = 10
    static let idleBorder = Color(hex: CalendarPaletteSpec.findIdleBorder)
    static let chipBorder = Color(hex: CalendarPaletteSpec.findChipBorder)
    static let tagFill = Color(hex: CalendarPaletteSpec.findKidsTagFill)
    static let tagInk = Color(hex: CalendarPaletteSpec.findKidsTagInk)
    static let photo: CGFloat = 42
    static let photoCorner: CGFloat = 8
    static let chipRadius: CGFloat = 8
    static let chipInsetX: CGFloat = 9
    static let chipInsetY: CGFloat = 6
    static let chipTarget: CGFloat = 44
    static let chipVisual: CGFloat = 40
    static let chipRowGap: CGFloat = 2
    static let groupInsetY: CGFloat = 4
    static let sessionsLabelWidth: CGFloat = 40
    static let playersLabelWidth: CGFloat = 44
    static let sideUnderline: CGFloat = 2
    static let rowInset: CGFloat = 16
    static let photoGap: CGFloat = 12
    static var separatorInset: CGFloat { rowInset + photo + photoGap }
}

struct FindListStyle: ViewModifier {
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        content
            .listRowSeparatorTint(scheme == .light ? CalendarPalette.line : nil)
            .tint(scheme == .light ? CalendarPalette.accent : nil)
    }
}

struct FindFieldLook: ViewModifier {
    let focused: Bool
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        let light = scheme == .light
        content
            .frame(minHeight: light ? FindLook.fieldHeight : nil)
            .padding(.horizontal, light ? FindLook.fieldInset : 0)
            .background(light ? Color(hex: CalendarPaletteSpec.paper) : Color.clear, in: RoundedRectangle(cornerRadius: FindLook.fieldRadius))
            .overlay(RoundedRectangle(cornerRadius: FindLook.fieldRadius).strokeBorder(light ? (focused ? CalendarPalette.accent : FindLook.idleBorder) : Color.clear, lineWidth: light && focused ? 2 : 1))
    }
}

struct FindRowLook: ViewModifier {
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        content
            .padding(.vertical, scheme == .light ? FindLook.rowExtraPadding : 0)
            .frame(minHeight: scheme == .light ? FindLook.rowMinHeight : nil)
    }
}

extension View {
    func findListStyle() -> some View { modifier(FindListStyle()) }
    func findFieldLook(focused: Bool) -> some View { modifier(FindFieldLook(focused: focused)) }
    func findRowLook() -> some View { modifier(FindRowLook()) }
}

struct FindChipLook: ViewModifier {
    let selected: Bool
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        let light = scheme == .light
        content
            .font(.footnote.weight(selected ? .bold : .semibold))
            .multilineTextAlignment(.center)
            .foregroundStyle(light ? (selected ? CalendarPalette.accent : CalendarPalette.ink) : (selected ? Color.accentColor : Color.primary))
            .padding(.horizontal, FindLook.chipInsetX)
            .padding(.vertical, FindLook.chipInsetY)
            .frame(minHeight: FindLook.chipVisual)
            .background(light ? (selected ? CalendarPalette.tint : CalendarPalette.surface) : (selected ? Color.accentColor.opacity(0.15) : Color.clear), in: RoundedRectangle(cornerRadius: FindLook.chipRadius))
            .overlay(RoundedRectangle(cornerRadius: FindLook.chipRadius).strokeBorder(light ? (selected ? CalendarPalette.accent : FindLook.chipBorder) : (selected ? Color.accentColor : Color.secondary.opacity(0.4)), lineWidth: 1))
            .frame(minHeight: FindLook.chipTarget)
            .contentShape(Rectangle())
    }
}

struct FindSideTabLook: ViewModifier {
    let selected: Bool
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        let light = scheme == .light
        content
            .font(.footnote.weight(selected ? .bold : .semibold))
            .foregroundStyle(light ? (selected ? CalendarPalette.accent : CalendarPalette.muted) : (selected ? Color.accentColor : Color.secondary))
            .frame(maxWidth: .infinity, minHeight: FindLook.chipTarget)
            .overlay(alignment: .bottom) {
                Rectangle()
                    .fill(selected ? (light ? CalendarPalette.accent : Color.accentColor) : Color.clear)
                    .frame(height: FindLook.sideUnderline)
            }
            .contentShape(Rectangle())
    }
}

struct FindTagLook: ViewModifier {
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        content
            .font(.caption2.weight(.semibold))
            .foregroundStyle(scheme == .light ? FindLook.tagInk : Color.primary)
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(scheme == .light ? FindLook.tagFill : Color.secondary.opacity(0.2), in: RoundedRectangle(cornerRadius: 4))
    }
}

struct FindFlow: Layout {
    var spacing: CGFloat = 6
    var rowSpacing: CGFloat = FindLook.chipRowGap

    private func rows(_ width: CGFloat, _ subviews: Subviews) -> (frames: [CGRect], size: CGSize) {
        var frames: [CGRect] = []
        var x: CGFloat = 0
        var y: CGFloat = 0
        var rowHeight: CGFloat = 0
        var used: CGFloat = 0
        for view in subviews {
            var size = view.sizeThatFits(.unspecified)
            if size.width > width, width.isFinite { size = view.sizeThatFits(ProposedViewSize(width: width, height: nil)) }
            if x > 0, x + size.width > width {
                x = 0
                y += rowHeight + rowSpacing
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
        rows(proposal.width ?? .infinity, subviews).size
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let laid = rows(bounds.width, subviews)
        for (view, frame) in zip(subviews, laid.frames) {
            view.place(at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY), proposal: ProposedViewSize(frame.size))
        }
    }
}

extension View {
    func findChipLook(selected: Bool) -> some View { modifier(FindChipLook(selected: selected)) }
    func findTagLook() -> some View { modifier(FindTagLook()) }
    func findSideTabLook(selected: Bool) -> some View { modifier(FindSideTabLook(selected: selected)) }
}
