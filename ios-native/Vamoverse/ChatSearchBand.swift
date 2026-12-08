import SwiftUI
import VamoKit

struct ChatSearchBand: View {
    @Binding var text: String
    @FocusState private var focused: Bool
    @ScaledMetric(relativeTo: .body) private var fontSize: CGFloat = 16

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").font(.system(size: 16)).foregroundStyle(EP.readable).accessibilityHidden(true)
            HStack(spacing: 0) {
                TextField("Search", text: $text, prompt: Text("Search").foregroundStyle(SagePaint.secondaryText))
                    .font(.system(size: fontSize))
                    .focused($focused)
                    .submitLabel(.search)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .onSubmit { focused = false }
                    .padding(.leading, 10)
                    .accessibilityAddTraits(.isSearchField)
                    .accessibilityIdentifier("chat.search")
                if !text.isEmpty {
                    Button { text = "" } label: {
                        Image(systemName: "xmark.circle.fill").foregroundStyle(EP.readable).frame(width: 44, height: 44).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Clear")
                    .accessibilityIdentifier("chat.search.clear")
                }
            }
            .frame(minHeight: 44)
            .background(EP.white, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(EP.green, lineWidth: 1))
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 5)
        .frame(maxWidth: .infinity)
        .background(EP.headerMint)
    }
}

struct ChatSearchPresentation: ViewModifier {
    @Binding var text: String
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        if scheme == .light {
            content
        } else {
            content.searchable(text: $text, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search")
        }
    }
}

extension View {
    func chatSearch(text: Binding<String>) -> some View { modifier(ChatSearchPresentation(text: text)) }
}
