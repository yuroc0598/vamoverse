import AuthenticationServices
import SwiftUI
import VamoKit

struct CalendarScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession
    @State private var apple = AppleCalendarStore()
    @State private var connections: [String: SyncConnection] = [:]
    @State private var loaded = false
    @State private var feed: CalendarFeed?
    @State private var choosing: CalendarSyncProvider?
    @State private var syncChoice: SyncChoice?
    @State private var disconnecting: CalendarSyncProvider?
    @State private var resetting = false
    @State private var leaving: CalendarSyncProvider?

    var body: some View {
        EPPageScreen(title: nil, header: { EPPageHeader(title: "Calendar sync", back: { navigator.pop() }) }) {
            ScrollView {
                VStack(spacing: 16) {
                    EPGroupedCard {
                        ForEach(Array(CalendarSyncProvider.allCases.enumerated()), id: \.element) { index, provider in
                            if index > 0 { EPCardDivider() }
                            providerRow(provider)
                            if provider == .apple, let off = appleOffHint {
                                Text(off).font(.footnote).epText(.secondary).fixedSize(horizontal: false, vertical: true)
                            }
                        }
                    }
                    if let feed { privateLinkSection(feed) }
                }
                .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
                .padding(.vertical, 12)
            }
            .refreshable { await reload() }
        }
        .task {
            apple.statusRefresh()
            await reload()
        }
        .navigationDestination(item: $choosing) { provider in
            CalendarChooseScreen(provider: provider, calendars: apple.calendars, activeTitle: activeTitle(provider), accessHint: apple.accessRequested && !apple.accessGranted, notice: chooseNotice(provider)) { calendar in
                await pick(provider, calendar: calendar)
            }
        }
        .navigationDestination(item: $syncChoice) { choice in
            SyncChoiceScreen(provider: choice.provider, grant: choice.grant, problem: choice.problem, row: row(choice.provider), api: session.api) {
                toasts.success(CalendarSyncCopy.connectedToast); syncChoice = nil; await reload()
            }
        }
        .overlay {
            if let provider = disconnecting {
                EPConfirmCard(title: CalendarSyncCopy.disconnectTitle, message: CalendarSyncCopy.disconnectMessage, actionLabel: CalendarSyncCopy.disconnect, cardId: "calendar.disconnect.card", goId: "calendar.disconnect.go", backId: "calendar.disconnect.back", onAction: { Task { await disconnect(provider) } }, onBack: { disconnecting = nil })
            } else if resetting {
                EPConfirmCard(title: CalendarSyncCopy.resetTitle, message: CalendarSyncCopy.resetMessage, actionLabel: CalendarSyncCopy.resetLink, cardId: "calendar.reset.card", goId: "calendar.reset.go", backId: "calendar.reset.back", onAction: { Task { await resetLink() } }, onBack: { resetting = false })
            }
        }
        .navigationBarBackButtonHidden(true)
        .toolbar(.hidden, for: .navigationBar)
    }

    private func reload() async {
        if let list = await perform(session, toasts, refresh: false, { () async throws(APIError) in
            try await session.api.run(.getSyncConnections, NoInput())
        }) {
            connections = Dictionary(uniqueKeysWithValues: list.providers.map { ($0.provider, $0) })
            loaded = true
        }
        if let made = await perform(session, toasts, refresh: false, { () async throws(APIError) in
            try await session.api.run(.createCalendarFeed, NoInput())
        }) {
            feed = made
        }
    }

    private var userId: String? { session.account?.userId }

    private var appleOffHint: String? { apple.binding(userId: userId) != nil && !apple.accessGranted ? CalendarSyncCopy.accessOff : nil }

    private func row(_ provider: CalendarSyncProvider) -> SyncConnection? { connections[provider.rawValue] }

    private func chooseNotice(_ provider: CalendarSyncProvider) -> String? {
        guard provider == .apple else { return nil }
        if let missing = apple.missingTitle(userId: userId) { return CalendarSyncCopy.deletedCalendar(missing) }
        return CalendarSyncCopy.promiseLine
    }

    private func activeTitle(_ provider: CalendarSyncProvider) -> String? {
        if provider == .apple, apple.missingTitle(userId: userId) == nil { return apple.binding(userId: userId)?.title }
        return nil
    }

    private func subtitle(_ provider: CalendarSyncProvider) -> String {
        if provider == .apple {
            if let bound = apple.binding(userId: userId), apple.missingTitle(userId: userId) == nil, apple.accessGranted { return CalendarSyncCopy.connectedLabel(bound.title) }
            return CalendarSyncCopy.notConnected
        }
        guard let found = row(provider), found.available else { return CalendarSyncCopy.notConnected }
        switch found.state {
        case .notConnected, .chooseCalendar, .calendarGone: return CalendarSyncCopy.notConnected
        case .connected: return CalendarSyncCopy.connectedLabel(found.calendarName ?? "")
        case .needsPermission: return CalendarSyncCopy.signInAgain(found.calendarName ?? "")
        }
    }

    private func subtitleText(_ provider: CalendarSyncProvider) -> some View {
        let red = provider != .apple && row(provider)?.available == true && row(provider)?.state == .needsPermission
        return Text(subtitle(provider)).font(.system(size: 13)).lineLimit(red ? 2 : 1).foregroundStyle(red ? Color(hex: 0xA7202D) : EP.text(.secondary, on: .white))
    }

    private func isConnected(_ provider: CalendarSyncProvider) -> Bool {
        if provider == .apple {
            return apple.binding(userId: userId) != nil && apple.missingTitle(userId: userId) == nil && apple.accessGranted
        }
        return row(provider)?.available == true && row(provider)?.state == .connected
    }

    private func needsSignIn(_ provider: CalendarSyncProvider) -> Bool {
        row(provider)?.state == .needsPermission && row(provider)?.available == true
    }

    private func connectButton(_ provider: CalendarSyncProvider) -> some View {
        Button { Task { await connect(provider) } } label: {
            Text(CalendarSyncCopy.connect).font(.system(size: 15, weight: .semibold)).foregroundStyle(EP.green).lineLimit(1)
                .frame(minWidth: 73, minHeight: 43)
                .overlay(RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.buttonRadius, style: .continuous).strokeBorder(EP.green, lineWidth: EmeraldPearl.Geometry.buttonBorder))
        }
        .buttonStyle(.plain).disabled(leaving == provider || (provider != .apple && !loaded))
        .accessibilityIdentifier("calendar.\(provider.rawValue).connect")
    }

    private func switchButton(_ provider: CalendarSyncProvider) -> some View {
        Button { Task { if provider == .apple { await connect(provider) } else { syncChoice = SyncChoice(provider: provider) } } } label: {
            Text(CalendarSyncCopy.switch).lineLimit(1)
        }
            .buttonStyle(EPButtonStyle(role: .secondary, fillsWidth: false))
            .accessibilityIdentifier("calendar.\(provider.rawValue).switch")
    }

    private func disconnectButton(_ provider: CalendarSyncProvider) -> some View {
        Button { disconnecting = provider } label: {
            Text(CalendarSyncCopy.disconnect).font(.system(size: 15, weight: .semibold)).foregroundStyle(EP.green).lineLimit(1)
                .padding(.horizontal, 12)
                .frame(minHeight: 44)
                .overlay(RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.buttonRadius, style: .continuous).strokeBorder(EP.green, lineWidth: EmeraldPearl.Geometry.buttonBorder))
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("calendar.\(provider.rawValue).disconnect")
    }

    @ViewBuilder
    private func providerRow(_ provider: CalendarSyncProvider) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: "calendar").foregroundStyle(EP.text(.secondary, on: .white)).frame(width: 24).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(provider.title).font(.system(size: 17, weight: .semibold)).epText(.primary).lineLimit(2)
                subtitleText(provider)
                if isConnected(provider) {
                    HStack(spacing: 12) { Spacer(minLength: 0); switchButton(provider); disconnectButton(provider) }
                } else if provider != .apple && needsSignIn(provider) {
                    HStack(spacing: 12) { Spacer(minLength: 0); connectButton(provider); disconnectButton(provider) }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if !isConnected(provider) && (provider == .apple || !needsSignIn(provider)) {
                connectButton(provider)
            }
        }
        .frame(minHeight: 61)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("calendar.\(provider.rawValue)")
    }

    private func privateLinkSection(_ feed: CalendarFeed) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(CalendarSyncCopy.privateTitle).font(.system(size: 13, weight: .semibold)).epText(.secondary)
            Text(CalendarSyncCopy.privateBlurb).font(.system(size: 13)).epText(.secondary)
            linkButton(CalendarSyncCopy.copyLink, id: "calendar.link.copy") {
                UIPasteboard.general.string = feed.httpsUrl.absoluteString
                toasts.success(Labels.shared.calendar("copied"))
            }
            linkButton(CalendarSyncCopy.resetLink, id: "calendar.link.reset") { resetting = true }
        }
        .padding(.horizontal, 4)
    }

    private func linkButton(_ title: String, id: String, run: @escaping () -> Void) -> some View {
        Button(action: run) {
            Text(title).font(.system(size: 17, weight: .semibold)).foregroundStyle(EP.green)
                .frame(maxWidth: .infinity, minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(id)
    }

    private func connect(_ provider: CalendarSyncProvider) async {
        if provider == .apple {
            await apple.refresh()
            choosing = provider
            return
        }
        guard loaded else { return }
        let found = row(provider)
        if found?.available != true || found?.state == .chooseCalendar || found?.state == .calendarGone { syncChoice = SyncChoice(provider: provider); return }
        await authorize(provider)
    }

    private func authorize(_ provider: CalendarSyncProvider) async {
        leaving = provider
        defer { leaving = nil }
        do {
            let auth = try await session.api.run(.authorizeSyncConnection, SyncAuthorizeInput(provider))
            let returned = try await webAuthenticationSession.authenticate(using: auth.authorizeUrl, callbackURLScheme: "vamoverse", preferredBrowserSession: .ephemeral)
            let parsed = parseSyncAuthReturn(returned)
            syncChoice = SyncChoice(provider: provider, grant: parsed.grant, problem: parsed.problem)
        } catch let error as ASWebAuthenticationSessionError where error.code == .canceledLogin {
        } catch {
            if (error as? APIError)?.reason == "calendar_not_configured" { syncChoice = SyncChoice(provider: provider) }
            else if let api = error as? APIError { session.handle(api); toasts.error(api) }
        }
    }

    private func pick(_ provider: CalendarSyncProvider, calendar: CalendarDeviceCalendar) async {
        choosing = nil
        guard provider == .apple else { return }
        await apple.switchTo(calendar, userId: userId ?? "")
        await apple.syncIfBound(api: session.api, userId: userId ?? "")
        toasts.success(CalendarSyncCopy.connectedToast)
    }

    private func disconnect(_ provider: CalendarSyncProvider) async {
        disconnecting = nil
        if provider == .apple {
            await apple.disconnect(userId: userId ?? "")
        } else {
            guard await perform(session, toasts, refresh: false, { () async throws(APIError) in
                try await session.api.run(.removeSyncConnection, SyncPathInput(provider))
            }) != nil else { return }
        }
        toasts.success(CalendarSyncCopy.disconnectedToast)
        await reload()
    }

    private func resetLink() async {
        resetting = false
        if let made = await perform(session, toasts, refresh: false, { () async throws(APIError) in
            try await session.api.run(.resetCalendarFeed, NoInput())
        }) {
            feed = made
            toasts.success(CalendarSyncCopy.newLinkReady)
        }
    }
}

private struct CalendarChooseScreen: View {
    @Environment(\.dismiss) private var dismiss
    let provider: CalendarSyncProvider
    let calendars: [CalendarDeviceCalendar]
    let activeTitle: String?
    let accessHint: Bool
    let notice: String?
    let pick: (CalendarDeviceCalendar) async -> Void

    var body: some View {
        EPPageScreen(title: nil, header: { EPPageHeader(title: provider.title, back: { dismiss() }) }) {
            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    Text(CalendarSyncCopy.chooseCalendar).font(.subheadline).epText(.secondary)
                        .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding).accessibilityIdentifier("calendar.choose.subtitle")
                    if let notice {
                        Text(notice).font(.subheadline).epText(.secondary)
                            .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding).accessibilityIdentifier("calendar.choose.notice")
                    }
                    EPGroupedCard {
                        if calendars.isEmpty {
                            Text(CalendarSyncCopy.noCalendars).font(.subheadline).epText(.secondary)
                                .padding(.vertical, 10).accessibilityIdentifier("calendar.choose.empty")
                            if accessHint {
                                Text(CalendarSyncCopy.accessOff).font(.footnote).epText(.secondary).fixedSize(horizontal: false, vertical: true)
                            }
                        } else {
                            ForEach(Array(calendars.enumerated()), id: \.element) { index, calendar in
                                if index > 0 { EPCardDivider() }
                                Button { Task { await pick(calendar) } } label: {
                                    EPRowLabel(title: calendar.title, symbol: "calendar") { EPChevron() }
                                }
                                .buttonStyle(.plain).accessibilityIdentifier("calendar.choose.\(index)")
                            }
                        }
                    }
                    .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
                    if let activeTitle {
                        Text(CalendarSyncCopy.connectedLabel(activeTitle)).font(.subheadline).epText(.secondary)
                            .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding).accessibilityIdentifier("calendar.choose.active")
                    }
                }
                .padding(.vertical, 12)
            }
        }
    }
}

private struct SyncChoiceScreen: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession
    @State private var engine: SyncChoiceEngine

    init(provider: CalendarSyncProvider, grant: String?, problem: String?, row: SyncConnection?, api: APIClient, done: @escaping @MainActor () async -> Void) {
        _engine = State(initialValue: SyncChoiceEngine(api: api, provider: provider, row: row, grant: grant, problem: problem, onConnected: done))
    }

    var body: some View {
        EPPageScreen(title: nil, header: { EPPageHeader(title: engine.provider.title, back: { dismiss() }) }) {
            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    Text(CalendarSyncCopy.chooseCalendar).font(.subheadline).epText(.secondary)
                        .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding).accessibilityIdentifier("calendar.choose.subtitle")
                    switch engine.mode {
                    case .loading:
                        EmptyView()
                    case .setup:
                        noteBlock(CalendarSyncCopy.notSetupNote(engine.provider.title), button: nil, retry: false)
                    case .problem(let sentence):
                        noteBlock(sentence, button: CalendarSyncCopy.tryAgain, retry: false)
                    case .permission:
                        noteBlock(CalendarSyncCopy.signInAgain(engine.row?.calendarName ?? engine.active ?? ""), button: CalendarSyncCopy.connect, retry: false)
                    case .loadFailed:
                        noteBlock(CalendarSyncCopy.loadFailed, button: CalendarSyncCopy.tryAgain, retry: true)
                    case .chooseFailed:
                        noteBlock(CalendarSyncCopy.failed, button: CalendarSyncCopy.tryAgain, retry: true)
                    case .list:
                        if let notice = engine.notice {
                            Text(notice).font(.subheadline).epText(.secondary)
                                .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding).accessibilityIdentifier("calendar.choose.notice")
                        }
                        EPGroupedCard {
                            if engine.calendars.isEmpty {
                                Text(CalendarSyncCopy.noCalendars).font(.subheadline).epText(.secondary)
                                    .padding(.vertical, 10).accessibilityIdentifier("calendar.choose.empty")
                            } else {
                                ForEach(Array(engine.calendars.enumerated()), id: \.offset) { index, option in
                                    if index > 0 { EPCardDivider() }
                                    Button { Task { await engine.pick(option) } } label: {
                                        EPRowLabel(title: option.name, symbol: "calendar") {
                                            if engine.choosingRef == option.ref {
                                                ProgressView().controlSize(.small)
                                            } else {
                                                EPChevron()
                                            }
                                        }
                                    }
                                    .buttonStyle(.plain).disabled(engine.choosingRef != nil)
                                    .accessibilityIdentifier("calendar.choose.\(index)")
                                }
                            }
                        }
                        .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
                        if let active = engine.active {
                            Text(CalendarSyncCopy.connectedLabel(active)).font(.subheadline).epText(.secondary)
                                .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding).accessibilityIdentifier("calendar.choose.active")
                        }
                    }
                }
                .padding(.vertical, 12)
            }
        }
        .task { await engine.load() }
    }

    @ViewBuilder
    private func noteBlock(_ text: String, button: String?, retry: Bool) -> some View {
        Text(text).font(.subheadline).epText(.secondary)
            .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding).accessibilityIdentifier("calendar.choose.notice")
        if let button {
            if retry {
                Button(button) { engine.retry() }
                    .buttonStyle(EPButtonStyle(role: .primary))
                    .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding).accessibilityIdentifier("calendar.choose.tryAgain")
            } else {
                Button(button) { Task { await reauthorize() } }
                    .buttonStyle(EPButtonStyle(role: .primary)).disabled(engine.busy)
                    .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding).accessibilityIdentifier("calendar.choose.tryAgain")
            }
        }
    }

    private func reauthorize() async {
        let web = webAuthenticationSession
        await engine.reauthorize { url in
            do {
                return try await web.authenticate(using: url, callbackURLScheme: "vamoverse", preferredBrowserSession: .ephemeral)
            } catch let error as ASWebAuthenticationSessionError where error.code == .canceledLogin { throw CancellationError() }
        }
    }
}
