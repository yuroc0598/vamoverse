import SwiftUI
import VamoKit

enum SaveLine: Equatable {
    case idle
    case saving
    case saved
    case unconfirmed(String)
    case failed(String)
}

@MainActor
final class ReadSerial {    private(set) var value = 0

    nonisolated init() {}

    func next() -> Int {
        value += 1
        return value
    }
}

struct YouPayData: Sendable {
    let card: MyPayments.Card?
    let receipts: [MyPayments.Receipt]?
    let payments: [PaymentRecord]
}

func loadPayments(_ api: APIClient) async throws(APIError) -> YouPayData {
    var receipts: [MyPayments.Receipt]?
    var payments: [PaymentRecord] = []
    var card: MyPayments.Card?
    var cursor: String?
    repeat {
        let page: PaymentsPage = try await api.run(.listPayments, PaymentsQuery(cursor: cursor))
        if let rows = page.receipts { receipts = (receipts ?? []) + rows }
        payments += page.payments
        if card == nil { card = page.card }
        cursor = page.nextCursor
    } while cursor != nil
    return YouPayData(card: card, receipts: receipts, payments: payments)
}

struct SaveLineText: View {
    let line: SaveLine
    var identifier: String

    var body: some View {
        switch line {
        case .idle:
            EmptyView()
        case .saving:
            Text("Saving…").font(.caption).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier(identifier + ".saving")
        case .saved:
            Text("Saved").font(.caption).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier(identifier + ".saved")
        case .unconfirmed(let message):
            Text(message).font(.caption).foregroundStyle(SagePaint.attention).accessibilityIdentifier(identifier + ".unconfirmed")
        case .failed(let message):
            Text(message).font(.caption).foregroundStyle(SagePaint.error).accessibilityIdentifier(identifier + ".error")
        }
    }
}

struct ProfileScreen: View {
    let account: Account
    @Environment(SessionStore.self) private var session
    @State private var reads = ReadSerial()

    struct Data: Sendable {
        let details: AccountDetails
        let me: Player?
        let hasChildren: Bool
        let serial: Int
    }

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            let serial = reads.next()
            let family: [Player] = try await session.api.allPages(.listPlayers, NoInput())
            let details = try await session.api.run(.getAccount, NoInput())
            return Data(details: details, me: family.first { $0.id == account.playerId }, hasChildren: family.contains { $0.isJunior }, serial: serial)
        }, reloadsOnDataChange: false) { data, reload in
            ProfileForm(account: account, data: data, reads: reads, reload: reload)
        }
    }
}

struct RatingRoute: View {
    let account: Account
    @Environment(SessionStore.self) private var session

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            let players: [Player] = try await session.api.allPages(.listPlayers, NoInput())
            return players.first { $0.id == account.playerId }
        }, reloadsOnDataChange: false) { me, reload in
            if let me {
                RatingScreen(player: me, reload: reload)
            } else {
                ContentUnavailableView("Something went wrong", systemImage: "exclamationmark.triangle")
            }
        }
    }
}

struct RatingScreen: View {
    let player: Player
    let reload: @MainActor () async -> Void
    let close: (@MainActor () -> Void)?
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(Toasts.self) private var toasts
    @State private var text: String
    @State private var line: SaveLine = .idle
    private let initialText: String
    private let initialKind: RatingKind

    init(player: Player, reload: @escaping @MainActor () async -> Void, close: (@MainActor () -> Void)? = nil) {
        self.player = player
        self.reload = reload
        self.close = close
        let shown = Self.display(player)
        _text = State(initialValue: shown.text)
        initialText = shown.text
        initialKind = shown.kind
    }

    enum RatingKind {
        case utr, ntrp

        var tag: String { self == .utr ? "UTR" : "NTRP" }
    }

    static func number(_ value: Double) -> String {
        value == value.rounded() ? String(Int(value)) : String(value)
    }

    static func numberOrEmpty(_ value: Double?) -> String {
        value.map(number) ?? ""
    }

    static func display(_ player: Player) -> (kind: RatingKind, text: String) {
        if let value = player.utrSingles { return (.utr, "UTR \(number(value))") }
        if let value = player.ntrp { return (.ntrp, "NTRP \(number(value))") }
        return (.utr, "")
    }

    static func parse(_ raw: String, fallback: RatingKind) -> (RatingKind, Double?)? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return (fallback, nil) }
        var kind = fallback
        var body = trimmed
        let upper = trimmed.uppercased()
        if upper.hasPrefix("UTR") { kind = .utr; body = String(trimmed.dropFirst(3)) }
        else if upper.hasPrefix("NTRP") { kind = .ntrp; body = String(trimmed.dropFirst(4)) }
        guard let value = Double(body.trimmingCharacters(in: .whitespaces)) else { return nil }
        return (kind, value)
    }

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: "Rating", back: { if let close { close() } else { navigator.pop() } })
        }) {
            List {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Rating").font(.subheadline.weight(.semibold)).epText(.primary).accessibilityHidden(true)
                    EPFieldBox(focused: false) {
                        KeypadField(label: "Rating", text: $text, alignment: .natural, keyboard: .decimalPad,
                                    identifier: "profile.rating", onEnd: { save() })
                            .frame(minHeight: 44)
                    }
                    ProfileSaveLine(line: line, identifier: "profile.rating")
                }
                .padding(.top, 36)
                .padding(.bottom, 12)
                .epRow()
                .listRowSeparator(.hidden)
            }
        }
        .navigationBarBackButtonHidden(true)
        .toolbar(.hidden, for: .navigationBar)
        .onDisappear { save() }
    }

    private func save() {
        if text == initialText { return }
        guard let (kind, value) = Self.parse(text, fallback: initialKind) else {
            line = .failed("Enter a rating like UTR 9.4.")
            return
        }
        let digits = value.map(Self.number) ?? ""
        var ntrp = Self.numberOrEmpty(player.ntrp)
        var utrSingles = Self.numberOrEmpty(player.utrSingles)
        switch kind {
        case .utr: utrSingles = digits
        case .ntrp: ntrp = digits
        }
        let input = UpdatePlayerInput(playerId: player.id, displayName: player.displayName, birthDate: player.birthDate, gender: player.gender,
                                      ntrp: ntrp, utrSingles: utrSingles, utrDoubles: Self.numberOrEmpty(player.utrDoubles),
                                      wtn: Self.numberOrEmpty(player.wtn), utrProfileId: player.utrProfileId, tier: player.tier)
        Task {
            line = .saving
            let done: Player? = await perform(session, toasts, onError: { error in line = .failed(error.plainMessage) }, refresh: false, {
                () async throws(APIError) in try await session.api.run(.updatePlayer, input)
            })
            if done != nil {
                line = .saved
                await reload()
            }
        }
    }
}

private struct ProfileForm: View {
    enum Field: Hashable, CaseIterable {
        case name, username, city, email

        var key: String {
            switch self {
            case .name: "name"
            case .username: "username"
            case .city: "city"
            case .email: "email"
            }
        }

        var title: String {
            switch self {
            case .name: "Name"
            case .username: "Username"
            case .city: "City"
            case .email: "Email"
            }
        }
    }

    private enum Plan {
        case none
        case invalid(String)
        case send(String, AccountPatchInput)
    }

    let account: Account
    let data: ProfileScreen.Data
    let reads: ReadSerial
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @State private var gate = ReadGate<Field>()
    @State private var drafts: [Field: String] = [:]
    @State private var autosaves: [Field: TextAutosave] = [:]
    @State private var lines: [Field: SaveLine] = [:]
    @State private var indexShown = true
    @State private var leafShown = false
    @State private var filled = false
    @State private var open: Field?
    @State private var ratingShown = false
    @State private var mobile: ChangeMobileModel?
    @State private var mobileShown = false
    @State private var scope: String?
    @State private var focused: Field?
    @State private var aboutShown = false

    private var details: AccountDetails { data.details }
    private var visible: Bool { indexShown || leafShown }

    private func draft(_ field: Field) -> Binding<String> {
        Binding(get: { drafts[field] ?? "" }, set: { drafts[field] = $0 })
    }

    private func ratingValue(_ player: Player) -> String? {
        func digits(_ value: Double) -> String { value == value.rounded() ? String(Int(value)) : String(value) }
        if let value = player.utrSingles { return "UTR \(digits(value))" }
        if let value = player.ntrp { return "NTRP \(digits(value))" }
        return VamoFormat.levelSummary(ratings: player.ratings, tier: player.tier)
    }

    private func mobileLine(phone: String?, text: String) -> String {
        guard let phone, phone.hasPrefix("+1"), !text.hasPrefix("+") else { return text }
        return "+1 \(text)"
    }

    private func line(_ field: Field) -> SaveLine { lines[field] ?? .idle }

    private func focus(_ field: Field) -> Binding<Bool> {
        Binding(get: { focused == field }, set: { isFocused in
            if isFocused { focused = field } else if focused == field { focused = nil }
        })
    }

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: "Profile", back: { navigator.pop() })
        }) {
            List {
                HStack {
                    Spacer()
                    PhotoButton(playerId: nil, name: details.displayName, photoUrl: details.photoUrl, size: 96, badge: false, saved: reload)
                    Spacer()
                }
                .epRow()
                .listRowSeparator(.hidden)
                .padding(.top, 20)
                .padding(.bottom, 12)
                fieldRow(.name)
                fieldRow(.username)
                fieldRow(.city)
                if let me = data.me {
                    Button { ratingShown = true } label: {
                        HStack(spacing: 8) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Rating").font(.subheadline.weight(.semibold)).epText(.primary)
                                Text(ratingValue(me) ?? "Not set").font(.footnote).epText(.secondary).lineLimit(2)
                            }
                            Spacer()
                            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).epText(.secondary).accessibilityHidden(true)
                        }
                        .frame(minHeight: 62)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .epRow()
                    .accessibilityIdentifier("profile.rating")
                }
                mobileRow
                fieldRow(.email)
                aboutMeRow
            }
            .refreshable { await reload() }
        }
        .navigationBarBackButtonHidden(true)
        .toolbar(.hidden, for: .navigationBar)
        .onAppear {
            indexShown = true
            guard !filled else { return }
            filled = true
            scope = meScope(session)
            gate = ReadGate(applied: data.serial)
            for field in Field.allCases {
                let value = canonical(field, details)
                drafts[field] = value
                autosaves[field] = TextAutosave(saved: normalized(field, value))
            }
        }
        .onChange(of: data.serial) { _, serial in resync(data.details, serial) }
        .onChange(of: meScope(session)) { _, current in
            open = nil
            closeMobile()
            if current != scope { scope = nil }
        }
        .navigationDestination(item: $open) { fieldLeaf($0) }
        .navigationDestination(isPresented: $ratingShown) { if let me = data.me { RatingScreen(player: me, reload: reload, close: { ratingShown = false }) } }
        .navigationDestination(isPresented: $aboutShown) { AboutMeScreen(initial: details.aboutMe, reload: reload, close: { aboutShown = false }) }
        .navigationDestination(isPresented: Binding(get: { mobileShown }, set: { shown in if !shown { closeMobile() } })) {
            if let mobile { ChangeMobileEntryScreen(model: mobile, complete: { finishMobile() }, leaveToProfile: { finishMobile() }) }
        }
        .onDisappear {
            indexShown = false
            for field in Field.allCases { commit(field) }
        }
    }

    private var aboutMeRow: some View {
        Button { aboutShown = true } label: {
            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(AboutMe.title).font(.subheadline.weight(.semibold)).epText(.primary)
                    Text(AboutMe.summary(details.aboutMe)).font(.footnote).epText(.secondary).lineLimit(1)
                }
                Spacer()
                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).epText(.secondary).accessibilityHidden(true)
            }
            .frame(minHeight: 62)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .epRow()
        .accessibilityIdentifier("profile.row.aboutMe")
    }

    private func shown(_ field: Field) -> String {
        let value = autosaves[field]?.saved ?? normalized(field, canonical(field, details))
        return value.isEmpty ? "Not set" : value
    }

    private func staticRow(_ title: String, _ value: String) -> some View {
        HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.subheadline.weight(.semibold)).epText(.primary)
                Text(value).font(.footnote).epText(.secondary).lineLimit(1)
            }
            Spacer()
        }
        .frame(minHeight: 62)
        .epRow()
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder private var mobileRow: some View {
        let value = details.phoneText ?? details.phone ?? ""
        let shown = mobileLine(phone: details.phone, text: value)
        if let phone = details.phone, !phone.isEmpty {
            Button { openMobile(phone: phone, text: value) } label: {
                HStack(spacing: 8) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(ChangeMobileCopy.profileRow).font(.subheadline.weight(.semibold)).epText(.primary)
                        Text(shown).font(.footnote).epText(.secondary).lineLimit(1)
                    }
                    Spacer()
                    Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).epText(.secondary).accessibilityHidden(true)
                }
                .frame(minHeight: 62)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .epRow()
            .accessibilityIdentifier("account.phone")
        } else {
            staticRow(ChangeMobileCopy.profileRow, shown)
                .accessibilityIdentifier("account.phone")
        }
    }

    private func openMobile(phone: String, text: String) {
        // Opens only on a live, non-nil scope that is the one this Profile was built for.
        guard let viewer = meScope(session), viewer == scope else { return }
        let userId = account.userId
        let store = session
        mobile = ChangeMobileModel(api: session.api, currentPhone: phone, currentUserId: userId, currentText: text, hasPassword: account.hasPassword ?? true,
                                   sameViewer: { [weak store] in store.flatMap { meScope($0) } == viewer })
        mobileShown = true
    }

    private func closeMobile() {
        mobileShown = false
        mobile?.engine.depart()
        mobile = nil
    }

    /// A confirmed change (or Check Profile after "changed elsewhere"): back to the same Profile, then re-read the account and the page.
    private func finishMobile() {
        closeMobile()
        Task {
            await session.reload()
            await reload()
        }
    }

    private func fieldRow(_ field: Field) -> some View {
        Button { open = field } label: {
            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(field.title).font(.subheadline.weight(.semibold)).epText(.primary)
                    Text(shown(field)).font(.footnote).epText(.secondary).lineLimit(1)
                }
                Spacer()
                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).epText(.secondary).accessibilityHidden(true)
            }
            .frame(minHeight: 62)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .epRow()
        .accessibilityIdentifier("profile.row.\(field.key)")
    }

    private func fieldLeaf(_ field: Field) -> some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: field.title, back: { open = nil })
        }) {
            List {
                VStack(alignment: .leading, spacing: 8) {
                    Text(field.title).font(.subheadline.weight(.semibold)).epText(.primary).accessibilityHidden(true)
                    fieldEditor(field)
                    ProfileSaveLine(line: line(field), identifier: "profile.\(field.key)")
                }
                .padding(.top, 36)
                .padding(.bottom, 12)
                .epRow()
                .listRowSeparator(.hidden)
            }
        }
        .navigationBarBackButtonHidden(true)
        .toolbar(.hidden, for: .navigationBar)
        .onAppear { leafShown = true }
        .onDisappear {
            leafShown = false
            focused = nil
            commit(field)
        }
    }

    @ViewBuilder private func fieldEditor(_ field: Field) -> some View {
        EPFieldBox(focused: focused == field) {
            switch field {
            case .name:
                KeypadField(label: "Name", placeholder: "", text: draft(.name), alignment: .natural, keyboard: .default, contentType: .name,
                            capitalization: .words, identifier: "profile.name", onEnd: { commit(.name) }, isFocused: focus(.name))
            case .username:
                KeypadField(label: "Username", placeholder: details.username, text: draft(.username), alignment: .natural, keyboard: .asciiCapable,
                            capitalization: .none, autocorrect: false, identifier: "profile.username", onEnd: { commit(.username) }, format: { $0.lowercased() }, isFocused: focus(.username))
                    .frame(minHeight: 44)
            case .city:
                KeypadField(label: "City", placeholder: "", text: draft(.city), alignment: .natural, keyboard: .default, contentType: .addressCity,
                            capitalization: .words, identifier: "profile.city", onEnd: { commit(.city) }, isFocused: focus(.city))
            case .email:
                KeypadField(label: "Email", placeholder: "", text: draft(.email), alignment: .natural, keyboard: .emailAddress, contentType: .emailAddress,
                            capitalization: .none, autocorrect: false, identifier: "profile.email", onEnd: { commit(.email) }, isFocused: focus(.email))
            }
        }
    }

    private func canonical(_ field: Field, _ details: AccountDetails) -> String {
        switch field {
        case .name: details.displayName
        case .username: details.username
        case .city: details.city ?? ""
        case .email: details.email ?? ""
        }
    }

    private func normalized(_ field: Field, _ text: String) -> String {
        switch field {
        case .name: AccountFields.normalizedName(text)
        case .username: AccountFields.normalizedUsername(text)
        case .city: AccountFields.normalizedCity(text)
        case .email: AccountFields.normalizedEmail(text)
        }
    }

    private func plan(_ field: Field) -> Plan {
        let draft = drafts[field] ?? ""
        let saved = autosaves[field]?.saved ?? ""
        switch field {
        case .name:
            switch AccountFields.name(draft, saved: saved) {
            case .unchanged: return .none
            case .invalid(let message): return .invalid(message)
            case .save(let value): return .send(value, AccountPatchInput(displayName: value))
            }
        case .username:
            switch AccountFields.username(draft, saved: saved) {
            case .unchanged: return .none
            case .invalid(let message): return .invalid(message)
            case .save(let value): return .send(value, AccountPatchInput(username: value))
            }
        case .city:
            switch AccountFields.city(draft, saved: saved.isEmpty ? nil : saved) {
            case .unchanged: return .none
            case .invalid(let message): return .invalid(message)
            case .save(.set(let value)): return .send(value, AccountPatchInput(city: .set(value)))
            case .save(let change): return .send("", AccountPatchInput(city: change))
            }
        case .email:
            switch AccountFields.email(draft, saved: saved.isEmpty ? nil : saved) {
            case .unchanged: return .none
            case .invalid(let message): return .invalid(message)
            case .save(.set(let value)): return .send(value, AccountPatchInput(email: .set(value)))
            case .save(let change): return .send("", change == .clear ? AccountFields.emailClearPatch(notifyEmail: details.notifyEmail) : AccountPatchInput(email: change))
            }
        }
    }

    private func commit(_ field: Field) {
        let viewer = scope
        guard SaveEffects.maySend(startedFor: viewer, current: meScope(session)), var state = autosaves[field] else { return }
        switch plan(field) {
        case .none:
            if case .failed = line(field) { lines[field] = nil }
        case .invalid(let message):
            lines[field] = .failed(message)
        case .send(let value, let patch):
            guard let send = state.begin(value) else { return }
            autosaves[field] = state
            lines[field] = .saving
            Task { await write(field, send, patch, viewer) }
        }
    }

    private func owns(_ viewer: String?) -> Bool {
        SaveEffects.mayComplete(startedFor: viewer, current: meScope(session))
    }

    private func write(_ field: Field, _ send: TextAutosave.Send, _ patch: AccountPatchInput, _ viewer: String?) async {
        guard SaveEffects.maySend(startedFor: viewer, current: meScope(session)) else {
            autosaves[field]?.reject(send.token)
            lines[field] = nil
            return
        }
        var failure: APIError?
        do throws(APIError) { _ = try await session.api.run(.updateAccount, patch) } catch { failure = error }
        gate.settle(field, issued: reads.value)
        guard owns(viewer) else { return }
        if let failure {
            if failure.isSuperseded {
                autosaves[field]?.reject(send.token)
                lines[field] = nil
            } else if AccountFields.outcomeUncertain(failure) {
                await reconcile(field, send, viewer)
            } else {
                autosaves[field]?.reject(send.token)
                restoreIfRejected(field, submitted: send.value)
                lines[field] = .failed(failure.plainMessage)
                if SaveEffects.mayHandle(startedFor: viewer, current: meScope(session), visible: visible) { session.handle(failure) }
            }
        } else {
            accept(field, send)
            session.dataChanged()
            await session.refreshAccount()
            guard owns(viewer) else { return }
            await reload()
        }
        guard owns(viewer) else { return }
        commit(field)
    }

    private func accept(_ field: Field, _ send: TextAutosave.Send) {
        autosaves[field]?.acknowledge(send.token, canonical: send.value)
        if normalized(field, drafts[field] ?? "") == send.value { drafts[field] = send.value }
        lines[field] = .saved
    }

    private func restoreIfRejected(_ field: Field, submitted: String) {
        if normalized(field, drafts[field] ?? "") == submitted { drafts[field] = autosaves[field]?.saved ?? "" }
    }

    private func reconcile(_ field: Field, _ send: TextAutosave.Send, _ viewer: String?) async {
        var fresh: AccountDetails?
        do throws(APIError) { fresh = try await session.api.run(.getAccount, NoInput()) } catch {}
        guard owns(viewer) else { return }
        guard let fresh else {
            autosaves[field]?.leaveUnconfirmed(send.token)
            lines[field] = .unconfirmed(AccountFields.notConfirmed)
            return
        }
        let now = normalized(field, canonical(field, fresh))
        if now == send.value {
            accept(field, send)
        } else {
            autosaves[field]?.reject(send.token)
            autosaves[field]?.adopt(now)
            restoreIfRejected(field, submitted: send.value)
            lines[field] = .failed(AccountFields.notSaved)
        }
        session.dataChanged()
        await session.refreshAccount()
    }

    private func resync(_ fresh: AccountDetails, _ serial: Int) {
        guard gate.admit(serial) else { return }
        for field in Field.allCases {
            guard var state = autosaves[field] else { continue }
            let effect = state.apply(read: normalized(field, canonical(field, fresh)), draft: normalized(field, drafts[field] ?? ""), allowed: gate.mayApply(serial, to: field))
            autosaves[field] = state
            if let replacement = effect.replaceDraft { drafts[field] = replacement }
            switch effect.note {
            case .keep: break
            case .clear: lines[field] = nil
            case .saved: lines[field] = .saved
            case .notSaved: lines[field] = .failed(AccountFields.notSaved)
            }
        }
    }
}

private struct ProfileSaveLine: View {
    let line: SaveLine
    let identifier: String

    var body: some View {
        switch line {
        case .idle:
            EmptyView()
        case .saving:
            Text("Saving…").font(.caption).epText(.secondary).accessibilityIdentifier(identifier + ".saving")
        case .saved:
            Text("Saved").font(.caption).epText(.secondary).accessibilityIdentifier(identifier + ".saved")
        case .unconfirmed(let message):
            Text(message).font(.caption).epText(.primary).accessibilityIdentifier(identifier + ".unconfirmed")
        case .failed(let message):
            Text(message).font(.caption).epText(.destructive).accessibilityIdentifier(identifier + ".error")
        }
    }
}

struct NotificationsSettingsScreen: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(SessionStore.self) private var session
    @State private var reads = ReadSerial()

    struct Read: Sendable {
        let details: AccountDetails
        let serial: Int
    }

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: "Notifications", back: { dismiss() })
        }) {
            Loaded(load: { () async throws(APIError) in
                let serial = reads.next()
                let details = try await session.api.run(.getAccount, NoInput())
                return Read(details: details, serial: serial)
            }, reloadsOnDataChange: false) { read, reload in
                NotificationSwitches(read: read, reads: reads, reload: reload)
            }
        }
    }
}

private struct NotificationSwitches: View {
    enum Channel: Hashable, CaseIterable {
        case email, sms, push
    }

    let read: NotificationsSettingsScreen.Read
    let reads: ReadSerial
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(PushCenter.self) private var pushCenter
    @Environment(Toasts.self) private var toasts
    @State private var gate: ReadGate<Channel>
    @State private var choices: [Channel: OptimisticChoice<Bool>]
    @State private var lines: [Channel: SaveLine] = [:]
    @State private var visible = true
    @State private var preferences = NotificationPreferencesStore()

    private var details: AccountDetails { read.details }

    init(read: NotificationsSettingsScreen.Read, reads: ReadSerial, reload: @escaping @MainActor () async -> Void) {
        self.read = read
        self.reads = reads
        _gate = State(initialValue: ReadGate(applied: read.serial))
        let details = read.details
        self.reload = reload
        _choices = State(initialValue: [.email: OptimisticChoice(confirmed: details.notifyEmail), .sms: OptimisticChoice(confirmed: details.notifySms), .push: OptimisticChoice(confirmed: details.notifyPush)])
    }

    private func line(_ channel: Channel) -> SaveLine { lines[channel] ?? .idle }
    private func saving(_ channel: Channel) -> Bool { choices[channel]?.isSaving ?? false }
    private func shown(_ channel: Channel) -> Bool { choices[channel]?.shown ?? false }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                VStack(alignment: .leading, spacing: 8) {
                    EPSectionHeading(NotificationPreferenceCopy.deliveryHeading)
                    BorderlessCard {
                        VStack(alignment: .leading, spacing: 4) {
                            EPRowLabel(title: "Email", minHeight: EmeraldPearl.Geometry.cardRowHeight) {
                                Toggle("Email", isOn: binding(.email))
                                    .labelsHidden()
                                    .tint(EP.green)
                                    .toggleStyle(EPToggleStyle(showLabel: false))
                                    .frame(width: 51)
                                    .disabled(saving(.email))
                                    .accessibilityIdentifier("account.notifyEmail")
                            }
                            SaveLineText(line: line(.email), identifier: "account.notifyEmail")
                        }
                        EPCardDivider()
                        VStack(alignment: .leading, spacing: 4) {
                            EPRowLabel(title: "Text message", subtitle: details.phone == nil ? "Sign in with your phone number to get texts." : nil, minHeight: EmeraldPearl.Geometry.cardRowHeight) {
                                Toggle("Text message", isOn: binding(.sms))
                                    .labelsHidden()
                                    .tint(EP.green)
                                    .toggleStyle(EPToggleStyle(showLabel: false))
                                    .frame(width: 51)
                                    .disabled(details.phone == nil || saving(.sms))
                                    .accessibilityIdentifier("account.notifySms")
                            }
                            SaveLineText(line: line(.sms), identifier: "account.notifySms")
                        }
                        EPCardDivider()
                        VStack(alignment: .leading, spacing: 4) {
                            EPRowLabel(title: "Push", subtitle: shown(.push) && pushCenter.status == .denied ? "Notifications are off for Vamoverse in iOS Settings." : nil, minHeight: EmeraldPearl.Geometry.cardRowHeight) {
                                Toggle("Push", isOn: binding(.push))
                                    .labelsHidden()
                                    .tint(EP.green)
                                    .toggleStyle(EPToggleStyle(showLabel: false))
                                    .frame(width: 51)
                                    .disabled(saving(.push))
                                    .accessibilityIdentifier("account.notifyPush")
                            }
                            if shown(.push) && pushCenter.status == .denied {
                                Button("Open iOS Settings") {
                                    if let url = URL(string: UIApplication.openNotificationSettingsURLString) { UIApplication.shared.open(url) }
                                }
                                .font(.caption)
                            }
                            SaveLineText(line: line(.push), identifier: "account.notifyPush")
                        }
                    }
                    .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
                }
                NotificationPreferenceSections(store: preferences)
            }
            .padding(.vertical, 12)
        }
        .task { await preferences.load(session) }
        .onAppear { visible = true }
        .onDisappear { visible = false }
        .onChange(of: read.serial) { _, serial in resync(read.details, serial) }
    }

    private func resync(_ fresh: AccountDetails, _ serial: Int) {
        guard gate.admit(serial) else { return }
        for channel in Channel.allCases {
            guard let resolution = choices[channel]?.sync(current(channel, fresh), allowed: gate.mayApply(serial, to: channel)) else { continue }
            switch resolution {
            case .confirmed: lines[channel] = .saved
            case .rejected: lines[channel] = .failed(AccountFields.notSaved)
            case .none: break
            }
        }
    }

    private func binding(_ channel: Channel) -> Binding<Bool> {
        Binding(get: { shown(channel) }, set: { change(channel, to: $0) })
    }

    private func current(_ channel: Channel, _ details: AccountDetails) -> Bool {
        switch channel {
        case .email: details.notifyEmail
        case .sms: details.notifySms
        case .push: details.notifyPush
        }
    }

    private func change(_ channel: Channel, to value: Bool) {
        guard var choice = choices[channel], !choice.isSaving, choice.shown != value else { return }
        if channel == .email && value && (details.email ?? "").isEmpty {
            lines[.email] = .failed(AccountFields.emailForNotifications)
            return
        }
        let viewer = meScope(session)
        guard SaveEffects.maySend(startedFor: viewer, current: meScope(session)) else {
            lines[channel] = .failed(AccountFields.notSaved)
            toasts.warn(AccountFields.notSaved)
            return
        }
        guard SaveEffects.maySend(startedFor: viewer, current: meScope(session)), let token = choice.begin(value) else { return }
        choices[channel] = choice
        lines[channel] = .saving
        Task { await write(channel, value, token, viewer) }
    }

    private func owns(_ viewer: String?) -> Bool {
        SaveEffects.mayComplete(startedFor: viewer, current: meScope(session))
    }

    private func write(_ channel: Channel, _ value: Bool, _ token: Int, _ viewer: String?) async {
        guard SaveEffects.maySend(startedFor: viewer, current: meScope(session)) else {
            choices[channel]?.discard(token)
            lines[channel] = nil
            return
        }
        let patch: AccountPatchInput
        switch channel {
        case .email: patch = AccountFields.notificationPatch(email: value)
        case .sms: patch = AccountFields.notificationPatch(sms: value)
        case .push: patch = AccountFields.notificationPatch(push: value)
        }
        var failure: APIError?
        do throws(APIError) { _ = try await session.api.run(.updateAccount, patch) } catch { failure = error }
        gate.settle(channel, issued: reads.value)
        guard owns(viewer) else {
            choices[channel]?.discard(token)
            return
        }
        guard let failure else {
            choices[channel]?.finish(token, success: true)
            lines[channel] = .saved
            session.dataChanged()
            await session.refreshAccount()
            guard owns(viewer) else { return }
            await reload()
            guard owns(viewer), visible else { return }
            if channel == .push && value && pushCenter.status == .notDetermined { await pushCenter.requestPermission() }
            return
        }
        if failure.isSuperseded {
            choices[channel]?.discard(token)
            lines[channel] = nil
            return
        }
        if AccountFields.outcomeUncertain(failure) {
            var fresh: AccountDetails?
            do throws(APIError) { fresh = try await session.api.run(.getAccount, NoInput()) } catch {}
            guard owns(viewer) else {
                choices[channel]?.discard(token)
                return
            }
            if let fresh {
                let now = current(channel, fresh)
                choices[channel]?.settle(token, with: now)
                lines[channel] = now == value ? .saved : .failed(AccountFields.notSaved)
                session.dataChanged()
                await session.refreshAccount()
            } else {
                choices[channel]?.markUnconfirmed(token)
                lines[channel] = .unconfirmed(AccountFields.notConfirmed)
            }
            return
        }
        choices[channel]?.discard(token)
        lines[channel] = .failed(failure.plainMessage)
        if SaveEffects.mayHandle(startedFor: viewer, current: meScope(session), visible: visible) { session.handle(failure) }
    }
}

struct DeleteAccountScreen: View {
    @Environment(Navigator.self) private var navigator

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: "Delete account", back: { navigator.pop() })
        }) {
            ScrollView {
                DeleteAccountSection()
                    .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
                    .padding(.top, 13)
            }
            .background(EP.white)
        }
        .navigationBarBackButtonHidden(true)
        .toolbar(.hidden, for: .navigationBar)
    }
}

private struct DeleteAccountSection: View {
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var asking = false
    @State private var typed = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Deleting your account permanently removes your profile and your juniors’ data. Cancel upcoming bookings first.")
                .font(.subheadline)
                .foregroundStyle(EP.text(.primary, on: .white))
            Button(role: .destructive) { typed = ""; asking = true } label: {
                Text("Delete my account")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(SagePaint.destructive)
                    .frame(maxWidth: .infinity, minHeight: EmeraldPearl.Geometry.cardRowHeight)
                    .overlay(RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.cardRadius, style: .continuous).strokeBorder(EP.green, lineWidth: EmeraldPearl.Geometry.hairline))
                    .contentShape(Rectangle())
            }
                .buttonStyle(.plain)
                .accessibilityIdentifier("account.delete")
                .alert("Delete my account?", isPresented: $asking) {
                    TextField("Type DELETE to continue", text: $typed)
                        .textInputAutocapitalization(.characters)
                        .autocorrectionDisabled()
                        .accessibilityIdentifier("account.delete.confirmField")
                    Button("Cancel", role: .cancel) { typed = "" }
                    Button("Delete account", role: .destructive) { Task { await delete() } }
                        .disabled(typed != "DELETE")
                } message: {
                    Text("This permanently deletes your profile and your juniors’ data.")
                }
            SageCopy {
                Text("Payment records are kept for accounting, without your details.")
                    .font(.footnote)
            }
        }
    }

    private func delete() async {
        guard typed == "DELETE" else { return }
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.deleteAccount, DeleteAccountInput(confirm: typed)) }) != nil {
            session.signOut()
        }
    }
}

struct PublicPageEditScreen: View {
    @Environment(SessionStore.self) private var session

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            let settings: ProviderSettings = try await session.api.run(.getCoachSettings, NoInput())
            let courts: [Court] = try await session.api.allPages(.listCourts, NoInput())
            let certifications: [Certification] = try await session.api.allPages(.listCertifications, NoInput())
            return (settings, courts, certifications)
        }, reloadsOnDataChange: false) { data, reload in
            Form {
                BioSection(settings: data.0, reload: reload)
                CourtsSection(courts: data.1, reload: reload)
                if data.0.offersCoaching { CertificationsSection(certifications: data.2, reload: reload) }
            }
            .refreshable { await reload() }
        }
        .navigationTitle("Edit page")
        .navigationBarTitleDisplayMode(.inline)
    }
}

struct CalendarCourtsScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    var body: some View {
        if session.account?.isProvider == true, let scope = checkoutScope(session) {
            EPPageScreen(title: nil, header: {
                EPPageHeader(title: CoachCalendarChrome.courtsTitle, back: { navigator.pop() })
            }) {
                Loaded(load: { () async throws(APIError) in
                    let courts: [Court] = try await session.api.allPages(.listCourts, NoInput())
                    return courts
                }, reloadsOnDataChange: false) { courts, reload in
                    ScrollView {
                        CourtsSection(courts: courts, reload: reload)
                    }
                    .refreshable { await reload() }
                }
            }
            .id(scope)
            .navigationBarBackButtonHidden(true)
            .toolbar(.hidden, for: .navigationBar)
        } else {
            ContentUnavailableView(CoachCalendarChrome.courtsUnavailable, systemImage: "lock")
                .navigationTitle(CoachCalendarChrome.courtsTitle)
                .navigationBarTitleDisplayMode(.inline)
        }
    }
}

private struct BioSection: View {
    let settings: ProviderSettings
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var bio = ""
    @State private var filled = false
    @State private var saving = false

    var body: some View {
        Section {
            FormField("Bio", text: $bio, multiline: true, identifier: "public.bio")
            if bio.trimmingCharacters(in: .whitespacesAndNewlines) != (settings.bio ?? "") {
                Button(saving ? "Saving…" : "Save") { endEditingThen { save() } }
                    .frame(minHeight: 44)
                    .disabled(saving)
                    .transaction { $0.animation = nil }
                    .accessibilityIdentifier("public.saveBio")
            }
        } header: { SageCopy {
            Text("Bio")
        } }
        .onAppear {
            guard !filled else { return }
            filled = true
            bio = settings.bio ?? ""
        }
    }

    private func save() {
        var input = ProviderUpdateInput(settings)
        input.bio = bio.trimmingCharacters(in: .whitespacesAndNewlines)
        saving = true
        Task {
            defer { saving = false }
            if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.updateCoachSettings, input) }) != nil {
                toasts.success("Saved. Your page is updated.")
                await reload()
            }
        }
    }
}

struct BusinessScreen: View {
    let account: Account
    let welcome: Bool
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    var body: some View {
        Group {
            if account.isProvider {
                Loaded(load: { () async throws(APIError) in
                    (try await session.api.run(.getCoachSettings, NoInput()), ())
                }, reloadsOnDataChange: false) { data, reload in
                    Form {
                        if welcome {
                            Text(navigator.resume == nil ? "Welcome! Set your rates and cancellation policy once, then connect payouts to take payments."
                                 : "Welcome! Set your rates and cancellation policy, then save to go back to the page you were on.").foregroundStyle(SagePaint.positive)
                        }
                        Section {
                            let url = session.api.baseURL.appending(path: "p/\(data.0.slug)")
                            Link(url.absoluteString, destination: url).font(.subheadline)
                            ShareLink(item: url) { Label("Share", systemImage: "square.and.arrow.up") }
                        } header: { SageCopy {
                            Text("Your public page")
                        } } footer: { SageCopy {
                            Text("Share this link anywhere: players can book and pay without downloading anything.")
                        } }
                        BusinessForm(settings: data.0, reload: reload, onSaved: welcome ? { @MainActor in saved() } : nil)
                        SafetySection(status: data.0.safetyStatus, reload: reload)
                    }
                    .refreshable { await reload() }
                }
            } else {
                ProviderSetupForm()
            }
        }
        .navigationTitle("Coaching & paid hitting")
    }

    private func saved() {
        if let link = navigator.resume?.link { navigator.pending = link } else { navigator.open(.home, isProvider: true) }
    }
}

private struct ProviderSetupForm: View {
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var coaching = true
    @State private var hitting = false
    @State private var saving = false

    var body: some View {
        Form {
            Section {
                Toggle("I coach tennis", isOn: $coaching)
                Toggle("I’m a paid hitting partner", isOn: $hitting)
                Button("Get started") {
                    saving = true
                    Task {
                        defer { saving = false }
                        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.setUpCoaching, ProviderSetupInput(offersCoaching: coaching, offersHitting: hitting)) }) != nil {
                            toasts.success("You’re set up")
                            await session.reload()
                        }
                    }
                }
                .disabled(saving || (!coaching && !hitting))
            } header: { SageCopy {
                Text("Coach or offer paid hitting")
            } } footer: { SageCopy {
                Text("Run lessons and paid hitting sessions; get paid automatically.")
            } }
        }
    }
}

enum BusinessPart: Hashable {
    case all, prices, cancelRules

    var title: String {
        switch self {
        case .all: "Coaching & paid hitting"
        case .prices: "Prices"
        case .cancelRules: "Cancellation rules"
        }
    }
}

struct BusinessPartScreen: View {
    let part: BusinessPart
    @Environment(SessionStore.self) private var session

    var body: some View {
        Loaded(load: { () async throws(APIError) in try await session.api.run(.getCoachSettings, NoInput()) }, reloadsOnDataChange: false) { settings, reload in
            Form { BusinessForm(settings: settings, reload: reload, part: part) }
        }
        .navigationTitle(part.title)
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct BusinessForm: View {
    let settings: ProviderSettings
    let reload: @MainActor () async -> Void
    var onSaved: (@MainActor () -> Void)? = nil
    var part: BusinessPart = .all
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var form: ProviderUpdateInput?
    @State private var saving = false
    @State private var fieldError: FieldError?
    @State private var rates: [String: String] = [:]

    private static let windows = [0, 12, 24, 48, 72]
    private static let percents = [0, 25, 50, 75, 100]

    var body: some View {
        if let binding = Binding($form) {
            if part == .all {
            Section {
                Toggle("I coach", isOn: binding.offersCoaching)
                Toggle("I offer paid hitting", isOn: binding.offersHitting)
                FormField("Headline", text: binding.headline, prompt: "USPTA pro · adult & junior development")
                FormField("Area", text: binding.homeArea, prompt: "Fremont & San Jose")
                FormField("Profile link", text: binding.slug, hint: "vamoverse.app/p/your-link", capitalization: .none, autocorrect: false)
                Picker("Time zone", selection: binding.timezone) {
                    ForEach(Labels.shared.timeZones, id: \.value) { Text($0.label).tag($0.value) }
                }
            } header: { SageCopy {
                Text("Business settings")
            } } footer: { SageCopy {
                Text("Rates fill in automatically when you add lessons. Policies are shown to players before they book.")
            } }
            }
            if part != .cancelRules {
            Section {
                if binding.wrappedValue.offersCoaching {
                    rate(Labels.shared.offeringRate("private"), "private")
                    rate(Labels.shared.offeringRate("semi_private"), "semi_private")
                    rate(Labels.shared.offeringRate("group"), "group")
                }
                if binding.wrappedValue.offersHitting { rate(Labels.shared.offeringRate("hitting"), "hitting") }
                if part == .prices { saveButton }
            } header: { SageCopy {
                Text("Rates (per player, per lesson)")
            } } footer: { SageCopy {
                if part == .prices { Text("New bookings use these prices.") }
            } }
            }
            if part != .prices {
            Section {
                Picker("Free cancellation until", selection: binding.cancelWindowHours) {
                    ForEach(Self.windows, id: \.self) { Text($0 == 0 ? "Any time before start" : "\($0) hours before").tag($0) }
                }
                Picker("Late cancellation", selection: binding.lateCancelFeePct) {
                    ForEach(Self.percents, id: \.self) { Text($0 == 0 ? "No fee" : "\($0)% of the price").tag($0) }
                }
                Picker("No-show", selection: binding.noShowFeePct) {
                    ForEach(Self.percents, id: \.self) { Text($0 == 0 ? "No fee" : "\($0)% of the price").tag($0) }
                }
                if part == .all { Toggle("Appear in Find (players searching for coaches and hitters)", isOn: binding.listed) }
                saveButton
            } header: { SageCopy {
                Text("Cancellation policy")
            } } footer: { SageCopy {
                Text("Late cancels use one from their package, or charge the card on file. You can drop any fee with one tap.")
            } }
            }
        } else {
            Section { ProgressView() }.onAppear(perform: fill)
        }
    }

    private var saveButton: some View {
        Button(saving ? "Saving…" : part == .all ? "Save settings" : "Save") { endEditingThen { save() } }
            .frame(minHeight: 44)
            .disabled(saving)
            .transaction { $0.animation = nil }
            .accessibilityIdentifier("business.save")
    }

    private func rate(_ label: String, _ kind: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            LabeledContent(label) {
                KeypadField(label: label, text: Binding { rates[kind] ?? "" } set: { rates[kind] = $0 })
            }
            FieldErrorText(error: fieldError, field: Self.rateField[kind] ?? kind)
        }
    }

    private static let rateField = ["private": "ratePrivateCents", "semi_private": "rateSemiPrivateCents", "group": "rateGroupCents", "hitting": "rateHittingCents"]

    private func fill() {
        form = ProviderUpdateInput(settings)
        for kind in ["private", "semi_private", "group", "hitting"] {
            rates[kind] = settings.rate(for: kind).map { $0 % 100 == 0 ? String($0 / 100) : String(format: "%.2f", Double($0) / 100) } ?? ""
        }
    }

    private func cents(_ kind: String) -> Int? {
        let text = (rates[kind] ?? "").replacingOccurrences(of: "$", with: "").trimmingCharacters(in: .whitespaces)
        return Double(text).map { Int(($0 * 100).rounded()) }
    }

    private func save() {
        guard var input = form else { return }
        input.ratePrivateCents = cents("private"); input.rateSemiPrivateCents = cents("semi_private")
        input.rateGroupCents = cents("group"); input.rateHittingCents = cents("hitting")
        saving = true
        fieldError = nil
        Task {
            defer { saving = false }
            if await perform(session, toasts, onError: { fieldError = FieldError($0) }, { () async throws(APIError) in try await session.api.run(.updateCoachSettings, input) }) != nil {
                toasts.success(part == .all ? "Saved" : "Saved. New bookings use this.")
                await reload()
                onSaved?()
            }
        }
    }
}

private struct CourtsSection: View {
    let courts: [Court]
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var name = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            EPGroupedCard(content: {
                ForEach(Array(courts.enumerated()), id: \.element.id) { index, court in
                    if index > 0 { EPCardDivider() }
                    Button { Task { await setActive(court, !(court.active ?? true)) } } label: {
                        HStack(spacing: 0) {
                            RoundedRectangle(cornerRadius: 6, style: .continuous)
                                .fill(EP.white)
                                .frame(width: 22, height: 22)
                                .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).strokeBorder(EP.ink, lineWidth: 1))
                                .overlay {
                                    if court.active ?? true {
                                        Image(systemName: "checkmark")
                                            .font(.footnote.weight(.bold))
                                            .foregroundStyle(EP.ink)
                                            .accessibilityHidden(true)
                                    }
                                }
                            Text(court.name).fontWeight(.medium)
                            Spacer()
                        }
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("courts.check.\(court.id)")
                }
            }, inset: 18)
            .padding(.horizontal, 17)
            FormField("Add a court", text: $name, identifier: "courts.name", boxed: true)
                .padding(.horizontal, 17)
                .padding(.top, 12)
            Button("Add court", action: add)
                .buttonStyle(EPButtonStyle(role: .outlined))
                .padding(.horizontal, 17)
                .padding(.top, 12)
        }
        .padding(.vertical, 12)
    }

    private func add() {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let input = CourtInput(name: trimmed, address: nil, notes: nil, bookingUrl: nil, bookingNote: nil)
        Task {
            if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.addCourt, input) }) != nil {
                name = ""
                await reload()
            }
        }
    }

    private func remove(_ court: Court) async {
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.removeCourt, CourtIdInput(courtId: court.id)) }) != nil {
            await reload()
        }
    }

    private func setActive(_ court: Court, _ active: Bool) async {
        let input = ChangeCourtInput(courtId: court.id, active: active)
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.changeCourt, input) }) != nil {
            await reload()
        }
    }
}

private struct SafetySection: View {
    let status: String
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var method = "usta_safe_play"
    @State private var reference = ""
    @State private var saving = false

    var body: some View {
        Section {
            switch status {
            case "verified": Text("Approved. You can offer lessons for juniors.").foregroundStyle(SagePaint.positive)
            case "pending": Text("Submitted. We’ll notify you once it’s reviewed, usually within a business day.")
            default:
                if status == "rejected" { Text("We couldn’t verify the last submission. Check the details and try again.").foregroundStyle(SagePaint.error) }
                Picker("Proof", selection: $method) {
                    Text("USTA Safe Play (current)").tag("usta_safe_play")
                    Text("Background check + SafeSport training").tag("background_check")
                }
                FormField(method == "usta_safe_play" ? "USTA member number" : "Screening provider and reference", text: $reference)
                Button("Submit for review", action: submit).disabled(saving || reference.isEmpty)
            }
        } header: { SageCopy {
            Text("Safety check for junior lessons")
        } } footer: { SageCopy {
            Text("Required before you can offer lessons for players under 18. Parents see a verified badge on your page.")
        } }
    }

    private func submit() {
        saving = true
        Task {
            defer { saving = false }
            if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.submitSafetyCheck, SafetyInput(method: method, reference: reference)) }) != nil {
                toasts.success("Submitted for review")
                await reload()
            }
        }
    }
}

struct YouPayList: View {
    @Environment(SessionStore.self) private var session

    var body: some View {
        Loaded(load: { () async throws(APIError) in try await loadPayments(session.api) }) { data, reload in
            List {
                Section {
                    Text(data.card.map { "\($0.brand ?? "Card") •••• \($0.last4)" } ?? "No card saved yet. You’ll add one the first time you book a lesson that’s paid after it happens.")
                        .font(.subheadline)
                } header: { SageCopy {
                    Text(Labels.shared.payCopy("cardOnFileTitle", fallback: "Card on file"))
                } } footer: { SageCopy {
                    Text(Labels.shared.payCopy("cardOnFileHelp", fallback: "Used for lessons charged after they happen and for any fees, per each coach’s policy."))
                } }
                Section(header: SageHeader("Receipts")) {
                    if let receipts = data.receipts {
                        if receipts.isEmpty {
                            Text("No payments yet.").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        }
                        ForEach(receipts) { ReceiptRow(receipt: $0) }
                    } else {
                        MoneyScreen.PaymentRows(payments: data.payments, timeZone: defaultTimeZone, side: .player) { $0.providerName ?? "" }
                    }
                }
            }
            .refreshable { await reload() }
        }
    }
}

private struct ReceiptRow: View {
    let receipt: MyPayments.Receipt

    var body: some View {
        NavigationLink(value: AppLink.parse(receipt.link)) {
            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(receipt.title).font(.subheadline)
                    Text([VamoFormat.date(receipt.paidAt, timeZone: defaultTimeZone), receipt.providerName, receipt.how].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "))
                        .font(.caption).foregroundStyle(SagePaint.secondaryText)
                    if let refunded = receipt.refundedText { Text(refunded).font(.caption).foregroundStyle(SagePaint.secondaryText) }
                }
                Spacer()
                Text(receipt.amountText).font(.subheadline.weight(.medium))
            }
        }
        .accessibilityIdentifier("receipt.\(receipt.id)")
    }
}

struct PayoutsScreen: View {
    let returned: Bool
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var onboarding: HostedPage?
    @State private var connecting = false

    struct Data: Sendable {
        let settings: ProviderSettings
        let plan: PlanInfo
        let packages: [OwnPackage]
    }

    var body: some View {
        Loaded(load: load) { data, reload in
            Form {
                Section {
                    let s = data.settings
                    StatusBadge(text: s.chargesEnabled ? (s.payoutsEnabled ? "Card payments on: money goes to your bank" : "Finish card setup to get paid")
                                : s.stripeAccountId != nil ? "Setup not finished" : "Not connected",
                                variant: s.chargesEnabled ? "success" : "warning")
                    Button(s.chargesEnabled && s.payoutsEnabled ? "Update bank details" : "Set up card payments") { Task { await connect() } }
                        .disabled(connecting)
                } header: { SageCopy {
                    Text("Payouts")
                } } footer: { SageCopy {
                    Text("Card payments go straight to your bank through Stripe. Players pay the card fee on top of your price.")
                } }
                if Features.proPlan {
                Section {
                    ForEach([("free", data.plan.plans.free), ("pro", data.plan.plans.pro)], id: \.0) { id, plan in
                        VStack(alignment: .leading, spacing: 4) {
                            HStack {
                                Text(plan.label).fontWeight(.semibold)
                                if data.plan.current == id { StatusBadge(text: "Current", variant: "success") }
                            }
                            Text(plan.summary).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        }
                    }
                } header: { SageCopy {
                    Text("Plan")
                } }
                }
                PackagesSection(packages: data.packages, canSell: data.settings.chargesEnabled, reload: reload)
            }
            .refreshable { await reload() }
            .checkoutSession($onboarding) { _ in Task { _ = try? await session.api.run(.refreshPayouts, NoInput()); await reload() } }
        }
        .navigationTitle(Features.proPlan ? "Card payments & plan" : "Card payments")
    }

    private func load() async throws(APIError) -> Data {
        if returned { _ = try? await session.api.run(.refreshPayouts, NoInput()) }
        let settings: ProviderSettings = try await session.api.run(.getCoachSettings, NoInput())
        let plan: PlanInfo = try await session.api.run(.getPlan, NoInput())
        let packages: [OwnPackage] = try await session.api.allPages(.listPackages, NoInput())
        return Data(settings: settings, plan: plan, packages: packages)
    }

    private func connect() async {
        connecting = true
        defer { connecting = false }
        if let link = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.connectPayouts, NoInput()) }) {
            onboarding = HostedPage(url: link.url)
        }
    }
}

private struct PackagesSection: View {
    let packages: [OwnPackage]
    let canSell: Bool
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var name = ""
    @State private var credits = 10
    @State private var price = ""
    @State private var validDays: Int? = 180
    @State private var length = ""
    @State private var saving = false
    @State private var fieldError: FieldError?

    private var durationMinutes: Int? {
        guard let minutes = Int(length), (15...480).contains(minutes) else { return nil }
        return minutes
    }

    var body: some View {
        Section {
            ForEach(packages) { p in
                HStack {
                    Text("\(p.name) · \(p.credits) lessons · \(VamoFormat.money(p.priceCents))\(p.validDays.map { " · \($0) days" } ?? "")\(p.durationMinutes.map { " · \($0) min each" } ?? "")")
                        .font(.subheadline).strikethrough(!p.active).foregroundStyle(p.active ? .primary : .secondary)
                    Spacer()
                    if let minutes = p.durationMinutes, p.kinds == ["private"] {
                        Button(p.active ? "Stop selling" : "Sell again") { Task { await toggle(p, durationMinutes: minutes) } }.buttonStyle(.borderless).font(.subheadline)
                    } else {
                        Text("Not for sale").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    }
                }
            }
            if !canSell { Text("Set up card payments to sell packages.").font(.subheadline).foregroundStyle(SagePaint.secondaryText) }
            FormField("Name", text: $name, prompt: "10 private lessons")
            Stepper("Lessons: \(credits)", value: $credits, in: 1...100)
            LabeledContent("Price") { KeypadField(label: "Price", text: $price) }
            FieldErrorText(error: fieldError, field: "priceCents")
            FormField("Lesson length (minutes)", text: $length, prompt: "60", keyboard: .numberPad)
            FieldErrorText(error: fieldError, field: "durationMinutes")
            Picker("Expires", selection: $validDays) {
                Text("After 3 months").tag(Optional(90))
                Text("After 6 months").tag(Optional(180))
                Text("After 1 year").tag(Optional(365))
                Text("Never").tag(Int?.none)
            }
            Button("Add package", action: add).disabled(!canSell || saving || durationMinutes == nil || name.isEmpty)
        } header: { SageCopy {
            Text("Packages")
        } } footer: { SageCopy {
            Text("Sell prepaid packs for private lessons of one length.")
        } }
    }

    private func toggle(_ p: OwnPackage, durationMinutes: Int) async {
        let input = ChangePackageInput(packageId: p.id, active: !p.active)
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.changePackage, input) }) != nil {
            toasts.success("Package saved")
            await reload()
        }
    }

    private func add() {
        guard let durationMinutes else { return }
        let cents = Double(price.replacingOccurrences(of: "$", with: "").trimmingCharacters(in: .whitespaces)).map { Int(($0 * 100).rounded()) } ?? 0
        let input = PackageInput(name: name, credits: credits, priceCents: cents, validDays: validDays, durationMinutes: durationMinutes, kinds: ["private"])
        saving = true
        fieldError = nil
        Task {
            defer { saving = false }
            if await perform(session, toasts, onError: { fieldError = FieldError($0) }, { () async throws(APIError) in try await session.api.run(.addPackage, input) }) != nil {
                toasts.success("Package saved")
                name = ""; credits = 10; price = ""; validDays = 180; length = ""
                await reload()
            }
        }
    }
}
