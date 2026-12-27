import SwiftUI
import UIKit

extension Color {
    /// A colour that is the shared palette role in the light appearance and the previous system colour otherwise, so a caller can move
    /// to a shared role without changing what the dark appearance already draws.
    static func epRole(_ light: Color, dark: Color) -> Color {
        Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(dark) : UIColor(light) })
    }
}

enum SagePaint {
    static let error = Color.epRole(EP.red, dark: .red)
    static let attention = Color.epRole(EP.red, dark: .orange)
    static let positive = Color.epRole(EP.green, dark: .green)
    static let link = Color.epRole(EP.green, dark: .blue)
    static let page = Color.epRole(EP.white, dark: Color(.systemGroupedBackground))
    static let card = Color.epRole(EP.tintMint, dark: Color(.secondarySystemGroupedBackground))
    static let fill = Color.epRole(EP.tintMint, dark: Color(.tertiarySystemFill))
    static let hairline = Color.epRole(EP.hairline, dark: Color(.separator))
    static let quietFill = Color.epRole(EP.tintMint, dark: Color(.secondarySystemFill))
    static let noteFill = Color.epRole(EP.tintMint, dark: Color.yellow.opacity(0.15))
    static let highlightFill = Color.epRole(EP.tintMint, dark: Color.yellow.opacity(0.12))
    static let successFill = Color.epRole(EP.tintMint, dark: Color.green.opacity(0.12))
    static let warningFill = Color.epRole(EP.red.opacity(0.08), dark: Color.orange.opacity(0.15))
    static let infoFill = Color.epRole(EP.tintMint, dark: Color.blue.opacity(0.1))
    static let bubble = Color.epRole(EP.tintMint, dark: Color(.secondarySystemBackground))
    static let destructive = Color.epRole(EP.red, dark: .red)
    static let neutralAction = Color.epRole(EP.readable, dark: .gray)
    static let secondaryText = Color.epRole(EP.readable, dark: .secondary)
}

struct SageHeader: View {
    private let title: String

    init(_ title: String) { self.title = title }

    var body: some View { Text(title).foregroundStyle(SagePaint.secondaryText) }
}

struct SageCopy<Content: View>: View {
    @ViewBuilder private let content: Content

    init(@ViewBuilder content: () -> Content) { self.content = content() }

    var body: some View { content.foregroundStyle(SagePaint.secondaryText) }
}

/// Palette 1b chrome for a pushed screen that is not wrapped in `EPScreen`: a flat Header Mint navigation bar (the foundation's
/// `epNavigationBar`), a white page behind any form or list, and Hairline row separators. Light appearance only; colour only.
/// It does not set `epActive`, change a container's mechanics, add padding or reveal a hidden bar.
struct SagePush: ViewModifier {
    @Environment(\.colorScheme) private var scheme

    @ViewBuilder func body(content: Content) -> some View {
        if scheme == .light {
            content
                .epNavigationBar()
                .listRowSeparatorTint(EP.hairline)
                .scrollContentBackground(.hidden)
                .background(EP.white.ignoresSafeArea())
        } else {
            content
        }
    }
}

extension View {
    func sagePush() -> some View { modifier(SagePush()) }
}
