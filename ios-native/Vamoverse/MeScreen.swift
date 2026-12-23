import PhotosUI
import AVFoundation
import SwiftUI
import VamoKit

struct MeScreen: View {
    let account: Account
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    private var store: MeSnapshotStore { navigator.meStore }

    struct Data: Sendable {
        let page: MePage
        let details: AccountDetails

        func replacing(findVisibility: FindVisibility) -> Data { Data(page: page, details: details.replacing(findVisibility: findVisibility)) }
    }

    var body: some View {
        EPTabRootScreen(title: "Me", titleSize: 22, topPadding: 22, bottomPadding: 19, trailing: { EmptyView() }, controls: { EmptyView() }) {
            Loaded(load: { () async throws(APIError) in
                try await store.load(session)
            }) { _, reload in
                MeContent(account: session.account ?? account, store: store, reload: reload)
            }
        }
    }

    @MainActor
    static func load(_ session: SessionStore) async throws(APIError) -> Data {
        let api = session.api
        async let page = attempt { () async throws(APIError) -> MePage in try await api.run(.getMePage, NoInput()) }
        async let details = attempt { () async throws(APIError) -> AccountDetails in try await api.run(.getAccount, NoInput()) }
        return Data(page: try await page.get(), details: try await details.get())
    }
}

@MainActor
func meScope(_ session: SessionStore) -> String? {
    session.account.map { MeScope.key(userId: $0.userId, generation: session.signInGeneration) }
}

@MainActor @Observable
final class MeSnapshotStore {
    private(set) var held = HeldSnapshot<MeScreen.Data>()

    func visible(for viewer: String?) -> MeScreen.Data? { held.visible(for: viewer) }

    func load(_ session: SessionStore) async throws(APIError) -> MeScreen.Data {
        let viewer = meScope(session)
        let ticket = held.begin(for: viewer)
        let fresh: MeScreen.Data
        do throws(APIError) { fresh = try await MeScreen.load(session) } catch {
            guard !Task.isCancelled, held.owns(ticket, startedFor: viewer, current: meScope(session)) else { throw .superseded }
            throw error
        }
        guard let shown = held.complete(ticket, with: fresh, startedFor: viewer, current: meScope(session), alive: !Task.isCancelled) else { throw .superseded }
        return shown
    }

    func loadAuthoritative(_ session: SessionStore) async throws(APIError) -> MeScreen.Data {
        let viewer = meScope(session)
        let ticket = held.begin(for: viewer)
        let fresh: MeScreen.Data
        do throws(APIError) { fresh = try await MeScreen.load(session) } catch {
            guard !Task.isCancelled, held.owns(ticket, startedFor: viewer, current: meScope(session)) else { throw .superseded }
            throw error
        }
        guard let owned = held.completeAuthoritative(ticket, with: fresh, startedFor: viewer, current: meScope(session), alive: !Task.isCancelled) else { throw .superseded }
        return owned
    }

    func refresh(_ session: SessionStore) async {
        _ = try? await load(session)
    }

    func confirmFindVisibility(_ value: FindVisibility, viewer: String?) {
        held.writeThrough(for: viewer) { $0 = $0.replacing(findVisibility: value) }
    }
}

private struct MeContent: View {
    let account: Account
    let store: MeSnapshotStore
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session

    var body: some View {
        if let data = store.visible(for: meScope(session)) {
            MeList(account: account, data: data, store: store, reload: reload)
        } else {
            Color.clear
        }
    }
}

private struct MeList: View {
    let account: Account
    let data: MeScreen.Data
    let store: MeSnapshotStore
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @State private var showingShare = false
    @State private var showingAdultQR = false

    private var canShareAdultQR: Bool { account.adultConfirmed && !account.isProvider && layout.share == nil }

    private var layout: MeLayout { MeLayout(data.page) }

    private var hittingAlone: Bool {
        MeLayout.hittingStandsAlone(visibleKeys: layout.rootBlocks.flatMap(\.rows).map(\.key).filter { !Self.leftOffRoot.contains($0) })
    }

    private static let leftOffRoot: Set<String> = ["publicPage", "packages", "prices", "cancelRules"]

    private var providerPublicLink: AppLink? {
        guard account.isProvider,
              let path = layout.blocks.flatMap(\.rows).first(where: { $0.key == "publicPage" })?.path else { return nil }
        switch AppLink.parse(path) {
        case .myPublicPage: return .myPublicPage
        case .provider(let slug, _): return .provider(slug: slug)
        default: return nil
        }
    }

    private enum Entry: Identifiable {
        case family
        case row(MePage.Row)
        case progress
        case settings

        var id: String {
            switch self {
            case .family: "family"
            case .row(let row): row.id
            case .progress: "progress"
            case .settings: "settings"
            }
        }
    }

    private var entries: [Entry] {
        var out: [Entry] = []
        for block in layout.rootBlocks {
            let rows = block.rows.filter { !Self.leftOffRoot.contains($0.key) }
            if block.key == "family" {
                out.append(.family)
            } else {
                out.append(contentsOf: rows.map { Entry.row($0) })
            }
        }
        // Build-72 Me order via MeLayout.orderedRowKeys; row slots keep family interleaving.
        let slots = out.indices.filter { if case .row = out[$0] { true } else { false } }
        var byKey: [String: Entry] = [:]
        for slot in slots { if case .row(let row) = out[slot] { byKey[row.key] = out[slot] } }
        let ordered = MeLayout.orderedRowKeys(slots.compactMap { slot -> String? in
            if case .row(let row) = out[slot] { row.key } else { nil }
        })
        for (slot, key) in zip(slots, ordered) { if let entry = byKey[key] { out[slot] = entry } }
        if !account.isProvider {
            out.append(.progress)
            if let family = out.firstIndex(where: { $0.id == "family" }),
               let progress = out.firstIndex(where: { $0.id == "progress" }), progress > family + 1 {
                out.insert(out.remove(at: progress), at: family + 1)
            }
        }
        out.append(.settings)
        return out
    }

    @ViewBuilder
    private func entryRow(_ entry: Entry) -> some View {
        switch entry {
        case .family:
            NavigationLink(value: AppLink.family(welcome: false)) { MeHubLabel(title: "Family", symbol: HubSymbol.family) }
                .accessibilityIdentifier("me.family")
        case .row(let row):
            MeRow(row: row, hub: true, hittingAlone: hittingAlone)
        case .progress:
            NavigationLink(value: AppLink.myProgress) { MeHubLabel(title: "Progress", symbol: HubSymbol.progress) }
                .accessibilityIdentifier("me.progress")
        case .settings:
            NavigationLink(value: AppLink.settingsHub) { MeHubLabel(title: "Settings", symbol: HubSymbol.settings) }
                .accessibilityIdentifier("me.settings")
        }
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 0) {
                header
                    .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
                    .padding(.top, 13)
                ForEach(Array(entries.enumerated()), id: \.element.id) { index, entry in
                    if index > 0 { EPCardDivider().padding(.horizontal, EmeraldPearl.Geometry.sheetPadding) }
                    entryRow(entry)
                        .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
                }
            }
            .buttonStyle(.plain)
        }
        .refreshable { await reload() }
        .navigationDestination(isPresented: $showingShare) {
            if let share = layout.share { MeShareScreen(share: share).sagePush() }
        }
        .navigationDestination(isPresented: $showingAdultQR) {
            if canShareAdultQR { AdultQRShareScreen().sagePush() }
        }
    }

    private var header: some View {
        HStack(spacing: EmeraldPearl.Geometry.avatarColumnGap) {
            PhotoButton(playerId: nil, name: data.details.displayName, photoUrl: data.details.photoUrl, size: EmeraldPearl.Geometry.avatarColumn, saved: reload)
            VStack(alignment: .leading, spacing: 4) {
                if !account.isProvider {
                    NavigationLink(value: AppLink.myPage) { nameBlock }
                        .buttonStyle(.plain)
                        .accessibilityElement(children: .combine)
                        .accessibilityHint("Open My page")
                        .accessibilityIdentifier("me.name")
                } else if let link = providerPublicLink {
                    NavigationLink(value: link) { nameBlock }
                        .buttonStyle(.plain)
                        .accessibilityElement(children: .combine)
                        .accessibilityHint("Open your public page")
                        .accessibilityIdentifier("me.name")
                } else {
                    NavigationLink(value: AppLink.account) { nameBlock }
                        .buttonStyle(.plain)
                        .accessibilityElement(children: .combine)
                        .accessibilityHint("Open Profile")
                        .accessibilityIdentifier("me.name")
                }
            }
            if layout.share != nil || canShareAdultQR {
                Spacer(minLength: 0)
                Group {
                    if layout.share != nil {
                        Button { showingShare = true } label: { qrGlyph }
                            .accessibilityLabel("Share my page")
                            .accessibilityIdentifier("me.share")
                    } else {
                        Button { showingAdultQR = true } label: { qrGlyph }
                            .accessibilityLabel("Share my QR")
                            .accessibilityIdentifier("me.adultQR")
                    }
                }
                .buttonStyle(.borderless)
                .meQRLook()
            }
        }
        .padding(.vertical, 14)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("me.header")
    }

    private var nameBlock: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(data.details.displayName).meNameFont().epText(.primary)
            Text("@\(data.details.username)").font(.subheadline).epText(.secondary)
        }
        .frame(minHeight: 44, alignment: .leading)
        .contentShape(Rectangle())
    }

    private var qrGlyph: some View {
        Image(systemName: "qrcode").font(.title3).frame(width: 44, height: 44).contentShape(Rectangle())
    }

    @ViewBuilder
    private func sectioned<Content: View>(_ heading: String?, @ViewBuilder content: () -> Content) -> some View {
        if let heading { Section(header: SageHeader(heading)) { content() } } else { Section { content() } }
    }
}

struct MeShareScreen: View {
    let share: MePage.Row.Share
    @Environment(Toasts.self) private var toasts
    @State private var textInvite = false

    var body: some View {
        List {
            Section {
                QRCodeView(text: share.url, label: "QR code for Share my page")
                    .frame(maxWidth: .infinity, minHeight: 200)
                    .accessibilityIdentifier("me.share.qr")
                Button("Copy link") {
                    UIPasteboard.general.string = share.url
                    toasts.success("Link copied.")
                }
                .frame(minHeight: 44)
                .accessibilityIdentifier("me.share.copy")
                Button("Text invite") { textInvite = true }
                    .frame(minHeight: 44)
                    .accessibilityIdentifier("share.textInvite")
            }
        }
        .sheet(isPresented: $textInvite) { TextInviteSheet() }
        .navigationTitle("Share my page")
        .navigationBarTitleDisplayMode(.inline)
    }
}

struct SettingsScreen: View {
    let store: MeSnapshotStore
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: "Settings", back: { dismiss() }, headerHeight: 66)
        }) {
            Group {
                if let data = store.visible(for: meScope(session)) {
                    SettingsContent(data: data, store: store, reload: { await store.refresh(session) })
                } else {
                    Color.clear
                }
            }
        }
        .toolbar(.hidden, for: .navigationBar)
        .task { await store.refresh(session) }
    }
}

private struct SettingsContent: View {
    let data: MeScreen.Data
    let store: MeSnapshotStore
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(CapabilitiesStore.self) private var capabilities
    @State private var providerSettings: ProviderSettings?

    private var settings: SettingsLayout { MeLayout(data.page).settings }
    private var topRows: [MePage.Row] { settings.top.filter { $0.key != "addChild" && $0.key != "start" } }

    private var accountRows: [AnyView] {
        var rows = settings.account.filter { $0.id != "settings.profile" }.map { AnyView(SettingsLink(entry: $0)) }
        if let addChild = settings.addChild, session.account?.adultConfirmed == true { rows.append(AnyView(SettingsLink(entry: addChild))) }
        rows.append(AnyView(SettingsNavRow(link: .accountSecurity, title: "Password", symbol: HubSymbol.password, identifier: "me.password")))
        rows.append(AnyView(SettingsNavRow(link: .accountPrivacy, title: "Privacy", symbol: HubSymbol.privacy, identifier: "me.privacy")))
        return rows
    }

    private var generalRows: [AnyView] {
        var rows: [AnyView] = settings.general.compactMap { item in
            switch item {
            case .link(let entry): AnyView(SettingsLink(entry: entry))
            case .visibility: nil
            }
        }
        if capabilities.enabled(.connector) {
            rows.append(AnyView(SettingsNavRow(link: .aiConnect, title: ConnectorCopy.settingsRow, symbol: "sparkles", identifier: "settings.connectAgents")))
        }
        return rows
    }

    private var coachingRows: [AnyView] {
        settings.coaching.map { entry in
            AnyView(SettingsLink(entry: entry, subtitle: entry.id == "settings.cancelRules" ? cancelSubtitle : nil))
        }
    }

    private var versionFooter: String {
        let info = Bundle.main.infoDictionary
        let buildNumber = info?["CFBundleVersion"] as? String ?? ""
        return "Vamoverse build \(buildNumber)"
    }

    static func cancelSummary(window: Int, fee: Int) -> String {
        let feeText: String
        switch fee {
        case 0: feeText = "No late fee"
        case 50: feeText = "Half late fee"
        case 100: feeText = "Full late fee"
        default: feeText = "\(fee)% late fee"
        }
        return "Free up to \(window) hours before · \(feeText)"
    }

    private var cancelSubtitle: String? {
        guard let settings = providerSettings else { return nil }
        return Self.cancelSummary(window: settings.cancelWindowHours, fee: settings.lateCancelFeePct)
    }

    private func loadProviderSettings() async {
        guard session.account?.isProvider == true else { return }
        do throws(APIError) {
            providerSettings = try await session.api.run(.getCoachSettings, NoInput())
        } catch {}
    }

    private var helpRows: [AnyView] {
        [AnyView(SettingsNavRow(link: .help, title: "Help & support", symbol: HubSymbol.help, identifier: "me.help")),
         AnyView(SettingsNavRow(link: .legal, title: "Terms & privacy", symbol: HubSymbol.legal, identifier: "me.legal"))]
    }

    private var actionRows: [AnyView] {
        var rows: [AnyView] = []
        if let signOut = settings.signOut { rows.append(AnyView(MeRow(row: signOut, iconed: true))) }
        if let delete = settings.delete { rows.append(AnyView(MeRow(row: delete, iconed: true))) }
        return rows
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                if !topRows.isEmpty {
                    EPCardRows(rows: topRows.map { AnyView(MeRow(row: $0)) }).padding(.top, 8)
                }
                EPCardHeading(title: "Account", first: topRows.isEmpty)
                EPCardRows(rows: accountRows)
                if !coachingRows.isEmpty {
                    EPCardHeading(title: "Coaching")
                    EPCardRows(rows: coachingRows)
                }
                if !generalRows.isEmpty {
                    EPCardHeading(title: "General")
                    EPCardRows(rows: generalRows)
                }
                EPCardHeading(title: "Help")
                EPCardRows(rows: helpRows)
                if !actionRows.isEmpty {
                    EPCardRows(rows: actionRows).padding(.top, 20)
                }
                Text(versionFooter)
                    .font(.footnote)
                    .foregroundStyle(SagePaint.secondaryText)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity)
                    .textSelection(.enabled)
                    .padding(.top, 16)
                    .accessibilityIdentifier("settings.version")
            }
            .padding(.bottom, 24)
        }
        .refreshable { await reload() }
        .task { await loadProviderSettings() }
    }
}

struct PrivacyScreen: View {
    let store: MeSnapshotStore
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: "Privacy", back: { dismiss() })
        }) {
            Group {
                if let data = store.visible(for: meScope(session)) {
                    PrivacyContent(data: data, store: store, reload: { await store.refresh(session) })
                } else {
                    Color.clear
                }
            }
        }
        .toolbar(.hidden, for: .navigationBar)
        .task { await store.refresh(session) }
    }
}

private struct PrivacyContent: View {
    let data: MeScreen.Data
    let store: MeSnapshotStore
    let reload: @MainActor () async -> Void
    @State private var choosingVisibility = false

    private var settings: SettingsLayout { MeLayout(data.page).settings }

    var body: some View {
        ScrollView {
            EPGroupedCard {
                ForEach(Array(settings.privacy.enumerated()), id: \.offset) { index, item in
                    if index > 0 { EPCardDivider() }
                    switch item {
                    case .link(let entry):
                        NavigationLink(value: AppLink.parse(entry.path)) { EPRowLabel(title: entry.title) { EPChevron() } }
                            .accessibilityIdentifier(entry.id)
                    case .visibility: FindVisibilityRow(current: data.details.findVisibility) { choosingVisibility = true }
                    }
                }
                if let showName = data.details.showNameInNewGroups {
                    EPCardDivider()
                    ShowNameInNewGroupsRow(current: showName, store: store)
                }
            }
            .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
            .padding(.vertical, 12)
            PrivacyFindBySection(overall: data.details.findVisibility)
                .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
#if VAMO_DIAG
            Text("diag privacy-mount:1").font(.system(size: 8)).foregroundStyle(SagePaint.secondaryText)
                .accessibilityIdentifier("me.privacy.mount")
#endif
        }
        .refreshable { await reload() }
        .navigationDestination(isPresented: $choosingVisibility) {
            FindVisibilityScreen(current: data.details.findVisibility) { value, savedFor in store.confirmFindVisibility(value, viewer: savedFor) }
        }
    }
}

private struct SettingsNavRow: View {
    let link: AppLink
    let title: String
    let symbol: String
    let identifier: String
    var subtitle: String? = nil

    var body: some View {
        NavigationLink(value: link) {
            EPRowLabel(title: title, subtitle: subtitle, symbol: symbol, iconStyle: .plain, leadingColumn: EmeraldPearl.Geometry.cardIconColumn, emphasis: true, minHeight: EmeraldPearl.Geometry.cardRowHeight, iconGlyph: EmeraldPearl.Geometry.cardGlyphSize, iconAlignment: .leading) { EPChevron() }
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }
}

private struct SettingsLink: View {
    let entry: SettingsEntry
    var subtitle: String? = nil

    var body: some View {
        SettingsNavRow(link: AppLink.parse(entry.path), title: entry.title, symbol: HubSymbol.symbol(forSettings: entry.id), identifier: entry.id, subtitle: subtitle ?? (entry.id == "settings.profile" ? nil : entry.detail))
    }
}

struct LegalScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var reading: LegalDocument?

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: "Terms & privacy", back: { dismiss() })
        }) {
            ScrollView {
                EPGroupedCard {
                    ForEach(Array(LegalDocument.documents(base: session.api.baseURL).enumerated()), id: \.element.id) { index, document in
                        if index > 0 { EPCardDivider() }
                        Button { reading = document } label: {
                            EPRowLabel(title: "Read \(document.title.lowercased())", minHeight: 48) { EPChevron() }
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("legal.\(document.title.lowercased())")
                    }
                }
                .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
                .padding(.vertical, 12)
            }
        }
        .toolbar(.hidden, for: .navigationBar)
        .navigationDestination(item: $reading) { document in
            LegalDocumentScreen(document: document)
        }
    }
}

private struct MeRow: View {
    let row: MePage.Row
    var kidPhoto: String? = nil
    var centered = false
    var hub = false
    var iconed = false
    var hittingAlone = false
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @State private var confirmingSignOut = false

    var body: some View {
        if row.action == "signOut" {
            Button(role: .destructive) { confirmingSignOut = true } label: {
                if iconed {
                    EPRowLabel(title: row.title, symbol: HubSymbol.signOut, iconStyle: .plain, leadingColumn: EmeraldPearl.Geometry.cardIconColumn, emphasis: true, minHeight: EmeraldPearl.Geometry.cardRowHeight, iconGlyph: EmeraldPearl.Geometry.cardGlyphSize, iconAlignment: .leading) { EPChevron() }
                } else {
                    Text(row.title).foregroundStyle(SagePaint.destructive).frame(maxWidth: .infinity, minHeight: 44, alignment: centered ? .center : .leading)
                }
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("settings.signOut")
            .alert("Sign out?", isPresented: $confirmingSignOut) {
                Button("Cancel", role: .cancel) {}
                Button("Sign out", role: .destructive) { session.signOut() }
            } message: {
                Text("End this session on this device.")
            }
        } else if row.action == "share", let share = row.share, let url = URL(string: share.url) {
            ShareLink(item: url, message: Text(share.text)) { label }
                .accessibilityIdentifier("me.\(row.key)")
        } else if row.key == "publicPage", let path = row.path, case .provider(let slug, _) = AppLink.parse(path) {
            NavigationLink(value: AppLink.provider(slug: slug)) { label }
                .accessibilityIdentifier("me.\(row.key)")
        } else if row.key == "delete", let path = row.path {
            Button(role: .destructive) { navigator.open(AppLink.parse(path), isProvider: session.account?.isProvider ?? false) } label: {
                if iconed {
                    EPRowLabel(title: row.title, symbol: HubSymbol.delete, iconStyle: .plain, leadingColumn: EmeraldPearl.Geometry.cardIconColumn, role: .destructive, emphasis: true, minHeight: EmeraldPearl.Geometry.cardRowHeight, iconGlyph: EmeraldPearl.Geometry.cardGlyphSize, iconAlignment: .leading) { EPChevron() }
                } else {
                    Text(row.title).foregroundStyle(SagePaint.destructive).frame(maxWidth: .infinity, minHeight: 44, alignment: .center)
                }
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("me.delete")
        } else if let path = row.path {
            NavigationLink(value: AppLink.parse(path)) { label.foregroundStyle(Color.primary) }
                .accessibilityIdentifier("me.\(row.key)")
        } else {
            label
        }
    }

    @ViewBuilder
    private var label: some View {
        if hub, let symbol = HubSymbol.symbol(forRow: row.key) {
            if row.key == "hitting" && hittingAlone {
                MeHubLabel(title: "Lessons", symbol: HubSymbol.lessons)
            } else {
                MeHubLabel(title: row.title, symbol: symbol)
            }
        } else {
            plainLabel
        }
    }

    private var plainLabel: some View {
        HStack(spacing: 12) {
            if let kidPhoto { Avatar(name: row.title, photoUrl: kidPhoto.isEmpty ? nil : kidPhoto, size: 36) }
            VStack(alignment: .leading, spacing: 2) {
                Text(row.title)
                if let detail = row.detail { Text(detail).font(.caption).foregroundStyle(SagePaint.secondaryText) }
            }
        }
        .frame(maxWidth: centered ? .infinity : nil, minHeight: 44, alignment: centered ? .center : .leading)
    }
}

extension FindVisibility {
    var label: String {
        switch self {
        case .everyone: "Everyone"
        case .connections: "Connections"
        case .none: "No one"
        }
    }

    var savedText: String {
        switch self {
        case .everyone: "Anyone on Vamo can find you."
        case .connections: "Only people you’re connected with can find you."
        case .none: "No one can find you. Your chats and bookings keep working."
        }
    }
}

private struct FindVisibilityRow: View {
    let current: FindVisibility
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            EPRowLabel(title: "Who can find you", subtitle: current.label, minHeight: 54) { EPChevron() }
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Who can find you")
        .accessibilityValue(current.label)
        .accessibilityIdentifier("me.findVisibility")
    }
}

private struct FindVisibilityScreen: View {
    let current: FindVisibility
    let confirmed: (FindVisibility, String?) -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var choice: OptimisticChoice<FindVisibility>
    @State private var visible = true

    init(current: FindVisibility, confirmed: @escaping (FindVisibility, String?) -> Void) {
        self.current = current
        self.confirmed = confirmed
        _choice = State(initialValue: OptimisticChoice(confirmed: current))
    }

    var body: some View {
        let shown = choice.shown
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: "Who can find you", back: { dismiss() })
        }) {
            ScrollView {
                EPGroupedCard {
                    ForEach(Array(FindVisibility.allCases.enumerated()), id: \.element) { index, option in
                        if index > 0 { EPCardDivider() }
                        Button { pick(option) } label: {
                            EPRowLabel(title: option.label, minHeight: 44) {
                                if option == shown {
                                    Image(systemName: "checkmark").font(.footnote.weight(.bold)).epText(.accent).accessibilityHidden(true)
                                }
                            }
                        }
                        .buttonStyle(.plain)
                        .disabled(choice.isSaving)
                        .accessibilityAddTraits(option == shown ? [AccessibilityTraits.isButton, AccessibilityTraits.isSelected] : [AccessibilityTraits.isButton])
                        .accessibilityIdentifier("me.findVisibility.\(option)")
                    }
                }
                .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
                .padding(.vertical, 12)
            }
        }
        .onChange(of: current) { _, value in choice.sync(value) }
        .onAppear { visible = true }
        .onDisappear { visible = false }
        .toolbar(.hidden, for: .navigationBar)
    }

    private func pick(_ value: FindVisibility) {
        let viewer = meScope(session)
        guard let token = choice.begin(value) else { return }
        Task {
            guard SaveEffects.maySend(startedFor: viewer, current: meScope(session)) else {
                choice.discard(token)
                return
            }
            var failure: APIError?
            do throws(APIError) { _ = try await session.api.run(.updateAccount, AccountPatchInput(findVisibility: value)) } catch { failure = error }
            let current = meScope(session)
            guard SaveEffects.mayComplete(startedFor: viewer, current: current) else {
                choice.discard(token)
                return
            }
            if let failure {
                choice.finish(token, success: false)
                if SaveEffects.mayHandle(startedFor: viewer, current: current, visible: visible) { session.handle(failure) }
                if SaveEffects.mayToast(startedFor: viewer, current: current, visible: visible) { toasts.error(failure) }
            } else if let done = choice.finish(token, success: true) {
                confirmed(done, viewer)
                if SaveEffects.mayToast(startedFor: viewer, current: current, visible: visible) { toasts.success(done.savedText) }
            }
        }
    }
}

private struct ShowNameInNewGroupsRow: View {
    let current: Bool
    let store: MeSnapshotStore
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var choice: OptimisticChoice<Bool>
    @State private var visible = true
#if VAMO_DIAG
    @State private var pickDiag = "pick:idle"
#endif

    init(current: Bool, store: MeSnapshotStore) {
        self.current = current
        self.store = store
        _choice = State(initialValue: OptimisticChoice(confirmed: current))
    }

    var body: some View {
        EPRowLabel(title: "Show your name and photo in new groups", minHeight: 58) {
            SwitchButton(on: choice.shown, action: { pick(!choice.shown) }, label: "Show your name and photo in new groups")
                .disabled(choice.isSaving)
                .accessibilityIdentifier("me.showNameInNewGroups")
        }
        .onChange(of: current) { _, value in choice.sync(value) }
        .onAppear { visible = true }
        .onDisappear { visible = false }
#if VAMO_DIAG
        Text(pickDiag).font(.system(size: 8)).foregroundStyle(SagePaint.secondaryText)
            .accessibilityIdentifier("me.showNameInNewGroups.diag")
#endif
    }

    private func pick(_ value: Bool) {
        let viewer = meScope(session)
#if VAMO_DIAG
        pickDiag = "pick:begin viewer=\(viewer ?? "nil")"
#endif
        guard let token = choice.begin(value) else {
#if VAMO_DIAG
            pickDiag = "pick:busy viewer=\(viewer ?? "nil")"
#endif
            return
        }
        Task {
            let nowScope = meScope(session)
#if VAMO_DIAG
            pickDiag = "pick:send=\(SaveEffects.maySend(startedFor: viewer, current: nowScope)) viewer=\(viewer ?? "nil") now=\(nowScope ?? "nil")"
#endif
            guard SaveEffects.maySend(startedFor: viewer, current: nowScope) else {
                choice.discard(token)
                return
            }
            var failure: APIError?
            do throws(APIError) { _ = try await session.api.run(.updateAccount, AccountPatchInput(showNameInNewGroups: value)) } catch { failure = error }
            guard SaveEffects.mayComplete(startedFor: viewer, current: meScope(session)) else {
                choice.discard(token)
                return
            }
            if failure == nil {
                var confirmedValue: Bool?
                do throws(APIError) { confirmedValue = try await store.loadAuthoritative(session).details.showNameInNewGroups } catch { failure = error }
                guard SaveEffects.mayComplete(startedFor: viewer, current: meScope(session)) else {
                    choice.discard(token)
                    return
                }
                if failure == nil {
                    if let confirmedValue { choice.settle(token, with: confirmedValue) } else { choice.discard(token) }
                    return
                }
            }
            choice.discard(token)
            if let latest = store.visible(for: viewer)?.details.showNameInNewGroups { choice.sync(latest) }
            if let failure, !failure.isSuperseded {
                let now = meScope(session)
                if SaveEffects.mayHandle(startedFor: viewer, current: now, visible: visible) { session.handle(failure) }
                if SaveEffects.mayToast(startedFor: viewer, current: now, visible: visible) { toasts.error(failure) }
            }
        }
    }
}

struct PhotoButton: View {
    let playerId: String?
    let name: String
    let photoUrl: String?
    var size: CGFloat = 64
    var corner: CGFloat? = nil
    var outline: Color? = nil
    var badge = true
    let saved: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var choosing = false
    @State private var picking = false
    @State private var camera = false
    @State private var cameraOff = false
    @State private var confirmRemove = false
    @State private var picked: PhotosPickerItem?
    @State private var busy = false

    private var mine: Bool { playerId == nil }
    private var first: String { String(name.split(separator: " ").first ?? Substring(name)) }

    var body: some View {
        Button { cameraOff = Self.cameraDenied; choosing = true } label: {
            Avatar(name: name, photoUrl: photoUrl, size: size, corner: corner)
                .overlay { if let outline { AvatarClipShape(corner: corner).stroke(outline, lineWidth: 1) } }
                .overlay { if busy { ProgressView() } }
                .overlay(alignment: .bottomTrailing) {
                    if badge {
                        Image(systemName: "camera.fill")
                            .font(.system(size: max(10, size * 0.18)))
                            .foregroundStyle(.white)
                            .padding(max(4, size * 0.08))
                            .background(Circle().fill(Color.accentColor))
                            .overlay(Circle().stroke(Color(.systemBackground), lineWidth: 2))
                            .accessibilityHidden(true)
                    }
                }
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(AvatarClipShape(corner: corner))
        }
        .buttonStyle(.plain)
        .disabled(busy)
        .accessibilityLabel(mine ? "Profile photo" : "\(first)’s photo")
        .accessibilityIdentifier(mine ? "photo.mine" : "photo.kid")
        .sheet(isPresented: $choosing) {
            VStack(spacing: 0) {
                if !mine {
                    Text("\(first)’s photo")
                        .font(.headline)
                        .padding(.top, 20)
                        .accessibilityAddTraits(.isHeader)
                }
                photoSheetNote
                let rows = PhotoSourceRows.rows(hasPhoto: photoUrl != nil, cameraAvailable: Self.cameraAvailable)
                ForEach(Array(rows.enumerated()), id: \.element) { index, row in
                    if index > 0 { Divider() }
                    photoSheetRow(row)
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
            .presentationDetents([.medium])
        }
        .fullScreenCover(isPresented: $camera) {
            CameraPicker(onImage: { image in
                camera = false
                Task { await upload(image) }
            }, onCancel: { camera = false })
            .ignoresSafeArea()
        }
        .photosPicker(isPresented: $picking, selection: $picked, matching: .images)
        .onChange(of: picked) { _, item in
            guard let item else { return }
            picked = nil
            Task { await upload(item) }
        }
        .alert(mine ? "Remove your photo?" : "Remove \(first)’s photo?", isPresented: $confirmRemove) {
            Button("Back", role: .cancel) {}
            Button("Remove", role: .destructive) { Task { await remove() } }
        }
    }

    @ViewBuilder
    private var photoSheetNote: some View {
        if mine {
            if cameraOff {
                Text("Camera access is off.")
                    .font(.footnote)
                    .foregroundStyle(SagePaint.secondaryText)
                    .padding(.top, 4)
            }
        } else {
            Text("Only \(first)’s coaches see it.")
                .font(.footnote)
                .foregroundStyle(SagePaint.secondaryText)
                .padding(.top, 4)
        }
    }

    @ViewBuilder
    private func photoSheetRow(_ row: PhotoSourceRow) -> some View {
        switch row {
        case .takePhoto:
            Button("Take photo") { dismissThen { takePhoto() } }
                .disabled(cameraOff)
                .frame(maxWidth: .infinity, minHeight: 48)
                .contentShape(Rectangle())
                .buttonStyle(.plain)
                .accessibilityIdentifier("photo.source.takePhoto")
        case .cameraUnavailable:
            Button("Camera unavailable") {}
                .disabled(true)
                .frame(maxWidth: .infinity, minHeight: 48)
                .contentShape(Rectangle())
                .buttonStyle(.plain)
                .accessibilityIdentifier("photo.source.cameraUnavailable")
        case .chooseFromLibrary:
            Button("Choose from library") { dismissThen { picking = true } }
                .frame(maxWidth: .infinity, minHeight: 48)
                .contentShape(Rectangle())
                .buttonStyle(.plain)
                .accessibilityIdentifier("photo.source.chooseFromLibrary")
        case .remove:
            Button(Labels.shared.photoCopy("remove", fallback: "Remove photo"), role: .destructive) { dismissThen { confirmRemove = true } }
                .foregroundStyle(SagePaint.destructive)
                .frame(maxWidth: .infinity, minHeight: 48)
                .contentShape(Rectangle())
                .buttonStyle(.plain)
                .accessibilityIdentifier("photo.source.remove")
        case .cancel:
            Button("Cancel", role: .cancel) { choosing = false }
                .frame(maxWidth: .infinity, minHeight: 48)
                .contentShape(Rectangle())
                .buttonStyle(.plain)
                .accessibilityIdentifier("photo.source.cancel")
        }
    }

    private func dismissThen(_ work: @escaping @MainActor () -> Void) {
        choosing = false
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(400))
            guard !Task.isCancelled else { return }
            work()
        }
    }

    private static var cameraAvailable: Bool { UIImagePickerController.isSourceTypeAvailable(.camera) }

    private static var cameraDenied: Bool {
        let status = AVCaptureDevice.authorizationStatus(for: .video)
        return status == .denied || status == .restricted
    }

    private func takePhoto() {
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized:
            camera = true
        case .notDetermined:
            Task {
                if await AVCaptureDevice.requestAccess(for: .video) { camera = true } else { await chooseAgain() }
            }
        default:
            Task { await chooseAgain() }
        }
    }

    private func chooseAgain() async {
        cameraOff = true
        try? await Task.sleep(for: .milliseconds(400))
        choosing = true
    }

    private func upload(_ image: UIImage) async {
        guard let data = image.jpegData(compressionQuality: 0.9) else {
            toasts.error(APIError(code: "bad_request", message: "That photo couldn’t be read. Try another.", status: 400))
            return
        }
        await upload(data: data)
    }

    private func upload(_ item: PhotosPickerItem) async {
        busy = true
        defer { busy = false }
        guard let data = try? await item.loadTransferable(type: Data.self) else {
            toasts.error(APIError(code: "bad_request", message: "That photo couldn’t be read. Try another.", status: 400))
            return
        }
        await send(data)
    }

    private func upload(data: Data) async {
        busy = true
        defer { busy = false }
        await send(data)
    }

    private func send(_ data: Data) async {
        guard let base64 = QRUpload.jpegBase64(data, maxSide: 1024) else {
            toasts.error(APIError(code: "bad_request", message: "That photo couldn’t be read. Try another.", status: 400))
            return
        }
        if await perform(session, toasts, { () async throws(APIError) in try await sendPhoto(api: session.api, playerId: playerId, base64: base64) }) != nil {
            PhotoCache.shared.clear()
            toasts.success(mine ? "Photo saved." : "Saved. Only \(first)’s coaches see it.")
            await saved()
        }
    }

    private func remove() async {
        busy = true
        defer { busy = false }
        if await perform(session, toasts, { () async throws(APIError) in try await removePhoto(api: session.api, playerId: playerId) }) != nil {
            PhotoCache.shared.clear()
            toasts.success("Photo removed.")
            await saved()
        }
    }
}

func sendPhoto(api: APIClient, playerId: String?, base64: String) async throws(APIError) -> PhotoSaved {
    let image = "data:image/jpeg;base64,\(base64)"
    if let playerId {
        return try await api.run(.setPlayerPhoto, PhotoSetInput(playerId: playerId, image: image))
    } else {
        return try await api.run(.setMyPhoto, SetMyPhotoInput(image: image))
    }
}

func removePhoto(api: APIClient, playerId: String?) async throws(APIError) -> PhotoSaved {
    if let playerId {
        return try await api.run(.removePlayerPhoto, PhotoRemoveInput(playerId: playerId))
    } else {
        return try await api.run(.removeMyPhoto, PhotoRemoveInput(playerId: nil))
    }
}

private struct AvatarKey: Hashable {
    let url: URL?
    let epoch: Int
}

struct Avatar: View {
    let name: String
    let photoUrl: String?
    var size: CGFloat = 40
    var corner: CGFloat? = nil
    var selected = false
    @Environment(SessionStore.self) private var session

    private var initials: String {
        name.split(separator: " ").prefix(2).compactMap(\.first).map(String.init).joined().uppercased()
    }

    @State private var loaded: EpochTagged<(url: URL, image: UIImage)>?

    private var url: URL? { photoUrl.flatMap { URL(string: $0, relativeTo: session.api.baseURL)?.absoluteURL } }

    var body: some View {
        Group {
            if let url, let image = shown(for: url) {
                Image(uiImage: image).resizable().scaledToFill().frame(width: size, height: size).clipped()
            } else {
                placeholder.frame(width: size, height: size)
            }
        }
        .frame(width: size, height: size)
        .clipShape(AvatarClipShape(corner: corner))
        .accessibilityHidden(true)
        .task(id: AvatarKey(url: url, epoch: PhotoCache.shared.epoch)) {
            loaded = nil
            guard let url else { return }
            let epoch = PhotoCache.shared.epoch
            if let image = await PhotoCache.shared.load(url) { loaded = EpochTagged((url, image), epoch: epoch) }
        }
    }

    private func shown(for url: URL) -> UIImage? {
        if let current = loaded?.visible(at: PhotoCache.shared.epoch), current.url == url { return current.image }
        return PhotoCache.shared.image(for: url)
    }

    private var placeholder: some View {
        ZStack {
            AvatarClipShape(corner: corner).fill(selected ? Color.white.opacity(0.3) : Color.accentColor.opacity(0.15))
            Text(initials).font(.system(size: size * 0.36, weight: .semibold)).foregroundStyle(selected ? Color.white : Color.accentColor)
        }
    }
}

@MainActor @Observable
final class PhotoCache {
    static let shared = PhotoCache()
    private(set) var epoch = 0
    @ObservationIgnored private let images = NSCache<NSURL, UIImage>()
    @ObservationIgnored private let source = PhotoTokenSource()
    @ObservationIgnored private let vault: PhotoVault

    private init() {
        let source = source
        vault = PhotoVault { PhotoStore(origin: AppConfig.baseURL, token: { await source.current() }) }
    }

    func configure(token: @escaping @Sendable () async -> String?) {
        source.set(token)
        clear()
    }

    func image(for url: URL) -> UIImage? { images.object(forKey: url as NSURL) }

    func load(_ url: URL) async -> UIImage? {
        if let image = image(for: url) { return image }
        let lease = vault.lease()
        guard let data = await lease.store.data(for: url), vault.isCurrent(lease), let image = UIImage(data: data) else { return nil }
        images.setObject(image, forKey: url as NSURL)
        return image
    }

    func clear() {
        vault.rotate()
        images.removeAllObjects()
        epoch += 1
    }
}

struct MyPublicPageScreen: View {
    let account: Account
    @Environment(SessionStore.self) private var session

    var body: some View {
        Loaded(load: { () async throws(APIError) in try await session.api.run(.getCoachSettings, NoInput()) }, reloadsOnDataChange: false) { settings, _ in
            ProviderScreen(slug: settings.slug, account: account)
        }
    }
}
