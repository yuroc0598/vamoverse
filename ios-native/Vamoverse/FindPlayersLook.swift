import SwiftUI

/// Screen-local pieces of the r6 Find → Players page (p. 12). Players only: the shared Find shell,
/// chips, filter rows and state rows stay with their shared owners.
struct FindPlayersNearHeader: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.footnote.weight(.semibold))
            .epText(.secondary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityAddTraits(.isHeader)
            .accessibilityIdentifier("find.players.near")
    }
}

/// The approved Players row keeps name and metadata on one line each and ends a long line with an
/// ellipsis (r6 `.plist .row .m small`). Accessibility Dynamic Type sizes wrap instead, and the
/// combined accessibility element always carries the full text.
private struct FindPlayersLineLimit: ViewModifier {
    @Environment(\.dynamicTypeSize) private var typeSize

    func body(content: Content) -> some View {
        content.lineLimit(typeSize.isAccessibilitySize ? nil : 1)
    }
}

extension View {
    func findPlayersLineLimit() -> some View { modifier(FindPlayersLineLimit()) }
}
