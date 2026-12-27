import SwiftUI
import VamoKit

struct TextInviteSheet: View {
    var link: String? = nil
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var phone = ""
    @State private var phoneError: String?
    @State private var sending = false

    private var digits: Int { phone.filter(\.isNumber).count }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    if let link {
                        Text(link).font(.footnote).foregroundStyle(SagePaint.secondaryText).textSelection(.enabled)
                            .accessibilityIdentifier("share.textInvite.link")
                    }
                    FormField("Phone", text: $phone, keyboard: .phonePad, contentType: .telephoneNumber, identifier: "share.textInvite.phone")
                    if let phoneError {
                        Text(phoneError).font(.caption).foregroundStyle(SagePaint.error)
                            .accessibilityIdentifier("share.textInvite.error")
                    }
                    Button(sending ? "Sending…" : "Send") { endEditingThen { Task { await send() } } }
                        .frame(minHeight: 44)
                        .disabled(sending || digits < 10)
                        .accessibilityIdentifier("share.textInvite.send")
                } header: {
                    Text("They get a link to your profile. Anybody without an account can join from there.")
                        .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("share.textInvite.about")
                }
            }
            .navigationTitle("Send by text")
            .navigationBarTitleDisplayMode(.inline)
            .scrollDismissesKeyboard(.interactively)
            .dismissKeyboardOnTapOutside()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close") { dismiss() }
                }
            }
        }
        .onChange(of: phone) { _, _ in phoneError = nil }
    }

    private func send() async {
        sending = true
        phoneError = nil
        defer { sending = false }
        do throws(APIError) {
            let sent = try await session.api.run(.sendShareTextInvite, ShareTextInviteInput(phone: phone.trimmingCharacters(in: .whitespaces))) as ShareTextInviteSent
            session.dataChanged()
            if sent.texted <= 0 {
                phoneError = "That number couldn’t be texted."
            } else {
                toasts.success("Invite sent.")
                dismiss()
            }
        } catch {
            session.handle(error)
            phoneError = ShareTextText.message(error)
        }
    }
}
