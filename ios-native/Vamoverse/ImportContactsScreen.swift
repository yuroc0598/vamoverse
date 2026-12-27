import ContactsUI
import SwiftUI
import VamoKit

struct ImportContactsScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var pasted = ""
    @State private var preview: ImportPreview?
    @State private var importing = false
    @State private var pickingContacts = false

    private var ready: Int { preview?.ready ?? 0 }

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: "Import contacts", back: { navigator.pop() })
        }) {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    Text("One person per line: name, then mobile number or email")
                        .font(.subheadline.weight(.semibold))
                        .accessibilityIdentifier("crew.import.label")
                    MultilineField(label: "One person per line: name, then mobile number or email", placeholder: "Maya Lee, (415) 555-0142\nSam Lee, sam@example.com", text: $pasted, lines: 6...10,
                                   identifier: "crew.import.text", capitalization: .none, autocorrect: false)
                    if pasted.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                        Text("Paste from a spreadsheet or your contacts.")
                            .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                            .accessibilityIdentifier("crew.import.hint")
                    } else if let got = preview {
                        Text(ImportCountLine.line(ready: got.ready, repeated: got.repeated, already: got.already, missing: got.skipped.count))
                            .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                            .accessibilityIdentifier("crew.import.preview")
                    }
                    Button(importing ? "Saving…" : ImportCountLine.saveLabel(ready: ready)) { endEditingThen { Task { await importText() } } }
                        .buttonStyle(EPButtonStyle(role: .primary))
                        .disabled(importing || ready == 0)
                        .transaction { $0.animation = nil }
                        .accessibilityIdentifier("crew.import.save")
                    Text("Saving doesn’t send anything or create accounts.")
                        .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    Button { pickingContacts = true } label: { Label("Choose from Contacts", systemImage: "person.crop.circle.badge.plus") }
                        .buttonStyle(EPButtonStyle(role: .secondary))
                        .accessibilityIdentifier("crew.import.contacts")
                }
                .padding(.horizontal, 17)
                .padding(.top, 20)
            }
        }
        .task(id: pasted) {
            let text = pasted
            guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { preview = nil; return }
            try? await Task.sleep(for: .milliseconds(350))
            guard !Task.isCancelled else { return }
            if let got = try? await session.api.run(.previewClientInvites, PreviewImportInput(text: text)), text == pasted {
                preview = got
            }
        }
        .sheet(isPresented: $pickingContacts) {
            ContactPicker { contacts in Task { await importContacts(contacts) } }.ignoresSafeArea()
        }
    }

    private func importText() async {
        importing = true
        defer { importing = false }
        guard let imported = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.addClientInvites, .text(pasted)) }) else { return }
        pasted = ""
        preview = nil
        session.dataChanged()
        if imported.added > 0 {
            let toast = ImportCountLine.savedToast(added: imported.added)
            dismiss()
            toasts.success(toast)
        } else {
            toasts.error(APIError(code: "import_empty", message: ImportCountLine.failureText(imported), status: 0))
        }
    }

    private func importContacts(_ picked: [ImportInvitesInput.Contact]) async {
        guard !picked.isEmpty else { return }
        let texted = await textContacts(picked)
        var lines = [texted.message].compactMap { $0 }
        lines += texted.refused
        if !texted.leftover.isEmpty,
           let imported = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.addClientInvites, .contacts(texted.leftover)) }) {
            lines.append(summary(imported))
        }
        if !lines.isEmpty {
            let toast = lines.joined(separator: "\n")
            dismiss()
            toasts.success(toast)
        } else {
            dismiss()
        }
    }

    private struct Texted {
        var message: String?
        var leftover: [ImportInvitesInput.Contact] = []
        var refused: [String] = []
    }

    private func textContacts(_ contacts: [ImportInvitesInput.Contact]) async -> Texted {
        var out = Texted(leftover: contacts.filter { $0.phone == nil })
        let withPhone = contacts.filter { $0.phone != nil }
        for start in stride(from: 0, to: withPhone.count, by: 10) {
            var batch = Array(withPhone[start..<min(start + 10, withPhone.count)])
            while !batch.isEmpty {
                do throws(APIError) {
                    out.message = try await session.api.run(.textInvites, TextInvitesInput(people: batch.map { .init(name: $0.name, phone: $0.phone ?? "") })).message
                    break
                } catch {
                    session.handle(error)
                    let parts = (error.detail("field") ?? "").split(separator: ".")
                    if parts.count >= 2, parts[0] == "people", let index = Int(parts[1]), batch.indices.contains(index) {
                        out.refused.append(error.plainMessage)
                        out.leftover.append(batch.remove(at: index))
                    } else {
                        out.refused.append(error.plainMessage)
                        out.leftover.append(contentsOf: batch)
                        break
                    }
                }
            }
        }
        session.dataChanged()
        return out
    }

    private func summary(_ r: ImportResult) -> String {
        let failed = r.failed.isEmpty ? "" : " Couldn’t add: \(r.failed.map { "\($0.name) (\($0.reason))" }.joined(separator: ", "))."
        let skipped = r.skipped.isEmpty ? "" : " \(r.skipped.count) line(s) need an email or phone."
        return "Saved \(r.added) invite\(r.added == 1 ? "" : "s").\(r.duplicates > 0 ? " \(r.duplicates) already invited." : "")\(failed)\(skipped) Send them from the list below."
    }
}

struct ContactPicker: UIViewControllerRepresentable {
    let picked: ([ImportInvitesInput.Contact]) -> Void

    func makeUIViewController(context: Context) -> CNContactPickerViewController {
        let picker = CNContactPickerViewController()
        picker.delegate = context.coordinator
        picker.displayedPropertyKeys = [CNContactEmailAddressesKey, CNContactPhoneNumbersKey]
        picker.predicateForEnablingContact = NSPredicate(format: "emailAddresses.@count > 0 OR phoneNumbers.@count > 0")
        return picker
    }

    func updateUIViewController(_ controller: CNContactPickerViewController, context: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator(picked: picked) }

    final class Coordinator: NSObject, CNContactPickerDelegate {
        let picked: ([ImportInvitesInput.Contact]) -> Void
        init(picked: @escaping ([ImportInvitesInput.Contact]) -> Void) { self.picked = picked }

        func contactPicker(_ picker: CNContactPickerViewController, didSelect contacts: [CNContact]) {
            picked(contacts.compactMap { contact in
                let name = CNContactFormatter.string(from: contact, style: .fullName) ?? ""
                let email = contact.emailAddresses.first.map { String($0.value) }
                let phone = contact.phoneNumbers.first?.value.stringValue
                return name.isEmpty || (email == nil && phone == nil) ? nil : .init(name: name, email: email, phone: phone)
            })
        }
    }
}
