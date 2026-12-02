import ContactsUI
import MessageUI
import SwiftUI
import VamoKit

struct StudentsScreen: View {
    let account: Account
    @Environment(SessionStore.self) private var session
    @State private var search = ""
    @State private var query = ""

    struct Data: Sendable {
        let clients: [Client]
        let timeZone: String
    }

    @State private var isHitterOnly = false

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            let api = session.api
            let search = query.isEmpty ? nil : query
            async let clients = attempt { () async throws(APIError) in try await api.run(.clientsList, ClientsListInput(search: search, includeArchived: true, booked: true)) }
            async let settings = attempt { () async throws(APIError) in try await api.run(.providerSettings) }
            return Data(clients: try await clients.get(), timeZone: try await settings.get().timezone)
        }) { data, reload in
            let current = data.clients.filter { $0.upcoming > 0 && $0.status != "archived" }
            let past = data.clients.filter { !($0.upcoming > 0 && $0.status != "archived") }
            List {
                if data.clients.isEmpty {
                    Text(query.isEmpty ? "No one has booked yet." : "No one by that name.").foregroundStyle(.secondary).accessibilityIdentifier("students.empty")
                }
                if !current.isEmpty {
                    Section("Current") { ForEach(current) { ClientRow(client: $0, timeZone: data.timeZone, reload: reload) } }
                }
                if !past.isEmpty {
                    Section("Past") { ForEach(past) { ClientRow(client: $0, timeZone: data.timeZone, reload: reload) } }
                }
            }
            .refreshable { await reload() }
        }
        .id(query)
        .searchable(text: $search, prompt: "Name or @username")
        .onSubmit(of: .search) { query = search }
        .onChange(of: search) { _, text in if text.isEmpty { query = "" } }
        .task { isHitterOnly = (try? await session.api.run(.providerSettings)).map { !$0.offersCoaching } ?? false }
        .navigationTitle(isHitterOnly ? "Players" : "Students")
    }
}

struct InviteScreen: View {
    @Environment(SessionStore.self) private var session

    struct Data: Sendable {
        let page: InvitePage
        let settings: ProviderSettings
    }

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            Data(page: try await session.api.run(.invitesPage), settings: try await session.api.run(.providerSettings))
        }) { data, reload in
            InviteContent(data: data, reload: reload)
        }
        .navigationTitle("Invite")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct InviteContent: View {
    let data: InviteScreen.Data
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var pasted = ""
    @State private var importing = false
    @State private var pickingContacts = false
    @State private var result: String?
    @State private var composing: Compose?
    @State private var preview: ImportPreview?
    @State private var phoneName = ""
    @State private var phone = ""
    @State private var sendingPhone = false
    @State private var phoneError: String?
    @State private var resending: String?

    private var saveLabel: String {
        let n = preview?.rows.count ?? 0
        return "Save \(n > 0 ? "\(n) " : "")invite\(n == 1 ? "" : "s")"
    }

    var body: some View {
        let url = URL(string: data.page.inviteUrl) ?? session.api.baseURL.appending(path: "p/\(data.settings.slug)")
        List {
            Section {
                Text(url.absoluteString).font(.subheadline).textSelection(.enabled).accessibilityIdentifier("invite.link")
                HStack {
                    ShareLink(item: url, subject: Text("Book with \(data.settings.displayName)")) {
                        Label("Share", systemImage: "square.and.arrow.up").frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .buttonStyle(.borderedProminent)
                    .accessibilityIdentifier("invite.share")
                    Button {
                        UIPasteboard.general.url = url
                        toasts.success("Link copied.")
                    } label: { Label("Copy", systemImage: "doc.on.doc").frame(maxWidth: .infinity, minHeight: 44) }
                    .buttonStyle(.bordered)
                    .accessibilityIdentifier("invite.copy")
                }
                if let qr = QRCode.image(url.absoluteString, pixels: 600) {
                    HStack {
                        Spacer()
                        Image(uiImage: qr).interpolation(.none).resizable().scaledToFit().frame(width: 132, height: 132)
                            .accessibilityLabel("QR code for your invite link")
                            .accessibilityIdentifier("invite.qr")
                        Spacer()
                    }
                }
            } footer: {
                Text("Anyone who joins with this link or QR is added to your client list.")
            }

            Section {
                FormField("Phone number", text: $phone, keyboard: .phonePad, contentType: .telephoneNumber, identifier: "invite.phone.number")
                if let phoneError { Text(phoneError).font(.caption).foregroundStyle(.red).accessibilityIdentifier("invite.phone.error") }
                FormField("Name (optional)", text: $phoneName, contentType: .name, capitalization: .words, identifier: "invite.phone.name")
                Button(sendingPhone ? "Saving…" : "Send") { endEditingThen { Task { await invitePhone() } } }
                    .frame(minHeight: 44)
                    .disabled(sendingPhone || phone.filter(\.isNumber).count < 10)
                    .transaction { $0.animation = nil }
                    .accessibilityIdentifier("invite.phone.send")
            } header: {
                Text("Invite by phone")
            } footer: {
                Text("They get a text with your invite link and show under Not joined yet.")
            }

            if !data.page.pending.isEmpty {
                Section {
                    ForEach(data.page.pending) { invite in inviteRow(invite) }
                } header: {
                    Text("Not joined yet")
                }
            }

            Section {
                MultilineField(label: "People", placeholder: "Maya Chen, maya@example.com\nSam Lee, (415) 555-0100", text: $pasted, lines: 3...10,
                               identifier: "crew.import.text", capitalization: .none, autocorrect: false)
                if let preview, !pasted.isEmpty {
                    Text("\(preview.rows.count) ready to add\(preview.skipped.isEmpty ? "" : " · \(preview.skipped.count) line(s) need an email or phone")")
                        .font(.caption).foregroundStyle(.secondary)
                        .accessibilityIdentifier("crew.import.preview")
                }
                Button(importing ? "Saving…" : saveLabel) { endEditingThen { Task { await importText() } } }.transaction { $0.animation = nil }
                    .disabled(importing || (preview?.rows.isEmpty ?? true))
                    .accessibilityIdentifier("crew.import.save")
                Button { pickingContacts = true } label: { Label("Choose from Contacts", systemImage: "person.crop.circle.badge.plus") }
            } header: {
                Text("Invite several people")
            } footer: {
                Text("Paste from a spreadsheet or your contacts: one person per line with a name and an email or mobile number.")
            }
        }
        .refreshable { await reload() }
        .onChange(of: phone) { _, _ in phoneError = nil }
        .task(id: pasted) {
            guard !pasted.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { preview = nil; return }
            try? await Task.sleep(for: .milliseconds(350))
            guard !Task.isCancelled else { return }
            preview = try? await session.api.run(.clientsPreview, PreviewImportInput(text: pasted))
        }
        .sheet(isPresented: $pickingContacts) {
            ContactPicker { contacts in Task { await importContacts(contacts) } }.ignoresSafeArea()
        }
        .sheet(item: $composing) { compose in
            ComposeSheet(compose: compose).ignoresSafeArea()
        }
        .alert(result ?? "", isPresented: Binding { result != nil } set: { if !$0 { result = nil } }) { Button("OK") {} }
    }

    private func invitedText(_ invite: Invite) -> String? {
        guard let at = invite.createdAt else { return nil }
        if Calendar.current.isDateInToday(at) { return "Invited today" }
        return "invited " + at.formatted(.dateTime.month(.abbreviated).day())
    }

    private func inviteRow(_ invite: Invite) -> some View {
        let number = invite.phoneText ?? invite.phone
        let title = invite.name.isEmpty ? (number ?? invite.email ?? "") : invite.name
        let facts = [invite.name.isEmpty ? nil : number, invite.phone == nil ? invite.email : nil, invitedText(invite)].compactMap { $0 }
        return VStack(alignment: .leading, spacing: 6) {
            Text(title).fontWeight(.medium)
            if !facts.isEmpty { Text(facts.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary) }
            HStack {
                if let phone = invite.phone {
                    Button { Task { await resend(invite, phone: phone) } } label: { Text("Resend").frame(minWidth: 44, minHeight: 44) }
                        .buttonStyle(.bordered)
                        .disabled(resending == invite.id)
                        .accessibilityIdentifier("invite.resend")
                } else if let email = invite.email {
                    Button { send(.email(to: email, subject: invite.subject, body: invite.message)) } label: { Text("Email").frame(minWidth: 44, minHeight: 44) }
                        .buttonStyle(.bordered)
                        .accessibilityIdentifier("invite.email")
                }
                Spacer(minLength: 24)
                Button(role: .destructive) { Task { await remove(invite) } } label: { Text("Remove").frame(minWidth: 44, minHeight: 44) }
                    .buttonStyle(.borderless)
                    .accessibilityIdentifier("invite.remove")
            }
        }
        .padding(.vertical, 2)
    }

    private func resend(_ invite: Invite, phone: String) async {
        resending = invite.id
        defer { resending = nil }
        let person = TextInvitesInput.Person(name: invite.name.isEmpty ? nil : invite.name, phone: phone)
        if let sent = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.invitesText, TextInvitesInput(people: [person])) }) {
            toasts.success(sent.message)
            await reload()
        }
    }

    private func invitePhone() async {
        sendingPhone = true
        phoneError = nil
        defer { sendingPhone = false }
        let name = phoneName.trimmingCharacters(in: .whitespaces)
        let input = TextInvitesInput(people: [.init(name: name.isEmpty ? nil : name, phone: phone.trimmingCharacters(in: .whitespaces))])
        do throws(APIError) {
            let sent = try await session.api.run(.invitesText, input)
            session.dataChanged()
            phoneName = ""
            phone = ""
            toasts.success(sent.message)
            await reload()
        } catch {
            session.handle(error)
            if let field = error.detail("field"), field.hasPrefix("people.") { phoneError = error.plainMessage } else { toasts.error(error) }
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
                    out.message = try await session.api.run(.invitesText, TextInvitesInput(people: batch.map { .init(name: $0.name, phone: $0.phone ?? "") })).message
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

    private func send(_ compose: Compose) {
        if compose.canCompose { composing = compose; return }
        guard let url = compose.url else { copyLinkInstead(); return }
        UIApplication.shared.open(url) { opened in if !opened { copyLinkInstead() } }
    }

    private func copyLinkInstead() {
        UIPasteboard.general.string = data.page.inviteUrl
        toasts.success("No email app here, so the invite link is copied. Paste it into an email.")
    }

    private func remove(_ invite: Invite) async {
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.clientsRemoveInvite, InviteIdInput(inviteId: invite.id)) }) != nil {
            await reload()
        }
    }

    private func importText() async {
        importing = true
        defer { importing = false }
        guard let imported = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.clientsImport, .text(pasted)) }) else { return }
        pasted = ""
        preview = nil
        result = summary(imported)
        await reload()
    }

    private func importContacts(_ picked: [ImportInvitesInput.Contact]) async {
        guard !picked.isEmpty else { return }
        let texted = await textContacts(picked)
        var lines = [texted.message].compactMap { $0 }
        lines += texted.refused
        if !texted.leftover.isEmpty,
           let imported = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.clientsImport, .contacts(texted.leftover)) }) {
            lines.append(summary(imported))
        }
        if !lines.isEmpty { result = lines.joined(separator: "\n") }
        await reload()
    }

    private func summary(_ r: ImportResult) -> String {
        let failed = r.failed.isEmpty ? "" : " Couldn’t add: \(r.failed.map { "\($0.name) (\($0.reason))" }.joined(separator: ", "))."
        let skipped = r.skipped.isEmpty ? "" : " \(r.skipped.count) line(s) need an email or phone."
        return "Saved \(r.added) invite\(r.added == 1 ? "" : "s").\(r.duplicates > 0 ? " \(r.duplicates) already invited." : "")\(failed)\(skipped) Send them from the list below."
    }
}

private struct ClientRow: View {
    let client: Client
    let timeZone: String
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var editing = false
    @State private var notes = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .top) {
                NavigationLink(value: AppLink.student(id: client.playerId)) {
                    HStack(alignment: .top, spacing: 12) {
                    Avatar(name: client.playerName, photoUrl: client.photoUrl, size: 36)
                    VStack(alignment: .leading, spacing: 2) {
                        if let who = client.whoText {
                            Text(who).fontWeight(.medium)
                        } else {
                            Text(client.playerName).fontWeight(.medium) + Text(client.junior ? " · parent \(client.contactName)" : "").foregroundStyle(.secondary)
                        }
                        let facts = [client.junior ? nil : client.contactUsername.map { "@\($0)" }, client.ratingText].compactMap { $0 }
                        if !facts.isEmpty { Text(facts.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary) }
                        (Text(client.upcomingText ?? (client.upcoming > 0 ? "\(client.upcoming) upcoming" : "Nothing booked"))
                         + Text(client.lastSessionAt.map { " · last played \(VamoFormat.date($0, timeZone: timeZone))" } ?? "")
                         + Text(client.owedCents > 0 ? " · \(VamoFormat.notPaid(client.owedCents))" : "").foregroundStyle(.red))
                            .font(.caption).foregroundStyle(.secondary)
                    }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("student.\(client.playerName)")
                Spacer()
                Button { Task { await message() } } label: { Image(systemName: "message") }.buttonStyle(.borderless).accessibilityLabel("Message \(client.playerName)")
            }
            if editing {
                HStack {
                    KeypadField(label: "Private notes", placeholder: "Only you can see this", text: $notes, alignment: .natural, keyboard: .default)
                    Button("Save") { Task { await save() } }.buttonStyle(.borderless)
                }
            } else {
                Button(client.notes.map { "Notes: \($0)" } ?? "+ Private notes") { notes = client.notes ?? ""; editing = true }
                    .font(.caption).foregroundStyle(.secondary).buttonStyle(.borderless)
            }
        }
        .padding(.vertical, 2)
    }

    private func save() async {
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.clientsUpdate, ClientNotesInput(playerId: client.playerId, notes: notes.isEmpty ? nil : notes)) }) != nil {
            toasts.success("Notes saved")
            editing = false
            await reload()
        }
    }

    private func message() async {
        if let started = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.messagesStart, StartThreadInput(playerId: client.playerId)) }) {
            navigator.open(.conversation(id: started.threadId), isProvider: true)
        }
    }
}

private struct ContactPicker: UIViewControllerRepresentable {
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

enum Compose: Identifiable {
    case text(to: String, body: String)
    case email(to: String, subject: String, body: String)

    var id: String {
        switch self {
        case .text(let to, _): "sms:\(to)"
        case .email(let to, _, _): "mailto:\(to)"
        }
    }

    @MainActor var canCompose: Bool {
        switch self {
        case .text: MFMessageComposeViewController.canSendText()
        case .email: MFMailComposeViewController.canSendMail()
        }
    }

    var url: URL? {
        let allowed = CharacterSet.urlQueryAllowed.subtracting(CharacterSet(charactersIn: "&=?+"))
        switch self {
        case .text(let to, let body): return URL(string: "sms:\(to)?&body=\(body.addingPercentEncoding(withAllowedCharacters: allowed) ?? "")")
        case .email(let to, let subject, let body):
            return URL(string: "mailto:\(to)?subject=\(subject.addingPercentEncoding(withAllowedCharacters: allowed) ?? "")&body=\(body.addingPercentEncoding(withAllowedCharacters: allowed) ?? "")")
        }
    }
}

private struct ComposeSheet: UIViewControllerRepresentable {
    let compose: Compose
    @Environment(\.dismiss) private var dismiss

    func makeUIViewController(context: Context) -> UIViewController {
        switch compose {
        case .text(let to, let body):
            let controller = MFMessageComposeViewController()
            controller.recipients = [to]
            controller.body = body
            controller.messageComposeDelegate = context.coordinator
            return controller
        case .email(let to, let subject, let body):
            let controller = MFMailComposeViewController()
            controller.setToRecipients([to])
            controller.setSubject(subject)
            controller.setMessageBody(body, isHTML: false)
            controller.mailComposeDelegate = context.coordinator
            return controller
        }
    }

    func updateUIViewController(_ controller: UIViewController, context: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator { dismiss() } }

    final class Coordinator: NSObject, MFMessageComposeViewControllerDelegate, MFMailComposeViewControllerDelegate {
        let done: () -> Void
        init(done: @escaping () -> Void) { self.done = done }
        func messageComposeViewController(_ controller: MFMessageComposeViewController, didFinishWith result: MessageComposeResult) { done() }
        func mailComposeController(_ controller: MFMailComposeViewController, didFinishWith result: MFMailComposeResult, error: Error?) { done() }
    }
}
