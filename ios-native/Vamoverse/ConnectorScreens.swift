import SwiftUI
import VamoKit

private func attempt<T>(_ work: () async throws -> T) async -> T? {
    try? await work()
}

private func attempting<T>(_ work: () async throws(APIError) -> T) async -> Result<T, APIError> {
    do { return .success(try await work()) } catch { return .failure(error) }
}

private enum ConnectorDates {
    static func day(_ date: Date, now: Date = Date(), calendar: Calendar = Calendar.current) -> String {
        let fmt = DateFormatter()
        fmt.locale = Locale(identifier: "en_US")
        fmt.dateFormat = calendar.isDate(date, inSameDayAs: now) ? "'Today,' h:mm a" : "MMM d, h:mm a"
        return fmt.string(from: date)
    }

    static func shortDay(_ date: Date) -> String {
        let fmt = DateFormatter()
        fmt.locale = Locale(identifier: "en_US")
        fmt.dateFormat = "MMM d"
        return fmt.string(from: date)
    }

    static func justNow(_ date: Date, now: Date = Date()) -> Bool { now.timeIntervalSince(date) < 300 }

    static func connectedLine(connected: Date?, lastUsed: Date?) -> String {
        let when = connected.map(shortDay) ?? ""
        if let last = lastUsed {
            return "Connected \(when) · Last used \(justNow(last) ? "Just now" : day(last))"
        }
        return "Connected \(when) · Not used yet"
    }
}

struct ConnectorPage: View {
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(CapabilitiesStore.self) private var capabilities
    @Environment(\.scenePhase) private var phase
    @Environment(\.dismiss) private var dismiss
    @State private var clients: [ConnectorClientEntry] = []
    @State private var grants: [ConnectorGrant] = []
    @State private var role: ConnectorRole = .player
    @State private var stepsFor: ConnectorAgent?
    @State private var stepsEntry: ConnectorClientEntry?
    @State private var managing: ConnectorGrant?
    @State private var knownIds: Set<String> = []
    @State private var loaded = false
    @State private var loadError: APIError?
    @State private var notices: [DisconnectBanner] = []

    private struct DisconnectBanner: Identifiable, Equatable {
        let clientId: String
        let name: String
        let title: String
        let body: String
        var id: String { clientId }
    }

    private var knownAgents: Set<ConnectorAgent> {
        Set(displayGrants.compactMap { match($0).agent })
    }

    private var displayGrants: [ConnectorGrant] {
        var seen = Set<String>()
        return grants.filter { grant in
            let key = match(grant).agent?.rawValue ?? "other:\(grant.clientId)"
            guard !seen.contains(key) else { return false }
            seen.insert(key)
            return true
        }
    }

    private func match(_ grant: ConnectorGrant) -> (agent: ConnectorAgent?, name: String) {
        if let entry = clients.first(where: { $0.clientId == grant.clientId }), let agent = entry.agent {
            return (agent, agent.name)
        }
        let lowered = grant.clientName.lowercased()
        if let agent = ConnectorAgent.allCases.first(where: { $0 != .other && $0.name.lowercased() == lowered }) {
            return (agent, agent.name)
        }
        return (nil, grant.clientName)
    }

    private var addAgents: [ConnectorAgent] {
        ConnectorAgent.allCases.filter { agent in
            agent == .other ? !knownAgents.contains(.other) && !grants.contains(where: { match($0).agent == nil }) : !knownAgents.contains(agent)
        }
    }

    private func entry(for agent: ConnectorAgent) -> ConnectorClientEntry? {
        clients.first(where: { $0.agent == agent })
    }

    private func addGrant(_ grant: ConnectorGrant) {
        if let i = grants.firstIndex(where: { $0.clientId == grant.clientId }) {
            grants[i] = grant
        } else {
            grants.append(grant)
        }
        knownIds.insert(grant.clientId)
        stepsFor = nil
    }

    private func load() async {
        let api = session.api
        async let fetchedClients = attempting { () throws(APIError) in try await api.run(.listAvailableAgents, NoInput()) }
        async let fetchedGrants = attempting { () throws(APIError) in try await api.run(.listAgents, NoInput()) }
        async let settings = attempt { try await api.run(.getCoachSettings, NoInput()) }
        async let family = attempt { try await api.run(.listPlayers, NoInput()) }
        let builtin: [ConnectorClientEntry] = ConnectorAgent.allCases.map {
            ConnectorClientEntry(key: $0.rawValue, name: $0.name)
        }
        loadError = nil
        switch await fetchedClients {
        case .success(let list): clients = list.clients.isEmpty ? builtin : list.clients
        case .failure(let error): clients = []; loadError = error
        }
        switch await fetchedGrants {
        case .success(let list): grants = list.grants
        case .failure(let error): grants = []; loadError = error
        }
        let gotFamily = (await family) ?? []
        let hasJunior: Bool = {
            let me = session.account?.userId
            return gotFamily.contains(where: { $0.guardianUserId == me })
        }()
        if let settings = await settings {
            role = ConnectorRole.of(offersCoaching: settings.offersCoaching, offersHitting: settings.offersHitting, hasJunior: hasJunior)
        } else if hasJunior {
            role = .parent
        }
        loaded = true
    }

    private func refresh() async {
        let first = !loaded
        let before = knownIds
        await load()
        let after = Set(grants.map(\.clientId))
        for grant in grants where capabilities.enabled(.connector) && !first && !before.contains(grant.clientId) {
            let hit = match(grant)
            toasts.success(hit.agent.map(ConnectorCopy.connectedToast) ?? "Assistant connected")
        }
        knownIds = after
        if capabilities.enabled(.connector) {
            let remembered = ConnectorKnownGrants.load()
            for (clientId, name) in remembered where !after.contains(clientId) && !notices.contains(where: { $0.clientId == clientId }) {
                notices.append(DisconnectBanner(clientId: clientId, name: name, title: ConnectorCopy.disconnectTitle(name), body: ConnectorCopy.disconnectBody(name)))
            }
            ConnectorKnownGrants.save(grants)
        }
    }

    private func agentForNotice(_ notice: DisconnectBanner) -> (agent: ConnectorAgent, entry: ConnectorClientEntry?)? {
        if let entry = clients.first(where: { $0.clientId == notice.clientId }), let agent = entry.agent {
            return (agent, entry)
        }
        if let agent = ConnectorAgent.allCases.first(where: { $0.name == notice.name }) {
            return (agent, entry(for: agent))
        }
        return nil
    }

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: ConnectorCopy.pageTitle, back: { dismiss() })
        }) {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    Text(ConnectorCopy.intro)
                        .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        .padding(.horizontal, 17).padding(.top, 12)
                    if let loadFailure = loadError {
                        VStack(alignment: .leading, spacing: 8) {
                            Text(loadFailure.plainMessage)
                                .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                            Button("Try again") { Task { await refresh() } }
                                .buttonStyle(.borderless).font(.subheadline.weight(.semibold))
                                .accessibilityIdentifier("connect.retry")
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 17).padding(.top, 12)
                        .accessibilityIdentifier("connect.loadError")
                    } else {
                    ForEach(notices) { notice in
                        VStack(alignment: .leading, spacing: 4) {
                            Text(notice.title).font(.subheadline.weight(.semibold)).foregroundStyle(CalendarInkStyle())
                            Text(notice.body).font(.footnote).foregroundStyle(SagePaint.secondaryText)
                            if let found = agentForNotice(notice) {
                                Button { stepsFor = found.agent; stepsEntry = found.entry } label: { Text(ConnectorCopy.reconnect) }
                                    .buttonStyle(.borderless).font(.subheadline.weight(.semibold))
                                    .accessibilityIdentifier("connect.reconnect.\(notice.clientId)")
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 17).padding(.top, 12)
                        .accessibilityIdentifier("connect.disconnectNotice")
                    }
                    if !grants.isEmpty {
                        Text(ConnectorCopy.connectedSection.uppercased())
                            .font(.system(size: 12.5)).foregroundStyle(SagePaint.secondaryText)
                            .padding(.horizontal, 17).padding(.top, 20)
                        ConnectorCard {
                            ForEach(Array(displayGrants.enumerated()), id: \.element.clientId) { index, grant in
                                if index > 0 { Divider().padding(.leading, 14) }
                                let hit = match(grant)
                                ConnectorRow(monogram: hit.agent?.monogram ?? "✦", tintHex: hit.agent?.tintHex ?? 0x4F7463, title: hit.name,
                                             sub: ConnectorDates.connectedLine(connected: grant.connectedAt, lastUsed: grant.lastUsedAt),
                                             tag: grant.access.name, tagSecondary: grant.access == .readOnly,
                                             button: ConnectorCopy.manage, buttonId: "connect.manage.\(grant.clientId)") {
                                    managing = grant
                                }
                            }
                        }
                    }
                    Text(ConnectorCopy.addSection.uppercased())
                        .font(.system(size: 12.5)).foregroundStyle(SagePaint.secondaryText)
                        .padding(.horizontal, 17).padding(.top, 20)
                    if addAgents.isEmpty {
                        Text(ConnectorCopy.allConnected)
                            .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                            .padding(.horizontal, 17).padding(.top, 8)
                            .accessibilityIdentifier("connect.allConnected")
                    } else {
                        ConnectorCard {
                            ForEach(Array(addAgents.enumerated()), id: \.element) { index, agent in
                                if index > 0 { Divider().padding(.leading, 14) }
                                ConnectorRow(monogram: agent.monogram, tintHex: agent.tintHex, title: agent.name, sub: agent.subtitle,
                                             tag: nil, tagSecondary: false,
                                             button: ConnectorCopy.connect, buttonId: "connect.add.\(agent.rawValue)") {
                                    stepsFor = agent
                                    stepsEntry = entry(for: agent)
                                }
                            }
                        }
                    }
                    }
                }
                .padding(.bottom, 24)
            }
            .refreshable { await refresh() }
        }
        .toolbar(.hidden, for: .navigationBar)
        .task { await refresh() }
        .onChange(of: phase) { _, next in if next == .active && loaded { Task { await refresh() } } }
        .navigationDestination(item: $stepsFor) { agent in
            ConnectorStepsView(agent: agent, entry: stepsEntry, role: role, onAllowed: addGrant).sagePush()
        }
        .navigationDestination(item: $managing) { grant in
            let hit = match(grant)
            ConnectorManageView(grant: grant, agent: hit.agent, displayName: hit.name, role: role,
                                entry: clients.first(where: { $0.clientId == grant.clientId }),
                                accountName: session.account?.displayName ?? "",
                                preApproved: grant.isPreApproved) { notice in
                if let notice {
                    notices.removeAll { $0.clientId == grant.clientId }
                    notices.append(DisconnectBanner(clientId: grant.clientId, name: match(grant).name, title: notice.title, body: notice.body))
                }
                Task { await refresh() }
            }.sagePush()
        }
    }
}

private struct ConnectorCard<Content: View>: View {
    @ViewBuilder let content: Content
    var body: some View {
        VStack(spacing: 0) { content }
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Color(.systemBackground)))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1))
            .padding(.horizontal, 17).padding(.top, 8)
    }
}

private struct ConnectorRow: View {
    let monogram: String
    let tintHex: Int
    let title: String
    let sub: String?
    let tag: String?
    let tagSecondary: Bool
    let button: String
    let buttonId: String
    let action: () -> Void

    var body: some View {
        HStack(spacing: 12) {
            Text(monogram)
                .font(.headline).foregroundStyle(.white)
                .frame(width: 30, height: 30)
                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Color(hex: tintHex)))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.subheadline.weight(.medium)).foregroundStyle(CalendarInkStyle())
                if let sub {
                    Text(sub).font(.footnote).foregroundStyle(SagePaint.secondaryText)
                }
                if let tag {
                    Text(tag).font(.caption.weight(.semibold)).foregroundStyle(tagSecondary ? SagePaint.secondaryText : EP.green)
                        .padding(.horizontal, 7).padding(.vertical, 2)
                        .background(RoundedRectangle(cornerRadius: 6, style: .continuous).fill(tagSecondary ? Color(.systemGray6) : Color(.systemGreen).opacity(0.12)))
                }
            }
            Spacer(minLength: 8)
            Button(button, action: action)
                .buttonStyle(.bordered)
                .accessibilityIdentifier(buttonId)
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
    }
}

private struct ConnectorStepsView: View {
    let agent: ConnectorAgent
    let entry: ConnectorClientEntry?
    let role: ConnectorRole
    let onAllowed: (ConnectorGrant) -> Void
    @Environment(\.openURL) private var openURL
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var showingAllow = false

    private var address: String? { entry?.mcpUrl }

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: agent == .other ? "Connect another assistant" : "Connect \(agent.name)", back: { dismiss() })
        }) {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(Array(agent.steps.enumerated()), id: \.offset) { index, step in
                        HStack(alignment: .top, spacing: 12) {
                            Text("\(index + 1)").font(.footnote.weight(.bold)).foregroundStyle(EP.green)
                                .frame(width: 24, height: 24)
                                .background(Circle().fill(Color(.systemGreen).opacity(0.12)))
                            Text(step).font(.subheadline).foregroundStyle(CalendarInkStyle())
                        }
                        .padding(.horizontal, 17).padding(.top, 10)
                    }
                    if let address {
                        HStack(spacing: 10) {
                            Text(address).font(.footnote).foregroundStyle(CalendarInkStyle())
                                .frame(maxWidth: .infinity, alignment: .leading)
                            Button("Copy") {
                                UIPasteboard.general.string = address
                                toasts.success(ConnectorCopy.addressCopied)
                            }
                            .buttonStyle(.bordered)
                            .accessibilityIdentifier("connect.copyAddress")
                        }
                        .padding(12)
                        .background(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1))
                        .padding(.horizontal, 17).padding(.top, 8)
                    }
                    Text(agent.hint).font(.footnote).foregroundStyle(SagePaint.secondaryText)
                        .padding(.horizontal, 17).padding(.top, 10)
                    Button(ConnectorCopy.nextAllow) { showingAllow = true }
                        .buttonStyle(EPProminent())
                        .frame(maxWidth: .infinity)
                        .padding(.horizontal, 17).padding(.top, 18)
                        .accessibilityIdentifier("connect.next")
                }
                .padding(.bottom, 24)
            }
        }
        .toolbar(.hidden, for: .navigationBar)
        .navigationDestination(isPresented: $showingAllow) {
            ConnectorAllowView(agent: agent, name: agent.name, entry: entry, role: role,
                               accountName: session.account?.displayName ?? "", allowed: onAllowed).sagePush()
        }
    }
}

private struct ConnectorAllowView: View {
    let agent: ConnectorAgent?
    let name: String
    let entry: ConnectorClientEntry?
    let role: ConnectorRole
    let accountName: String
    let allowed: (ConnectorGrant) -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(CapabilitiesStore.self) private var capabilities
    @Environment(\.dismiss) private var dismiss
    @State private var level: ConnectorAccess = .readOnly
    @State private var busy = false

    private var steps: [String] { agent?.steps ?? ConnectorAgent.other.steps }
    private var hint: String { agent?.hint ?? ConnectorAgent.other.hint }
    private var title: String { agent.map(ConnectorCopy.allowTitle) ?? "Allow \(name)?" }
    private var who: String { agent?.shortName ?? name }

    private func allow() async {
        guard !busy else { return }
        guard capabilities.enabled(.connector) else {
            toasts.warn(ConnectorCopy.couldntStart)
            return
        }
        guard let key = agent?.rawValue else {
            toasts.warn(ConnectorCopy.couldntStart)
            return
        }
        busy = true
        defer { busy = false }
        let scopes = level.scopes
        guard let result: ConnectAllowResult = await perform(session, toasts, { () async throws(APIError) in
            try await session.api.run(.allowAgent, ConnectAllowInput(clientKey: key, scopes: scopes))
        }) else { return }
        guard result.preApproved else {
            toasts.warn(ConnectorCopy.couldntStart)
            return
        }
        toasts.success(agent.map(ConnectorCopy.connectedToast) ?? "Assistant connected")
        allowed(ConnectorGrant(clientId: result.clientId, clientName: result.clientName, scopes: result.scopes, connectedAt: Date(), lastUsedAt: nil, state: "preapproved"))
        dismiss()
    }

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: title, back: { dismiss() })
        }) {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    Text("Connecting as \(accountName) · \(role.title)")
                        .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1))
                        .padding(.horizontal, 17).padding(.top, 12)
                        .accessibilityIdentifier("connect.signingIn")
                    Text(ConnectorCopy.whatCan(who).uppercased())
                        .font(.system(size: 12.5)).foregroundStyle(SagePaint.secondaryText)
                        .padding(.horizontal, 17).padding(.top, 20)
                    ConnectorCard {
                        ConnectorLevelRow(selected: level == .readOnly, title: ConnectorAccess.readOnly.name,
                                          sub: "\(role.see).", busy: false) { level = .readOnly }
                        Divider().padding(.leading, 14)
                        ConnectorLevelRow(selected: level == .readWrite, title: ConnectorAccess.readWrite.name,
                                          sub: "\(role.see). \(role.act). \(ConnectorCopy.sendMessages).", busy: false) { level = .readWrite }
                    }
                    VStack(alignment: .leading, spacing: 6) {
                        Text("✓ \(role.see)").font(.subheadline).foregroundStyle(CalendarInkStyle())
                        Text(level == .readWrite ? "✓" : "–").font(.subheadline).foregroundStyle(level == .readWrite ? AnyShapeStyle(CalendarInkStyle()) : AnyShapeStyle(SagePaint.secondaryText))
                        + Text(" \(role.act)").font(.subheadline).foregroundStyle(level == .readWrite ? AnyShapeStyle(CalendarInkStyle()) : AnyShapeStyle(SagePaint.secondaryText))
                        Text(level == .readWrite ? "✓" : "–").font(.subheadline).foregroundStyle(level == .readWrite ? AnyShapeStyle(CalendarInkStyle()) : AnyShapeStyle(SagePaint.secondaryText))
                        + Text(" \(ConnectorCopy.sendMessages)").font(.subheadline).foregroundStyle(level == .readWrite ? AnyShapeStyle(CalendarInkStyle()) : AnyShapeStyle(SagePaint.secondaryText))
                    }
                    .padding(.horizontal, 17).padding(.top, 8)
                    Text(ConnectorCopy.viaHint).font(.footnote).foregroundStyle(SagePaint.secondaryText)
                        .padding(.horizontal, 17).padding(.top, 10)
                    Button(ConnectorCopy.allow) { Task { await allow() } }
                        .buttonStyle(EPProminent())
                        .frame(maxWidth: .infinity)
                        .padding(.horizontal, 17).padding(.top, 18)
                        .disabled(busy)
                        .accessibilityIdentifier("connect.allow")
                    Button(ConnectorCopy.cancel) { dismiss() }
                        .buttonStyle(.bordered)
                        .frame(maxWidth: .infinity)
                        .padding(.horizontal, 17).padding(.top, 10)
                        .accessibilityIdentifier("connect.cancel")
                }
                .padding(.bottom, 24)
            }
        }
        .toolbar(.hidden, for: .navigationBar)
    }
}

private struct ConnectorManageView: View {
    let grant: ConnectorGrant
    let agent: ConnectorAgent?
    let displayName: String
    let role: ConnectorRole
    let entry: ConnectorClientEntry?
    let accountName: String
    let preApproved: Bool
    let changed: (ConnectorNotice?) -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(CapabilitiesStore.self) private var capabilities
    @Environment(\.openURL) private var openURL
    @Environment(\.dismiss) private var dismiss
    @State private var level: ConnectorAccess
    @State private var busy = false
    @State private var widening = false

    private var connectUrl: String? { entry?.connectUrl }

    init(grant: ConnectorGrant, agent: ConnectorAgent?, displayName: String, role: ConnectorRole, entry: ConnectorClientEntry?, accountName: String, preApproved: Bool, changed: @escaping (ConnectorNotice?) -> Void) {
        self.grant = grant; self.agent = agent; self.displayName = displayName; self.role = role
        self.entry = entry; self.accountName = accountName; self.changed = changed
        self.preApproved = preApproved
        _level = State(initialValue: grant.access)
    }

    private func pick(_ next: ConnectorAccess) async {
        guard next != level, !busy else { return }
        guard capabilities.enabled(.connector) else {
            toasts.warn(ConnectorCopy.couldntStart)
            return
        }
        let scopes = next == .readWrite ? ["read", "write"] : ["read"]
        if preApproved {
            busy = true
            defer { busy = false }
            guard let result: ConnectAllowResult = await perform(session, toasts, { () async throws(APIError) in
                try await session.api.run(.allowAgent, ConnectAllowInput(clientKey: grant.clientId, scopes: scopes))
            }) else { return }
            guard result.preApproved else {
                toasts.warn(ConnectorCopy.couldntStart)
                return
            }
            toasts.success(agent.map(ConnectorCopy.connectedToast) ?? "Assistant connected")
            level = next
            changed(nil)
            return
        }
        if next == .readWrite, let urlString = connectUrl, let url = URL(string: urlString) {
            openURL(url)
            return
        }
        busy = true
        defer { busy = false }
        guard await perform(session, toasts, onError: { error in
            if next == .readWrite, error.reason == "needs_consent" { widening = true }
        }, { () async throws(APIError) in
            try await session.api.run(.updateAgent, ConnectorScopesInput(clientId: grant.clientId, scopes: scopes))
        }) != nil else { return }
        level = next
        changed(nil)
    }

    private func revoke() async {
        guard !busy else { return }
        guard capabilities.enabled(.connector) else {
            toasts.warn(ConnectorCopy.couldntStart)
            return
        }
        busy = true
        defer { busy = false }
        guard let result: ConnectorRevoked = await perform(session, toasts, { () async throws(APIError) in
            try await session.api.run(.disconnectAgent, ConnectorRevokeInput(clientId: grant.clientId))
        }) else { return }
        ConnectorKnownGrants.forget(grant.clientId)
        if result.notice == nil {
            toasts.success(agent.map(ConnectorCopy.disconnectedToast) ?? "\(displayName) disconnected")
        }
        changed(result.notice)
        dismiss()
    }

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: displayName, back: { dismiss() })
        }) {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    if let connected = grant.connectedAt {
                        Text(ConnectorDates.connectedLine(connected: connected, lastUsed: grant.lastUsedAt))
                            .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                            .padding(.horizontal, 17).padding(.top, 12)
                    }
                    Text(ConnectorCopy.whatCan(displayName).uppercased())
                        .font(.system(size: 12.5)).foregroundStyle(SagePaint.secondaryText)
                        .padding(.horizontal, 17).padding(.top, 20)
                    ConnectorCard {
                        ConnectorLevelRow(selected: level == .readOnly, title: ConnectorAccess.readOnly.name,
                                          sub: "\(role.see).", busy: busy) { Task { await pick(.readOnly) } }
                        Divider().padding(.leading, 14)
                        ConnectorLevelRow(selected: level == .readWrite, title: ConnectorAccess.readWrite.name,
                                          sub: "\(role.see). \(role.act). \(ConnectorCopy.sendMessages).", busy: busy) { Task { await pick(.readWrite) } }
                    }
                    VStack(alignment: .leading, spacing: 6) {
                        Text("✓ \(role.see)").font(.subheadline).foregroundStyle(CalendarInkStyle())
                        Text(level == .readWrite ? "✓" : "–").font(.subheadline).foregroundStyle(level == .readWrite ? AnyShapeStyle(CalendarInkStyle()) : AnyShapeStyle(SagePaint.secondaryText))
                        + Text(" \(role.act)").font(.subheadline).foregroundStyle(level == .readWrite ? AnyShapeStyle(CalendarInkStyle()) : AnyShapeStyle(SagePaint.secondaryText))
                        Text(level == .readWrite ? "✓" : "–").font(.subheadline).foregroundStyle(level == .readWrite ? AnyShapeStyle(CalendarInkStyle()) : AnyShapeStyle(SagePaint.secondaryText))
                        + Text(" \(ConnectorCopy.sendMessages)").font(.subheadline).foregroundStyle(level == .readWrite ? AnyShapeStyle(CalendarInkStyle()) : AnyShapeStyle(SagePaint.secondaryText))
                    }
                    .padding(.horizontal, 17).padding(.top, 8)
                    Text(ConnectorCopy.manageHint(agent: displayName)).font(.footnote).foregroundStyle(SagePaint.secondaryText)
                        .padding(.horizontal, 17).padding(.top, 10)
                    Button { Task { await revoke() } } label: {
                        Text(ConnectorCopy.disconnect)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Color(red: 0.655, green: 0.125, blue: 0.176))
                            .frame(maxWidth: .infinity, minHeight: 46)
                            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Color(red: 0.655, green: 0.125, blue: 0.176), lineWidth: 1))
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .padding(.horizontal, 17).padding(.top, 18)
                        .disabled(busy)
                        .accessibilityIdentifier("connect.disconnect")
                    Text("\(displayName) \(ConnectorCopy.disconnectNote)").font(.footnote).foregroundStyle(SagePaint.secondaryText)
                        .frame(maxWidth: .infinity, alignment: .center).multilineTextAlignment(.center)
                        .padding(.horizontal, 17).padding(.top, 8)
                }
                .padding(.bottom, 24)
            }
        }
        .toolbar(.hidden, for: .navigationBar)
        .navigationDestination(isPresented: $widening) {
            ConnectorAllowView(agent: agent, name: displayName, entry: entry, role: role,
                               accountName: accountName, allowed: { _ in level = .readWrite; changed(nil) }).sagePush()
        }
    }
}

private struct ConnectorLevelRow: View {
    let selected: Bool
    let title: String
    let sub: String
    let busy: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(alignment: .top, spacing: 12) {
                ZStack {
                    Circle().strokeBorder(busy ? SagePaint.secondaryText : (selected ? EP.green : SagePaint.secondaryText), lineWidth: 2).frame(width: 20, height: 20)
                    if selected { Circle().fill(EP.green).frame(width: 10, height: 10) }
                }
                .padding(.top, 1)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.subheadline.weight(.medium)).foregroundStyle(CalendarInkStyle())
                    Text(sub).font(.footnote).foregroundStyle(SagePaint.secondaryText)
                }
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(busy)
        .padding(.horizontal, 14).padding(.vertical, 12)
    }
}
