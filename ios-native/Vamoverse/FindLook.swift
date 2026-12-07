import SwiftUI
import VamoKit

enum FindLook {
    static let rowMinHeight: CGFloat = 62
    static let rowExtraPadding: CGFloat = 6
    static let photo: CGFloat = 42
    static let photoCorner: CGFloat = 8
    static let chipTarget: CGFloat = 44
    static let chipRowGap: CGFloat = 2
    static let filterRowGap: CGFloat = 2
    static let controlsMaxHeight: CGFloat = 320
    static let sessionsLabelWidth: CGFloat = 40
    static let playersLabelWidth: CGFloat = 44
    static let photoGap: CGFloat = 12
    static let tagRadius: CGFloat = 4
}

struct FindRowLook: ViewModifier {
    func body(content: Content) -> some View {
        content
            .padding(.vertical, FindLook.rowExtraPadding)
            .frame(minHeight: FindLook.rowMinHeight)
    }
}

struct FindTagLook: ViewModifier {
    func body(content: Content) -> some View {
        let spec = EmeraldPearl.chip(selected: false, on: .white)
        content
            .font(.caption2.weight(.semibold))
            .foregroundStyle(Color(ep: spec.foreground))
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(spec.fill.map { Color(ep: $0) } ?? Color.clear, in: RoundedRectangle(cornerRadius: FindLook.tagRadius))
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
    func findRowLook() -> some View { modifier(FindRowLook()) }
    func findTagLook() -> some View { modifier(FindTagLook()) }
}
