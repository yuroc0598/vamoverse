import MessageUI
import SwiftUI
import VamoKit

struct StudentsScreen: View {
    let account: Account
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(Toasts.self) private var toasts
    @State private var search = ""
    @State private var selecting = false
    @State private var selected: Set<String> = []
    @State private var messaging = false
    @State private var filter: StudentFamilies.Filter = .all
    @State private var groupId: String? = nil
    @State private var kindFilter: String? = nil
    @State private var moreOpen = false
    @State private var moreCardTop: CGFloat = 400

    struct Data: Sendable {
        let clients: [Client]
        let timeZone: String
        let hitterOnly: Bool
        let waiting: [WaitingLessonRow]
    }


    private func searchField(hitter: Bool) -> some View {
        HStack(spacing: 8) {
            TextField("Search", text: $search, prompt: Text("Search").foregroundStyle(SagePaint.secondaryText))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .onSubmit { KeyboardDismiss.hide() }
                .accessibilityLabel(hitter ? "Search players" : "Search students")
                .accessibilityIdentifier("students.search")
            if !search.isEmpty {
                Button { search = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(SagePaint.secondaryText).frame(minWidth: 44, minHeight: 44) }
                    .accessibilityLabel("Clear search")
                    .accessibilityIdentifier("students.search.clear")
            }
        }
        .padding(.horizontal, 12)
        .frame(minHeight: 44)
        .background(EP.white, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(EP.sage, lineWidth: 1))
        .padding(.horizontal, 17)
        .padding(.vertical, 8)
    }

    private func chip(_ title: String, id: String, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).font(.subheadline.weight(.semibold)).lineLimit(1).frame(maxWidth: 94)
                .foregroundStyle(selected ? EP.white : EP.ink)
                .padding(.horizontal, 14)
                .frame(minHeight: 44)
                .background(selected ? EP.green : EP.white, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(selected ? EP.green : EP.hairline, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier(id)
    }

    private func chipBar(_ chips: [ClientGroup], kinds: [String]) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                chip("All", id: "students.filter.all", selected: kindFilter == nil && groupId == nil && filter == .all) { filter = .all; groupId = nil; kindFilter = nil }
                ForEach(kinds, id: \.self) { kind in
                    chip(StudentFamilies.kindLabel(kind), id: "students.filter.\(kind)", selected: kindFilter == kind && groupId == nil) { filter = .all; groupId = nil; kindFilter = kind }
                }
                Button { moreOpen.toggle() } label: {
                    HStack(spacing: 4) {
                        Text("More").font(.subheadline.weight(.semibold))
                        Image(systemName: "chevron.down").font(.caption2.weight(.semibold))
                    }
                    .foregroundStyle((chips.contains { groupId == $0.id } || filter == .lapsed) ? EP.white : EP.ink)
                    .padding(.horizontal, 14)
                    .frame(minHeight: 44)
                    .background((chips.contains { groupId == $0.id } || filter == .lapsed) ? EP.green : EP.white, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("students.more")
            }
            .padding(.horizontal, 17)
            .padding(.vertical, 4)
        }
        .background(EP.white)
        .frame(height: 52)
        .onChange(of: groupId) { _, _ in moreOpen = false }
        .onChange(of: filter) { _, _ in moreOpen = false }
        .onChange(of: kindFilter) { _, _ in moreOpen = false }
    }

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            let api = session.api
            async let clients: Result<[Client], APIError> = attempt { () async throws(APIError) in try await api.allPages(.listClients, ClientsListInput(includeArchived: true, booked: true)) }
            async let settings = attempt { () async throws(APIError) in try await api.run(.getCoachSettings, NoInput()) }
            async let waiting = attempt { () async throws(APIError) in try await api.run(.listWaitingForLessons, NoInput()) }
            let loaded = try await settings.get()
            let rows = (try? await waiting.get())?.items ?? []
            return Data(clients: try await clients.get(), timeZone: loaded.timezone, hitterOnly: !loaded.offersCoaching, waiting: rows)
        }) { (data: Data, reload) in
            let chips = StudentFamilies.groupChips(data.clients)
            let kinds = StudentFamilies.offeredKinds(data.clients)
            let groups = StudentFamilies.shown(data.clients, filter: filter, groupId: groupId, query: search, kind: kindFilter)
            let shown = groups.flatMap(\.clients)
            let byId = Dictionary(uniqueKeysWithValues: data.clients.map { ($0.playerId, $0) })
            let eligible: Set<String> = Set(selected.compactMap { id -> String? in
                guard let client = byId[id], let userId = client.contactUserId else { return nil }
                return userId
            })
            EPPageScreen(title: nil, header: {
                EPPageHeader(title: data.hitterOnly ? "Players" : "Students", back: { navigator.pop() })
            }) {
                VStack(spacing: 0) {
                VStack(spacing: 0) {
                    HStack(spacing: 9) {
                    Spacer()
                    Button(selecting ? "Done" : "Select") {
                        selecting.toggle()
                        if !selecting { selected = []; messaging = false }
                    }
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(EP.green)
                    .frame(minWidth: 71, minHeight: 43)
                    .background(EP.white, in: Capsule())
                    .overlay(Capsule().strokeBorder(EP.hairline, lineWidth: 1))
                    .accessibilityIdentifier("students.select")
                    NavigationLink(value: AppLink.invite) { Text("Invite to Vamoverse").lineLimit(1).padding(.horizontal, 12) }
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(EP.green)
                        .frame(minWidth: 70, minHeight: 43)
                        .background(EP.white, in: Capsule())
                        .overlay(Capsule().strokeBorder(EP.hairline, lineWidth: 1))
                        .accessibilityIdentifier("students.invite")
                }
                .padding(.horizontal, 17)
                .padding(.top, 12)
                searchField(hitter: data.hitterOnly)
                chipBar(chips, kinds: kinds)
                Color.clear.frame(height: 0)
                    .background(GeometryReader { anchor in
                        Color.clear.preference(key: MoreCardTopKey.self, value: anchor.frame(in: .named("roster")).maxY)
                    })
                }
                .zIndex(1)
                List {
                if !data.waiting.isEmpty {
                    Section {
                        ForEach(data.waiting) { row in WaitingLessonRowView(row: row, reload: reload) }
                    } header: { SageCopy {
                        Text(data.hitterOnly ? "Waiting for a session" : "Waiting for a lesson").font(.subheadline.weight(.bold)).foregroundStyle(EP.ink).textCase(nil).accessibilityIdentifier("students.waiting")
                    } }
                }
                if selecting, selected.count > eligible.count {
                    Text("Some selected can't be messaged yet.").font(.footnote).foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("students.ineligible")
                }
                if shown.isEmpty {
                    Text(data.clients.isEmpty ? (data.hitterOnly ? "No players yet." : "No students yet.") : "No matches.").foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("students.empty")
                }
                ForEach(groups) { group in
                    Section {
                        ForEach(Array(group.clients.enumerated()), id: \.element.playerId) { index, client in ClientRow(client: client, timeZone: data.timeZone, hitting: data.hitterOnly, selecting: selecting, chosen: selected.contains(client.playerId), last: index == group.clients.count - 1) { toggle(client.playerId) } }
                    } header: { SageCopy {
                        if let header = group.header {
                            Text(header).font(.subheadline.weight(.bold)).foregroundStyle(EP.ink).textCase(nil).accessibilityIdentifier("students.family")
                        }
                    } }
                }
                if !selecting {
                    NavigationLink(value: AppLink.importContacts) {
                        HStack {
                            Image(systemName: "person.2").font(.footnote.weight(.semibold)).foregroundStyle(EP.ink).accessibilityHidden(true)
                            Text("Import contacts").font(.subheadline.weight(.semibold)).foregroundStyle(EP.ink)
                            Spacer(minLength: 8)
                        }
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .listRowSeparator(.hidden)
                    .accessibilityIdentifier("students.import")
                }
            }
            .listStyle(.plain)
            .refreshable { await reload() }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if selecting, !eligible.isEmpty {
                    Button("Message (\(eligible.count))") { messaging = true }
                        .buttonStyle(EPButtonStyle(role: .primary))
                        .padding(.horizontal, 16).padding(.vertical, 8)
                        .background(.bar)
                        .accessibilityIdentifier("students.message")
                }
            }
            .navigationDestination(isPresented: $messaging) {
                NewGroupScreen(scope: NewGroupScope.live(userId: session.account?.userId, signInGeneration: session.signInGeneration, confirmedGeneration: session.confirmedGeneration),
                               fixedUserIds: eligible,
                               opened: { threadId in messaging = false; navigator.open(.conversation(id: threadId), isProvider: session.account?.isProvider ?? false) },
                               cancelled: { messaging = false })
                    .sagePush()
            }
                }
                .coordinateSpace(name: "roster")
                .onPreferenceChange(MoreCardTopKey.self) { moreCardTop = $0 }
                .overlay {
                    if moreOpen {
                        VStack(spacing: 0) {
                            Spacer().frame(height: moreCardTop)
                            HStack(spacing: 0) {
                                Spacer().frame(width: 160)
                                VStack(spacing: 0) {
                                    ForEach(Array(chips), id: \.id) { extra in
                                        Button { filter = .all; groupId = extra.id; kindFilter = nil; moreOpen = false } label: {
                                            HStack(spacing: 8) {
                                                Text(extra.title).font(.subheadline).foregroundStyle(EP.ink)
                                                Spacer(minLength: 8)
                                                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(SagePaint.secondaryText).accessibilityHidden(true)
                                            }
                                            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                                            .padding(.horizontal, 12)
                                            .contentShape(Rectangle())
                                        }
                                        .buttonStyle(.plain)
                                        .accessibilityIdentifier("students.more.\(extra.id)")
                                    }
                                    Button { filter = .lapsed; groupId = nil; kindFilter = nil; moreOpen = false } label: {
                                        HStack(spacing: 8) {
                                            Text(StudentFamilies.Filter.lapsed.label).font(.subheadline).foregroundStyle(EP.ink)
                                            Spacer(minLength: 8)
                                            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(SagePaint.secondaryText).accessibilityHidden(true)
                                        }
                                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                                        .padding(.horizontal, 12)
                                        .contentShape(Rectangle())
                                    }
                                    .buttonStyle(.plain)
                                    .accessibilityIdentifier("students.filter.lapsed")
                                }
                                .frame(width: 169)
                                .background(EP.white, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1))
                                Spacer(minLength: 0)
                            }
                            Spacer()
                        }
                    }
                }
            }
        }
        .onChange(of: session.signInGeneration) { _, _ in search = "" }
    }

    private func toggle(_ playerId: String) {
        if selected.contains(playerId) { selected.remove(playerId) } else { selected.insert(playerId) }
    }
}

struct InviteScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    struct Data: Sendable {
        let page: InvitePage
        let settings: ProviderSettings
    }

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            Data(page: try await session.api.run(.getInvitePage, NoInput()), settings: try await session.api.run(.getCoachSettings, NoInput()))
        }) { data, reload in
            EPPageScreen(title: nil, header: {
                EPPageHeader(title: "Invite to Vamoverse", back: { navigator.pop() })
            }) {
                InviteContent(data: data, reload: reload)
            }
        }
    }
}

private struct InviteContent: View {
    let data: InviteScreen.Data
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var composing: Compose?
    @State private var phoneName = ""
    @State private var phone = ""
    @State private var phoneBoxFocused = false
    @State private var sendingPhone = false
    @State private var phoneError: String?
    @State private var resending: String?

    var body: some View {
        let url = URL(string: data.page.inviteUrl) ?? session.api.baseURL.appending(path: "p/\(data.settings.slug)")
        List {
            Section {
                Text(url.absoluteString).font(.subheadline).textSelection(.enabled).accessibilityIdentifier("invite.link")
                HStack {
                    ShareLink(item: url, subject: Text("Book with \(data.settings.displayName)")) {
                        Label("Share", systemImage: "square.and.arrow.up").frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .buttonStyle(EPProminent())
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
            } footer: { SageCopy {
                Text("Anyone who joins with this link or QR is added to your client list.")
            } }

            Section {
                FormField("Phone number", text: $phone, keyboard: .phonePad, contentType: .telephoneNumber, identifier: "invite.phone.number", tapFocus: $phoneBoxFocused)
                if let phoneError { Text(phoneError).font(.caption).foregroundStyle(SagePaint.error).accessibilityIdentifier("invite.phone.error") }
                FormField("Name (optional)", text: $phoneName, contentType: .name, capitalization: .words, identifier: "invite.phone.name")
                Button(sendingPhone ? "Saving…" : "Send") { endEditingThen { Task { await invitePhone() } } }
                    .frame(minHeight: 44)
                    .disabled(sendingPhone || phone.filter(\.isNumber).count < 10)
                    .transaction { $0.animation = nil }
                    .accessibilityIdentifier("invite.phone.send")
            } header: { SageCopy {
                Text("Invite by phone")
            } } footer: { SageCopy {
                Text("They get a text with your invite link and show under Not joined yet.")
            } }

            if !data.page.pending.isEmpty {
                Section {
                    ForEach(data.page.pending) { invite in inviteRow(invite) }
                } header: { SageCopy {
                    Text("Not joined yet")
                } }
            }

        }
        .refreshable { await reload() }
        .onChange(of: phone) { _, _ in phoneError = nil }
        .sheet(item: $composing) { compose in
            ComposeSheet(compose: compose).ignoresSafeArea()
        }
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
            if !facts.isEmpty { Text(facts.joined(separator: " · ")).font(.caption).foregroundStyle(SagePaint.secondaryText) }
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
                Button(role: .destructive) { Task { await remove(invite) } } label: { Text("Remove").foregroundStyle(SagePaint.destructive).frame(minWidth: 44, minHeight: 44) }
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
        if let sent = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.textInvites, TextInvitesInput(people: [person])) }) {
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
            let sent = try await session.api.run(.textInvites, input)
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
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.removeClientInvite, InviteIdInput(inviteId: invite.id)) }) != nil {
            await reload()
        }
    }
}

private struct MoreCardTopKey: PreferenceKey {
    static let defaultValue: CGFloat = 400
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = nextValue() }
}

private extension View {
    @ViewBuilder
    func hideSystemLinkIndicator() -> some View {
        if #available(iOS 18.4, *) {
            self.navigationLinkIndicatorVisibility(.hidden)
        } else {
            self
        }
    }
}

private struct WaitingLessonRowView: View {
    let row: WaitingLessonRow
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var busy = false
    @State private var asking: LessonCard? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 12) {
                Avatar(name: row.name, photoUrl: row.photoUrl, size: 36)
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(row.name) #\(row.position) on your waitlist").font(.subheadline.weight(.semibold)).lineLimit(1)
                    if let sub = row.sub, !sub.isEmpty {
                        Text(sub).font(.caption).foregroundStyle(SagePaint.secondaryText).lineLimit(1)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            HStack(spacing: 8) {
                Button("Pick a time") { Task { await pick() } }
                    .buttonStyle(EPProminent())
                    .disabled(busy)
                    .accessibilityIdentifier("students.waiting.pick.\(row.requestId)")
                Button { Task { await askRemove() } } label: {
                    Text("Remove").font(.subheadline.weight(.semibold))
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                }
                    .buttonStyle(.plain)
                    .foregroundStyle(EP.red)
                    .disabled(busy)
                    .accessibilityIdentifier("students.waiting.remove.\(row.requestId)")
            }
        }
        .listRowSeparator(.hidden)
        .fullScreenCover(isPresented: Binding(get: { asking != nil }, set: { if !$0 { asking = nil } })) {
            if let card = asking {
                MoveOverlay {
                    let question = LessonCardShown.removeQuestion(card: card)
                    MoveQuestionBox(title: question.title, titleId: "students.waiting.remove.title") {
                        Text(question.detail).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        MoveBoxButton(title: "Remove", style: .red) { Task { await runRemove(card: card) } }
                            .accessibilityIdentifier("students.waiting.remove.confirm")
                        MoveBoxButton(title: "Back", style: .green) { asking = nil }
                            .accessibilityIdentifier("students.waiting.remove.back")
                    }
                }
            }
        }
    }

    private func pick() async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        do throws(APIError) {
            let card: LessonCard = try await session.api.run(.getCoachLessonRequest, JoinRequestInput(requestId: row.requestId))
            navigator.open(.newLesson(player: card.player.playerId, kind: card.kind == "hitting" ? "hitting" : "private", request: card.requestId), isProvider: true)
        } catch {
            session.handle(error)
            toasts.error(error)
        }
    }

    private func askRemove() async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        do throws(APIError) {
            asking = try await session.api.run(.getCoachLessonRequest, JoinRequestInput(requestId: row.requestId))
        } catch {
            session.handle(error)
            toasts.error(error)
        }
    }

    private func runRemove(card: LessonCard) async {
        asking = nil
        guard !busy else { return }
        busy = true
        defer { busy = false }
        do throws(APIError) {
            _ = try await LessonTransport.remove(api: session.api, card: card)
            session.dataChanged()
            await reload()
        } catch {
            session.handle(error)
            toasts.error(error)
            await reload()
        }
    }
}

private struct ClientRow: View {
    let client: Client
    let timeZone: String
    var hitting = false
    var selecting = false
    var chosen = false
    var last = false
    var toggle: () -> Void = {}
    @Environment(Navigator.self) private var navigator
    @Environment(SessionStore.self) private var session

    var body: some View {
        if selecting {
            Button { toggle() } label: { content }
                .buttonStyle(.plain)
                .listRowSeparator(.hidden)
                .accessibilityAddTraits(chosen ? .isSelected : [])
                .accessibilityIdentifier("student.select.\(client.playerId)")
        } else {
            NavigationLink(value: AppLink.student(id: client.playerId)) { content }
                .buttonStyle(.plain)
                .hideSystemLinkIndicator()
                .listRowSeparator(.hidden)
                .accessibilityAddTraits(.isLink)
                .accessibilityIdentifier("student.\(client.playerName)")
        }
    }

    private var content: some View {
        VStack(spacing: 0) {
            HStack(spacing: 12) {
            if selecting {
                Image(systemName: chosen ? "checkmark.square.fill" : "square")
                    .font(.title3)
                    .foregroundStyle(chosen ? Color.accentColor : Color.secondary)
                    .accessibilityHidden(true)
            }
            StudentRowAvatar(name: client.playerName, photoUrl: client.photoUrl)
            VStack(alignment: .leading, spacing: 2) {
                Text(client.playerName).font(.subheadline.weight(.bold)).lineLimit(1)
                if let fact = StudentFamilies.scheduleLine(client, timeZone: timeZone, hitting: hitting) ?? StudentFact.text(client, timeZone: timeZone) {
                    Text(fact).font(.caption).foregroundStyle(SagePaint.secondaryText).lineLimit(1)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if !selecting {
                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(EP.ink).accessibilityHidden(true)
            }
        }
        .frame(minHeight: 44)
        if !last { EPCardDivider().padding(.horizontal, 8) }
        }
    }
}

private struct StudentRowAvatar: View {
    let name: String
    let photoUrl: String?

    var body: some View {
        if photoUrl == nil {
            ZStack {
                Circle().fill(EP.tintMint)
                Image(systemName: "person.fill").font(.system(size: 15, weight: .semibold)).foregroundStyle(EP.green)
            }
            .frame(width: 30, height: 30).accessibilityHidden(true)
        } else {
            Avatar(name: name, photoUrl: photoUrl, size: 30)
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
