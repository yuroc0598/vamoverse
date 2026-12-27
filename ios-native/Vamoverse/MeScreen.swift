import PhotosUI
import AVFoundation
import SwiftUI
import VamoKit

struct MeScreen: View {
    let account: Account
    var back: (() -> Void)? = nil
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    private var store: MeSnapshotStore { navigator.meStore }

    struct Data: Sendable {
        let page: MePage
        let details: AccountDetails

        func replacing(findVisibility: FindVisibility) -> Data { Data(page: page, details: details.replacing(findVisibility: findVisibility)) }
    }

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            try await store.load(session)
        }) { _, reload in
            MeContent(account: session.account ?? account, store: store, reload: reload, back: back)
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
    var back: (() -> Void)? = nil
    @Environment(SessionStore.self) private var session

    var body: some View {
        if let data = store.visible(for: meScope(session)) {
            MeProfileScreen(account: account, data: data, store: store, reload: reload, back: back)
        } else {
            Color.clear
        }
    }
}

struct SettingsScreen: View {
    let store: MeSnapshotStore
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(spacing: 0) {
            SettingsHeader(back: { dismiss() })
            Group {
                if let data = store.visible(for: meScope(session)) {
                    SettingsContent(data: data, store: store, reload: { await store.refresh(session) })
                } else {
                    Color.clear
                }
            }
        }
        .tint(EP.ink)
        .environment(\.colorScheme, .light)
        .background(EP.syslineCard.ignoresSafeArea())
        .toolbar(.hidden, for: .navigationBar)
        .task { await store.refresh(session) }
    }
}

private struct SettingsHeader: View {
    let back: () -> Void

    var body: some View {
        HStack(spacing: 0) {
            Button(action: back) {
                Image(systemName: "chevron.left")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Color.primary)
                    .frame(width: 44, height: 44)
                    .accessibilityHidden(true)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Back")
            .accessibilityIdentifier("epPageBack")
            Spacer(minLength: 0)
            Text("Settings")
                .font(.system(size: 17, weight: .bold))
                .foregroundStyle(Color.primary)
                .accessibilityIdentifier("epPageTitle")
            Spacer(minLength: 0)
            Color.clear.frame(width: 44, height: 44).accessibilityHidden(true)
        }
        .frame(maxWidth: .infinity, minHeight: 52)
    }
}

private struct SettingsContent: View {
    let data: MeScreen.Data
    let store: MeSnapshotStore
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(CapabilitiesStore.self) private var capabilities
    @State private var providerSettings: ProviderSettings?
    @State private var reading: LegalDocument?

    private var settings: SettingsLayout { MeLayout(data.page).settings }
    private var topRows: [MePage.Row] { settings.top.filter { !["addChild", "parentalControls", "start", "password", "privacy", "terms", "privacyPolicy"].contains($0.key) } }

    private var accountRows: [AnyView] {
        var rows = [
            AnyView(SvgSettingsRow(link: .accountSecurity, title: "Password", strokes: SettingsIconArt.keyRound, fills: SettingsIconArt.keyRoundFill, identifier: "me.password")),
            AnyView(SvgSettingsRow(link: .accountPrivacy, title: "Privacy", strokes: SettingsIconArt.shield, identifier: "me.privacy")),
        ]
        if let parentalControls = settings.parentalControls, session.account?.adultConfirmed == true {
            rows.append(AnyView(SvgSettingsRow(link: AppLink.parse(parentalControls.path), title: parentalControls.title, strokes: SettingsIconArt.userRoundCog, identifier: parentalControls.id, value: parentalControls.detail)))
        }
        return rows
    }

    private var generalRows: [AnyView] {
        var rows: [AnyView] = settings.general.compactMap { item in
            switch item {
            case .link(let entry): AnyView(SvgSettingsRow(link: AppLink.parse(entry.path), title: entry.title, strokes: serverRowArt(for: entry.id), identifier: entry.id, value: entry.detail))
            case .visibility: nil
            }
        }
        if capabilities.enabled(.connector) {
            rows.append(AnyView(SvgSettingsRow(link: .aiConnect, title: ConnectorCopy.settingsRow, strokes: SettingsIconArt.sparkles, identifier: "settings.connectAgents")))
        }
        return rows
    }

    private var coachingRows: [AnyView] {
        settings.coaching.map { entry in
            AnyView(SvgSettingsRow(link: AppLink.parse(entry.path), title: coachTitle(for: entry) ?? entry.title, strokes: serverRowArt(for: entry.id), identifier: entry.id, value: coachValue(for: entry)))
        }
    }

    private func serverRowArt(for id: String) -> [String]? {
        switch id {
        case "settings.homeCourts": return SettingsIconArt.mapPin
        case "settings.coachGap": return SettingsIconArt.timer
        case "settings.cancelRules": return SettingsIconArt.calendarX
        case "me.notifications": return SettingsIconArt.bell
        case "me.calendarSync": return SettingsIconArt.calendarCheck
        default: return nil
        }
    }

    private var hitterOnly: Bool {
        providerSettings.map { $0.offersHitting && !$0.offersCoaching } ?? false
    }

    private func coachTitle(for entry: SettingsEntry) -> String? {
        if entry.id == "settings.coachGap" && hitterOnly { return "Time between sessions" }
        return nil
    }

    private func coachValue(for entry: SettingsEntry) -> String? {
        switch entry.id {
        case "settings.homeCourts": return entry.detail ?? "Add"
        case "settings.coachGap": return entry.detail ?? "None"
        case "settings.cancelRules":
            if let window = providerSettings?.cancelWindowHours {
                if window == 0 { return "Any time" }
                return "\(window) hour\(window == 1 ? "" : "s")"
            }
            return entry.detail
        default: return entry.detail
        }
    }

    private var versionFooter: String {
        let info = Bundle.main.infoDictionary
        let buildNumber = info?["CFBundleVersion"] as? String ?? ""
        return "Vamoverse build \(buildNumber)"
    }

    private func loadProviderSettings() async {
        guard session.account?.isProvider == true else { return }
        do throws(APIError) {
            providerSettings = try await session.api.run(.getCoachSettings, NoInput())
        } catch {}
    }

    private var helpRows: [AnyView] {
        var rows = [AnyView(SvgSettingsRow(link: .help, title: "Help & support", strokes: SettingsIconArt.headset, identifier: "me.help"))]
        let documents = LegalDocument.documents(base: session.api.baseURL)
        if let terms = documents.first(where: { $0.title == "Terms" }) {
            rows.append(svgLegalRow(title: "Terms of Service", strokes: SettingsIconArt.scrollText, identifier: "me.terms", document: terms))
        }
        if let privacy = documents.first(where: { $0.title == "Privacy" }) {
            rows.append(svgLegalRow(title: "Privacy Policy", strokes: SettingsIconArt.fileText, identifier: "me.privacyPolicy", document: privacy))
        }
        return rows
    }

    private func svgLegalRow(title: String, strokes: [String], identifier: String, document: LegalDocument) -> AnyView {
        AnyView(Button { reading = document } label: {
            SvgRowLabel(title: title, strokes: strokes)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier))
    }

    private var actionRows: [AnyView] {
        var rows: [AnyView] = []
        if let signOut = settings.signOut { rows.append(AnyView(SvgSignOutRow(row: signOut))) }
        if let delete = settings.delete { rows.append(AnyView(MeRow(row: delete))) }
        return rows
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                if !topRows.isEmpty {
                    WhiteCard(rows: topRows.map { AnyView(MeRow(row: $0)) }).padding(.top, 8)
                }
                WhiteCard(rows: accountRows).padding(.top, topRows.isEmpty ? 8 : 20)
                if !coachingRows.isEmpty {
                    WhiteCard(rows: coachingRows).padding(.top, 20)
                }
                if !generalRows.isEmpty {
                    WhiteCard(rows: generalRows).padding(.top, 20)
                }
                WhiteCard(rows: helpRows).padding(.top, 20)
                if !actionRows.isEmpty {
                    WhiteCard(rows: actionRows, dividerLeading: 0).padding(.top, 20)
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
        .navigationDestination(item: $reading) { document in
            LegalDocumentScreen(document: document)
        }
    }
}

struct PrivacyScreen: View {
    let store: MeSnapshotStore
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(spacing: 0) {
            AccountPageHeader(title: "Privacy", back: { dismiss() }, backId: "privacy.back")
            Group {
                if let data = store.visible(for: meScope(session)) {
                    PrivacyContent(data: data, store: store, reload: { await store.refresh(session) })
                } else {
                    Color.clear
                }
            }
        }
        .tint(EP.ink)
        .environment(\.colorScheme, .light)
        .background(EP.syslineCard.ignoresSafeArea())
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
            WhiteCard(rows: privacyRows, dividerLeading: 16)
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

    private var privacyRows: [AnyView] {
        var rows = settings.privacy.map { item -> AnyView in
            switch item {
            case .link(let entry):
                return AnyView(NavigationLink(value: AppLink.parse(entry.path)) {
                    EPRowLabel(title: entry.title, minHeight: 56) { SvgChevron() }
                }
                .accessibilityIdentifier(entry.id))
            case .visibility:
                return AnyView(FindVisibilityRow(current: data.details.findVisibility) { choosingVisibility = true })
            }
        }
        if let showName = data.details.showNameInNewGroups {
            rows.append(AnyView(ShowNameInNewGroupsRow(current: showName, store: store)))
        }
        return rows
    }
}

private struct SvgRowLabel: View {
    let title: String
    let strokes: [String]?
    var fills: [String] = []
    var value: String? = nil

    var body: some View {
        HStack(spacing: 12) {
            if let strokes {
                ZStack {
                    SvgPathShape(data: strokes)
                        .stroke(EP.iconPlain, style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
                        .frame(width: 24, height: 24)
                    if !fills.isEmpty {
                        SvgPathShape(data: fills)
                            .fill(EP.iconPlain)
                            .frame(width: 24, height: 24)
                    }
                }
                .frame(width: 24, alignment: .leading)
                .accessibilityHidden(true)
            } else {
                Color.clear.frame(width: 24, height: 1).accessibilityHidden(true)
            }
            Text(title).font(.body).foregroundStyle(EP.text(.primary, on: .white))
                .frame(maxWidth: .infinity, alignment: .leading)
            HStack(spacing: 6) {
                if let value { Text(value).font(.subheadline).foregroundStyle(EP.text(.secondary, on: .white)).lineLimit(1) }
                SvgChevron()
            }
        }
        .frame(minHeight: 56, alignment: .leading)
        .contentShape(Rectangle())
    }
}

private struct SvgSettingsRow: View {
    let link: AppLink
    let title: String
    let strokes: [String]?
    var fills: [String] = []
    let identifier: String
    var value: String? = nil

    var body: some View {
        NavigationLink(value: link) {
            SvgRowLabel(title: title, strokes: strokes, fills: fills, value: value)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }
}

struct SvgChevron: View {
    var body: some View {
        Image(systemName: "chevron.right")
            .font(.system(size: 13, weight: .light))
            .foregroundStyle(EP.text(.secondary, on: .white))
            .accessibilityHidden(true)
    }
}

struct WhiteCard: View {
    let rows: [AnyView]
    var dividerLeading: CGFloat = 52
    var footer: AnyView? = nil
    var topPadding: CGFloat = 0

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 16, style: .continuous)
        VStack(spacing: 0) {
            ForEach(Array(rows.enumerated()), id: \.offset) { index, row in
                if index > 0 { Rectangle().fill(EP.hairline).frame(height: EmeraldPearl.Geometry.hairline).padding(.leading, dividerLeading) }
                row.padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
            }
            if let footer { footer.padding(.horizontal, EmeraldPearl.Geometry.sheetPadding).padding(.top, 16).padding(.bottom, 16) }
        }
        .padding(.top, topPadding)
        .background(shape.fill(EP.white))
        .clipShape(shape)
        .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
    }
}

private struct SvgSignOutRow: View {
    let row: MePage.Row
    @Environment(SessionStore.self) private var session
    @State private var askingSignOut = false

    var body: some View {
        Button(role: .destructive) { askingSignOut = true } label: {
            Text(row.title).foregroundStyle(Color.primary).frame(maxWidth: .infinity, minHeight: 44, alignment: .center)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("settings.signOut")
        .alert("Sign out?", isPresented: $askingSignOut) {
            Button("Cancel", role: .cancel) {}
            Button("Sign out", role: .destructive) { session.signOut() }
        } message: {
            Text("End this session on this device.")
        }
    }
}

private enum SettingsIconArt {
    static let credit = "Lucide icons, ISC License, Lucide contributors. Arcs pre-converted to cubics."
    static let keyRound = ["M2.586 17.414C2.211 17.789 2 18.298 2 18.828L2 21C2 21.552 2.448 22 3 22L6 22C6.552 22 7 21.552 7 21L7 20C7 19.448 7.448 19 8 19L9 19C9.552 19 10 18.552 10 18L10 17C10 16.448 10.448 16 11 16L11.172 16C11.702 16 12.211 15.789 12.586 15.414L13.4 14.6C16.262 15.597 19.434 14.484 21.044 11.916C22.655 9.349 22.278 6.009 20.134 3.866C17.991 1.722 14.651 1.345 12.084 2.956C9.516 4.566 8.403 7.738 9.4 10.6Z"]
    static let keyRoundFill = ["M17 7.5C17 7.776 16.776 8 16.5 8C16.224 8 16 7.776 16 7.5C16 7.224 16.224 7 16.5 7C16.776 7 17 7.224 17 7.5Z"]
    static let shield = ["M20 13C20 18 16.5 20.5 12.34 21.95C12.122 22.024 11.886 22.02 11.67 21.94C7.5 20.5 4 18 4 13L4 6C4 5.448 4.448 5 5 5C7 5 9.5 3.8 11.24 2.28C11.678 1.906 12.322 1.906 12.76 2.28C14.51 3.81 17 5 19 5C19.552 5 20 5.448 20 6Z"]
    static let userRoundCog = ["M2 21C2 18.446 3.22 16.046 5.282 14.54C7.344 13.034 10.001 12.603 12.434 13.38", "M15 8C15 10.761 12.761 13 10 13C7.239 13 5 10.761 5 8C5 5.239 7.239 3 10 3C12.761 3 15 5.239 15 8Z", "M21 18C21 19.657 19.657 21 18 21C16.343 21 15 19.657 15 18C15 16.343 16.343 15 18 15C19.657 15 21 16.343 21 18Z", "M19.5 14.3L19.1 15.2", "M16.9 20.8L16.5 21.7", "M21.7 19.5L20.8 19.1", "M15.2 16.9L14.3 16.5", "M21.7 16.5L20.8 16.9", "M15.2 19.1L14.3 19.5", "M19.5 21.7L19.1 20.8", "M16.9 15.2L16.5 14.3"]
    static let mapPin = ["M20 10C20 14.993 14.461 20.193 12.601 21.799C12.245 22.067 11.755 22.067 11.399 21.799C9.539 20.193 4 14.993 4 10C4 5.582 7.582 2 12 2C16.418 2 20 5.582 20 10", "M15 10C15 11.657 13.657 13 12 13C10.343 13 9 11.657 9 10C9 8.343 10.343 7 12 7C13.657 7 15 8.343 15 10Z"]
    static let timer = ["M10 2L14 2", "M12 14L15 11", "M20 14C20 18.418 16.418 22 12 22C7.582 22 4 18.418 4 14C4 9.582 7.582 6 12 6C16.418 6 20 9.582 20 14Z"]
    static let calendarX = ["M8 2L8 6", "M16 2L16 6", "M5 4H19C20.105 4 21 4.895 21 6V20C21 21.105 20.105 22 19 22H5C3.895 22 3 21.105 3 20V6C3 4.895 3.895 4 5 4Z", "M3 10L21 10", "M14 14L10 18", "M10 14L14 18"]
    static let bell = ["M10.268 21C10.625 21.619 11.286 22 12 22C12.714 22 13.375 21.619 13.732 21", "M3.262 15.326C2.995 15.619 2.926 16.041 3.086 16.403C3.245 16.766 3.604 17 4 17L20 17C20.396 17 20.755 16.767 20.915 16.405C21.075 16.042 21.006 15.62 20.74 15.327C19.41 13.956 18 12.499 18 8C18 4.686 15.314 2 12 2C8.686 2 6 4.686 6 8C6 12.499 4.589 13.956 3.262 15.326"]
    static let calendarCheck = ["M8 2L8 6", "M16 2L16 6", "M5 4H19C20.105 4 21 4.895 21 6V20C21 21.105 20.105 22 19 22H5C3.895 22 3 21.105 3 20V6C3 4.895 3.895 4 5 4Z", "M3 10L21 10", "M9 16L11 18L15 14"]
    static let sparkles = ["M9.937 15.5C9.755 14.795 9.205 14.245 8.5 14.063L2.365 12.481C2.15 12.42 2.002 12.224 2.002 12C2.002 11.776 2.15 11.58 2.365 11.519L8.5 9.936C9.205 9.754 9.755 9.204 9.937 8.5L11.519 2.365C11.579 2.149 11.776 2 12 2C12.225 2 12.422 2.149 12.482 2.365L14.063 8.5C14.245 9.205 14.795 9.755 15.5 9.937L21.635 11.518C21.852 11.578 22.002 11.775 22.002 12C22.002 12.225 21.852 12.422 21.635 12.482L15.5 14.063C14.795 14.245 14.245 14.795 14.063 15.5L12.481 21.635C12.421 21.851 12.224 22 12 22C11.775 22 11.578 21.851 11.518 21.635Z", "M20 3L20 7", "M22 5L18 5", "M4 17L4 19", "M5 18L3 18"]
    static let headset = ["M3 11L6 11C7.105 11 8 11.895 8 13L8 16C8 17.105 7.105 18 6 18L5 18C3.895 18 3 17.105 3 16L3 11ZM3 11C3 6.029 7.029 2 12 2C16.971 2 21 6.029 21 11M21 11L21 16C21 17.105 20.105 18 19 18L18 18C16.895 18 16 17.105 16 16L16 13C16 11.895 16.895 11 18 11L21 11Z", "M21 16L21 18C21 20.209 19.209 22 17 22L12 22"]
    static let scrollText = ["M15 12L10 12", "M15 8L10 8", "M19 17L19 5C19 3.895 18.105 3 17 3L4 3", "M8 21L20 21C21.105 21 22 20.105 22 19L22 18C22 17.448 21.552 17 21 17L11 17C10.448 17 10 17.448 10 18L10 19C10 20.105 9.105 21 8 21C6.895 21 6 20.105 6 19L6 5C6 3.895 5.105 3 4 3C2.895 3 2 3.895 2 5L2 7C2 7.552 2.448 8 3 8L6 8"]
    static let fileText = ["M15 2L6 2C4.895 2 4 2.895 4 4L4 20C4 21.105 4.895 22 6 22L18 22C19.105 22 20 21.105 20 20L20 7Z", "M14 2L14 6C14 7.105 14.895 8 16 8L20 8", "M10 9L8 9", "M16 13L8 13", "M16 17L8 17"]
}

struct LegalScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var reading: LegalDocument?

    var body: some View {
        VStack(spacing: 0) {
            AccountPageHeader(title: "Terms & privacy", back: { dismiss() }, backId: "legal.back")
            ScrollView {
                WhiteCard(rows: LegalDocument.documents(base: session.api.baseURL).map { document in
                    AnyView(Button { reading = document } label: {
                        EPRowLabel(title: "Read \(document.displayTitle)", minHeight: 56) { SvgChevron() }
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("legal.\(document.title.lowercased())"))
                }, dividerLeading: 16)
                .padding(.vertical, 12)
            }
            .background(EP.syslineCard.ignoresSafeArea())
        }
        .tint(EP.ink)
        .environment(\.colorScheme, .light)
        .background(EP.syslineCard.ignoresSafeArea())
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
        case .everyone: "Anyone on Vamoverse can find you."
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
            EPRowLabel(title: "Who can find you", subtitle: current.label, minHeight: 56) { SvgChevron() }
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Who can find you")
        .accessibilityValue(current.label)
        .accessibilityIdentifier("me.findVisibility")
    }
}

struct FindVisibilityScreen: View {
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
                Text(shown.savedText + (session.account?.isProvider == true && shown != .everyone ? " Lessons and classes you offer stay in Find." : ""))
                    .font(.footnote)
                    .foregroundStyle(SagePaint.secondaryText)
                    .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("me.findVisibility.line")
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
                if SaveEffects.mayToast(startedFor: viewer, current: current, visible: visible) { toasts.success("Updated.") }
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
        VStack(alignment: .leading, spacing: 8) {
            EPRowLabel(title: "Show your name and photo in new groups", minHeight: 56) {
                SwitchButton(on: choice.shown, action: { pick(!choice.shown) }, label: "Show your name and photo in new groups")
                    .disabled(choice.isSaving)
                    .accessibilityIdentifier("me.showNameInNewGroups")
            }
            Text("When off, other members see a random nickname like Calm Otter and no profile photo. The host still sees your name and photo. When you host, everyone sees your name and photo. Groups you already joined stay as they are.")
                .font(.footnote)
                .foregroundStyle(SagePaint.secondaryText)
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
    var badgeLight = false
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
                            .foregroundStyle(badgeLight ? Color(hex: 0x1D2124) : .white)
                            .padding(max(4, size * 0.08))
                            .background(Circle().fill(badgeLight ? Color.white : Color.accentColor))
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
        .alert(mine ? "Remove photo?" : "Remove \(first)’s photo?", isPresented: $confirmRemove) {
            Button("Cancel", role: .cancel) {}
            Button("Remove", role: .destructive) { Task { await remove() } }
        } message: {
            Text("Your initials will appear in place of your photo.")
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
    var light = false
    var fill: Color? = nil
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
            AvatarClipShape(corner: corner).fill(fill ?? (light ? Color.white : (selected ? Color.white.opacity(0.3) : Color.accentColor.opacity(0.15))))
            Text(initials).font(.system(size: size * 0.36, weight: .semibold)).foregroundStyle(fill != nil ? Color(hex: 0x24473B) : (light ? Color(hex: 0x24473B) : (selected ? Color.white : Color.accentColor)))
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
