import SwiftUI
import VamoKit

struct TextInviteSheet: View {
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
                    FormField("Phone", text: $phone, keyboard: .phonePad, contentType: .telephoneNumber, identifier: "share.textInvite.phone")
                    if let phoneError {
                        Text(phoneError).font(.caption).foregroundStyle(SagePaint.error)
                            .accessibilityIdentifier("share.textInvite.error")
                    }
                    Button(sending ? "Sending…" : "Send") { endEditingThen { Task { await send() } } }
                        .frame(minHeight: 44)
                        .disabled(sending || digits < 10)
                        .accessibilityIdentifier("share.textInvite.send")
                } footer: { SageCopy {
                    Text("They get a text with your page link and show under Not joined yet.")
                } }
            }
            .navigationTitle("Text invite")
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
            let sent = try await session.api.run(.textInvites, TextInvitesInput(people: [.init(phone: phone.trimmingCharacters(in: .whitespaces))]))
            session.dataChanged()
            toasts.success(sent.message)
            dismiss()
        } catch {
            session.handle(error)
            if let field = error.detail("field"), field.hasPrefix("people.") { phoneError = error.plainMessage } else { toasts.error(error) }
        }
    }
}
