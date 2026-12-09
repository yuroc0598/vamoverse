import SwiftUI
import VamoKit

struct HelpScreen: View {
    var body: some View {
        EPScreen(title: "Help & support") {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    ForEach(MeLayout.helpCenter, id: \.title) { entry in
                        VStack(alignment: .leading, spacing: 6) {
                            EPSectionHeading(entry.title)
                            Text(entry.text)
                                .font(.subheadline)
                                .epText(.primary)
                                .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                    EPGroupedCard {
                        NavigationLink(value: AppLink.contactUs) {
                            EPRowLabel(title: ContactUsCopy.rowTitle, symbol: "envelope", iconStyle: .plain) { EPChevron() }
                        }
                        .accessibilityIdentifier("help.contactUs")
                    }
                    .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
                }
                .padding(.vertical, 12)
            }
        }
    }
}

struct ContactUsScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var text = ""
    @State private var sending = false
    @FocusState private var focused: Bool

    var body: some View {
        EPScreen(title: ContactUsCopy.title) {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    Text(ContactUsCopy.fieldLabel)
                        .font(.subheadline)
                        .epText(.primary)
                    EPFieldBox(focused: focused) {
                        ZStack(alignment: .topLeading) {
                            if text.isEmpty {
                                Text(ContactUsCopy.placeholder)
                                    .epText(.secondary)
                                    .padding(.top, 8)
                                    .padding(.leading, 5)
                                    .accessibilityHidden(true)
                            }
                            TextEditor(text: $text)
                                .focused($focused)
                                .scrollContentBackground(.hidden)
                                .frame(minHeight: 120)
                                .accessibilityLabel(ContactUsCopy.fieldLabel)
                                .accessibilityIdentifier("contactUs.message")
                                .onChange(of: text) { _, value in
                                    let kept = ContactUsCopy.clamped(value)
                                    if kept != value { text = kept }
                                }
                        }
                    }
                    Button(ContactUsCopy.send) { Task { await send() } }
                        .buttonStyle(EPButtonStyle(role: .primary))
                        .disabled(ContactUsCopy.prepared(text) == nil || sending)
                        .accessibilityIdentifier("contactUs.send")
                }
                .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
                .padding(.vertical, 12)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .accessibilityIdentifier("contactUs.screen")
    }

    @MainActor
    private func send() async {
        guard let message = ContactUsCopy.prepared(text), !sending else { return }
        sending = true
        defer { sending = false }
        let generation = session.signInGeneration
        do throws(APIError) {
            _ = try await session.api.run(.supportSend, SupportSendInput(message: message))
            guard generation == session.signInGeneration else { return }
            text = ""
            focused = false
            toasts.success(ContactUsCopy.sent)
        } catch {
            guard generation == session.signInGeneration, !error.isSuperseded else { return }
            session.handle(error)
            toasts.error(error)
        }
    }
}
