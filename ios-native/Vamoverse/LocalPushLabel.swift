import SwiftUI

struct LocalPushLabel<Content: View>: View {
    @Environment(\.epActive) private var epActive
    @Environment(\.epSurface) private var epSurface
    let showsChevron: Bool
    let content: Content

    init(showsChevron: Bool = true, @ViewBuilder content: () -> Content) {
        self.showsChevron = showsChevron
        self.content = content()
    }

    var body: some View {
        HStack(spacing: 8) {
            content
            Spacer(minLength: 0)
            if showsChevron {
                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle((epActive && epSurface == .white) ? AnyShapeStyle(EP.mint) : AnyShapeStyle(HierarchicalShapeStyle.tertiary)).accessibilityHidden(true)
            }
        }
        .contentShape(Rectangle())
    }
}
