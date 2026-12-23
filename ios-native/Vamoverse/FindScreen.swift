import SwiftUI
import VamoKit

private enum FindSide: Hashable { case sessions, players }

private enum FindRunKey: Equatable {
    case waiting
    case sessions(String, FindFilters, FindViewer, ReadScope)
    case players(String, PlayersFilters, ReadScope)

    var queryText: String {
        switch self {
        case .waiting: ""
        case .sessions(let text, _, _, _), .players(let text, _, _): text.trimmingCharacters(in: .whitespacesAndNewlines)
        }
    }
}

struct FindScreen: View {
    @Environment(SessionStore.self) private var session
    @State private var side = FindSide.sessions
    @State private var sessionsQuery = ""
    @State private var filters = FindFilters()
    @State private var playersQuery = ""
    @State private var playersFilters = PlayersFilters()
    @State private var family = FindLoad<[Player]>()
    @State private var sessionsLoad = FindLoad<FindSearchResult>()
    @State private var playersLoad = FindLoad<PlayersSearchResult>()
    @State private var lastQuery = ""
    @State private var sheet: FindSheet?
    @State private var filtersOpen = false

    private var today: String { FindCalendar.civilDate(now: Business.now(), timeZone: Business.timeZone) }

    private var signedIn: Bool { session.account != nil }

    private var readScope: ReadScope { checkoutReadScope(session) }

    private var mayRead: Bool { FindBoundary.mayRead(readScope, signedIn: signedIn) }

    private enum ViewerState {
        case pending
        case failed(String)
        case ready(FindViewer)
    }

    private var viewerState: ViewerState {
        guard signedIn else { return .ready(FindViewer(children: [])) }
        guard mayRead else { return .pending }
        switch family.phase(for: readScope) {
        case .loading: return .pending
        case .failed(let message): return .failed(message)
        case .loaded(let players): return .ready(FindViewer(family: players))
        }
    }

    private var readyViewer: FindViewer? {
        if case .ready(let viewer) = viewerState { return viewer }
        return nil
    }

    private var runKey: FindRunKey {
        let scope = readScope
        guard mayRead else { return .waiting }
        switch (side, viewerState) {
        case (.players, _): return .players(playersQuery, playersFilters, scope)
        case (.sessions, .ready(let viewer)): return .sessions(sessionsQuery, filters.reconciled(viewer), viewer, scope)
        case (.sessions, _): return .waiting
        }
    }

    var body: some View {
        let key = runKey
        let scope = readScope
        EPTabRootScreen(title: "Find", titleSize: 28, topPadding: 18, controlsTopPadding: 17, trailing: { sideSwitcher }, controls: { findControls }, content: {
            List {
                switch side {
                case .sessions: sessionResults
                case .players: playersResults
                }
            }
            .scrollDismissesKeyboard(.interactively)
        })
        .sheet(item: $sheet) { kind in
            FindFilterSheet(kind: kind, filters: $filters, today: today)
                .epModalSheet()
                .epSheetPresentation(height: kind.sheetHeight)
        }
        .onChange(of: side) { _, _ in FindKeyboard.hide() }
        .onChange(of: FindBoundary.key(readScope)) { old, new in if FindBoundary.resets(from: old, to: new) { resetLocal() } }
        .onChange(of: readyViewer) { _, viewer in if let viewer { filters = filters.reconciled(viewer) } }
        .task(id: scope) { await loadFamily(scope) }
        .task(id: key) { await run(key) }
        .refreshable { await fetch(runKey) }
        .toolbar(.hidden, for: .navigationBar)
    }

    @ViewBuilder private var sideSwitcher: some View {
        if signedIn {
            EPSegmented(selection: $side, options: [(FindSide.sessions, "Sessions"), (FindSide.players, "Players")], label: "Find", identifier: "find.side", buttonHeight: 28,
                        optionIdentifier: { $0 == .sessions ? "find.side.sessions" : "find.side.players" })
                .padding(.vertical, 5)
                .frame(maxWidth: 220)
        }
    }

    @ViewBuilder private var findControls: some View {
        switch side {
        case .sessions:
            EPSearchField(title: "Coach, club or area", text: $sessionsQuery, identifier: "find.search", onSubmit: { FindKeyboard.hide() })
            DisclosureGroup(filtersLabel, isExpanded: $filtersOpen) { sessionFilters }
                .accessibilityIdentifier("find.filters")
        case .players:
            EPSearchField(title: "Name or @username", text: $playersQuery, identifier: "find.players.search", onSubmit: { FindKeyboard.hide() })
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
            DisclosureGroup(playersFiltersLabel, isExpanded: $filtersOpen) { playersFilterRows }
                .accessibilityIdentifier("find.players.filters")
        }
    }

    private var filtersLabel: String {
        guard case .ready(let viewer) = viewerState else { return "Filters" }
        let count = filters.activeFilterCount(viewer: viewer)
        return count > 0 ? "Filters · \(count)" : "Filters"
    }

    private var playersFiltersLabel: String {
        let count = playersFilters.activeFilterCount
        return count > 0 ? "Filters · \(count)" : "Filters"
    }

    @ViewBuilder private var sessionFilters: some View {
        if case .ready(let viewer) = viewerState {
            VStack(alignment: .leading, spacing: 3) {
            FindFilterRow(label: "What") {
                ViewThatFits(in: .horizontal) {
                    whatChips(visible: 3)
                    whatChips(visible: 2)
                    whatChips(visible: 1)
                }
            }
            FindFilterRow(label: "For") {
                if viewer.isGuardian {
                    FindChip(title: "Me", selected: filters.forSelf, identifier: "find.for.Me") { filters.toggleSelf() }
                    ForEach(viewer.children) { child in
                        let on = filters.childId == child.id
                        FindChip(title: child.firstName, selected: on, identifier: "find.for.\(child.firstName)",
                                 avatar: AnyView(Avatar(name: child.firstName, photoUrl: child.photoUrl, size: 20, corner: 10, selected: on).accessibilityHidden(true))) { filters.toggleChild(child.id) }
                    }
                } else {
                    ForEach(FindAudience.allCases, id: \.self) { audience in
                        FindChip(title: audience.label, selected: filters.audience == audience, identifier: "find.for.\(audience.label)") { filters.toggleAudience(audience) }
                    }
                }
            }
            if signedIn, let levelLabel = filters.levelLabel(viewer) {
                FindFilterRow(label: "Level") {
                    FindChip(title: levelLabel, selected: !filters.anyLevel, identifier: "find.level.mine") { filters.anyLevel = false }
                    FindChip(title: "Any", selected: filters.anyLevel, identifier: "find.level.any") { filters.anyLevel = true }
                }
            }
            FindFilterRow(label: "When") {
                FindSheetChip(title: filters.dates?.label(today: today) ?? FindDateRange.anyLabel, active: filters.dates != nil, name: "Day", identifier: "find.day") { open(.dates) }
                FindSheetChip(title: filters.times?.label ?? FindTimeRange.anyLabel, active: filters.times != nil, name: "Time", identifier: "find.time") { open(.times) }
            }
            FindFilterRow(label: "Price") {
                FindSheetChip(title: filters.price?.label ?? FindPriceRange.anyLabel, active: filters.price != nil, name: "Price", identifier: "find.price") { open(.price) }
            }
            }
        }
    }

    private func open(_ kind: FindSheet) {
        FindKeyboard.hide()
        sheet = kind
    }

    private func whatChips(visible: Int) -> some View {
        let split = FindWhat.layout(visible: visible)
        return HStack(spacing: 6) {
            ForEach(split.shown, id: \.self) { what in
                FindOneLineChip(title: what.label, selected: filters.what == what, identifier: "find.what.\(what.label)") { filters.what = what }
            }
            FindMenuChip(title: FindWhat.moreTitle(selected: filters.what, more: split.more), active: split.more.contains(filters.what), name: "More", identifier: "find.what.more") {
                ForEach(Array(split.more.enumerated()), id: \.element) { index, what in
                    Button { filters.what = what } label: {
                        if filters.what == what { Label(what.label, systemImage: "checkmark") } else { Text(what.label) }
                    }
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .contentShape(Rectangle())
                    if index < split.more.count - 1 { Divider() }
                }
            }
        }
        .fixedSize(horizontal: true, vertical: false)
    }

    @ViewBuilder private var sessionResults: some View {
        switch viewerState {
        case .pending:
            FindStateRow.loading
        case .failed(let message):
            FindStateRow.failed(message) { Task { await loadFamily(readScope) } }
        case .ready:
            switch sessionsLoad.phase(for: readScope) {
            case .loading:
                FindStateRow.loading
            case .failed(let message):
                FindStateRow.failed(message) { Task { await fetch(runKey) } }
            case .loaded(let result):
                if result.hasNoSessions {
                    FindStateRow.empty("No sessions match right now.", identifier: "find.empty")
                } else {
                    ForEach(result.sessions) { card in
                        FindNavigationRow(route: FindRoute.session(card)) { FindSessionRow(card: card) }
                            .accessibilityIdentifier("find.session.\(card.id)")
                    }
                }
            }
        }
    }

    @ViewBuilder private var playersFilterRows: some View {
        VStack(alignment: .leading, spacing: 3) {
        FindFilterRow(label: "Role", labelWidth: FindLook.playersLabelWidth) {
            ForEach(PlayersRole.allCases, id: \.self) { role in
                FindChip(title: role.label, selected: playersFilters.role == role, identifier: "find.players.role.\(role.label)") { playersFilters.role = role }
            }
        }
        FindFilterRow(label: "Level", labelWidth: FindLook.playersLabelWidth) {
            ForEach(PlayersLevel.allCases, id: \.self) { level in
                FindChip(title: level.label, selected: playersFilters.level == level, identifier: "find.players.level.\(level.label)") { playersFilters.level = level }
            }
        }
        FindFilterRow(label: "Area", labelWidth: FindLook.playersLabelWidth) {
            ForEach(PlayersArea.allCases, id: \.self) { place in
                FindChip(title: place.label, selected: playersFilters.area == place, identifier: "find.players.area.\(place.label)") { playersFilters.area = place }
            }
        }
        }
    }

    @ViewBuilder private var playersResults: some View {
        switch playersLoad.phase(for: readScope) {
        case .loading:
            FindStateRow.loading
        case .failed(let message):
            FindStateRow.failed(message) { Task { await fetch(runKey) } }
        case .loaded(let result):
            if result.results.isEmpty {
                FindStateRow.empty("No one found.", identifier: "find.players.empty")
            } else {
                if let near = PlayersText.nearHeader(result, query: playersQuery, filters: playersFilters) {
                    FindPlayersNearHeader(text: near).findStateRow()
                }
                ForEach(result.results) { player in
                    FindNavigationRow(route: PlayersText.route(player)) { FindPlayerRow(player: player) }
                        .accessibilityIdentifier("find.players.row.\(player.id)")
                }
            }
        }
    }

    private func run(_ key: FindRunKey) async {
        let text = key.queryText
        if text != lastQuery {
            lastQuery = text
            if !text.isEmpty {
                try? await Task.sleep(for: .milliseconds(300))
                if Task.isCancelled { return }
            }
        }
        await fetch(key)
    }

    private func fetch(_ key: FindRunKey) async {
        switch key {
        case .waiting: return
        case .sessions(let text, let selected, let viewer, let scope): await fetchSessions(text, selected, viewer, scope)
        case .players(let text, let selected, let scope): await fetchPlayers(text, selected, scope)
        }
    }

    private func fetchSessions(_ text: String, _ selected: FindFilters, _ viewer: FindViewer, _ scope: ReadScope) async {
        guard FindBoundary.mayDispatch(ticket: scope, current: readScope, signedIn: signedIn) else { return }
        let ticket = sessionsLoad.begin(scope: scope)
        let input = selected.input(query: text, viewer: viewer)
        do throws(APIError) {
            let result = try await session.api.run(.search, input)
            sessionsLoad.accept(result, ticket: ticket, current: checkoutReadScope(session))
        } catch {
            if Task.isCancelled { return }
            session.handle(error)
            sessionsLoad.fail(error.message, ticket: ticket, current: checkoutReadScope(session))
        }
    }

    private func fetchPlayers(_ text: String, _ selected: PlayersFilters, _ scope: ReadScope) async {
        guard FindBoundary.mayDispatch(ticket: scope, current: readScope, signedIn: signedIn) else { return }
        let ticket = playersLoad.begin(scope: scope)
        let input = selected.input(query: text)
        do throws(APIError) {
            let result = try await session.api.run(.searchPeople, input)
            playersLoad.accept(result, ticket: ticket, current: checkoutReadScope(session))
        } catch {
            if Task.isCancelled { return }
            session.handle(error)
            playersLoad.fail(error.message, ticket: ticket, current: checkoutReadScope(session))
        }
    }

    private func resetLocal() {
        side = .sessions
        sessionsQuery = ""
        filters = FindFilters()
        playersQuery = ""
        playersFilters = PlayersFilters()
        lastQuery = ""
        FindKeyboard.hide()
    }

    private func loadFamily(_ scope: ReadScope) async {
        guard signedIn, FindBoundary.mayDispatch(ticket: scope, current: readScope, signedIn: signedIn) else { return }
        let ticket = family.begin(scope: scope)
        do throws(APIError) {
            let players: [Player] = try await session.api.allPages(.listPlayers, NoInput())
            family.accept(players, ticket: ticket, current: checkoutReadScope(session))
        } catch {
            if Task.isCancelled { return }
            session.handle(error)
            family.fail(error.message, ticket: ticket, current: checkoutReadScope(session))
        }
    }
}

private extension View {
    func findStateRow() -> some View { epRow().listRowSeparator(.hidden) }
}

@MainActor
private enum FindKeyboard {
    static func hide() {
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
    }
}

private struct FindChip: View {
    let title: String
    let selected: Bool
    let identifier: String
    var avatar: AnyView? = nil
    let action: () -> Void

    var body: some View {
        FindPill(title: title, selected: selected, wraps: true, avatar: avatar, action: action)
            .accessibilityIdentifier(identifier)
    }
}

private struct FindMenuChip<Items: View>: View {
    let title: String
    let active: Bool
    let name: String
    let identifier: String
    @ViewBuilder var items: () -> Items
    @State private var open = false

    var body: some View {
        Button { open.toggle() } label: { Text(title + " ▾").modifier(FindChipFrame(selected: active)) }
            .buttonStyle(.plain)
            .accessibilityLabel("\(name), \(title)")
            .accessibilityIdentifier(identifier)
            .popover(isPresented: $open) {
                VStack(alignment: .leading, spacing: 0) { items() }
                    .font(.system(size: 17))
                    .foregroundStyle(EP.ink)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 4)
                    .frame(width: 156)
                    .presentationBackground(EP.white)
                    .presentationCompactAdaptation(.popover)
            }
    }
}

private struct FindOneLineChip: View {
    let title: String
    let selected: Bool
    let identifier: String
    let action: () -> Void

    var body: some View {
        FindPill(title: title, selected: selected, wraps: false, action: action)
            .accessibilityIdentifier(identifier)
    }
}

private struct FindSheetChip: View {
    let title: String
    let active: Bool
    let name: String
    let identifier: String
    let action: () -> Void

    var body: some View {
        Button(action: action) { Text(title).modifier(FindChipFrame(selected: active)) }
            .buttonStyle(.plain)
            .accessibilityLabel("\(name), \(title)")
            .accessibilityHint("Opens a picker")
            .accessibilityIdentifier(identifier)
    }
}

private struct FindFilterRow<Content: View>: View {
    let label: String
    var labelWidth: CGFloat = FindLook.sessionsLabelWidth
    @ViewBuilder var content: () -> Content

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Text(label)
                .font(.footnote.weight(.semibold))
                .epText(.primary)
                .fixedSize(horizontal: true, vertical: false)
                .frame(minWidth: labelWidth, minHeight: FindLook.chipTarget, alignment: .leading)
            FindFlow { content() }
        }
        .accessibilityElement(children: .contain)
    }
}

@MainActor
private enum FindStateRow {
    static var loading: some View {
        ProgressView()
            .frame(maxWidth: .infinity)
            .padding(.vertical, 24)
            .accessibilityLabel("Loading")
            .accessibilityIdentifier("find.loading")
            .findStateRow()
    }

    static func failed(_ message: String, retry: @escaping () -> Void) -> some View {
        VStack(spacing: 8) {
            Text(message).font(.subheadline).epText(.primary).multilineTextAlignment(.center)
            Button("Try again", action: retry).buttonStyle(EPButtonStyle(role: .secondary, fillsWidth: false))
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 16)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("find.error")
        .findStateRow()
    }

    static func empty(_ text: String, identifier: String) -> some View {
        Text(text)
            .font(.subheadline)
            .epText(.secondary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, 12)
            .accessibilityIdentifier(identifier)
            .findStateRow()
    }
}

private struct FindNavigationRow<Content: View>: View {
    let route: AppLink?
    @ViewBuilder var content: () -> Content
    @Environment(Navigator.self) private var navigator
    @Environment(SessionStore.self) private var session

    var body: some View {
        Group {
            if let route {
                Button { navigator.open(route, isProvider: session.account?.isProvider ?? false) } label: { content().findRowLook().contentShape(Rectangle()) }
                    .buttonStyle(.plain)
            } else {
                content().findRowLook()
            }
        }
        .epRow()
    }
}

private struct FindRowBody: View {
    let name: String
    let photoUrl: String?
    let title: String
    let tag: String?
    let lines: [(String, Bool)]
    var time: [String] = []
    var status: String? = nil
    var chevron = false

    var body: some View {
        HStack(alignment: .top, spacing: FindLook.photoGap) {
            if !time.isEmpty {
                VStack(alignment: .leading, spacing: 0) {
                    Text(time[0]).font(.footnote.weight(.semibold)).epText(.primary)
                        .lineLimit(1).minimumScaleFactor(0.8)
                    ForEach(Array(time.dropFirst().enumerated()), id: \.offset) { _, line in
                        Text(line).font(.footnote).epText(.primary)
                            .lineLimit(1).minimumScaleFactor(0.8)
                    }
                }
                .frame(width: FindLook.timeColumnWidth, alignment: .leading)
            }
            Avatar(name: name, photoUrl: photoUrl, size: FindLook.photo, corner: FindLook.photoCorner).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(title).font(.subheadline.weight(.bold)).epText(.primary)
                    if let tag { Text(tag).findTagLook() }
                }
                ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                    Text(line.0)
                        .font(.caption)
                        .epText(.secondary)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if let status {
                Text(status)
                    .font(.footnote)
                    .epText(.secondary)
                    .multilineTextAlignment(.trailing)
            }
            if chevron {
                Image(systemName: "chevron.right")
                    .font(.footnote.weight(.semibold))
                    .epText(.secondary)
                    .padding(.top, 12)
                    .accessibilityHidden(true)
            }
        }
        .frame(minHeight: 54)
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }
}

private struct FindSessionRow: View {
    let card: FindSessionCard

    var body: some View {
        let shown = FindCardText.lines(card)
        FindRowBody(name: card.providerName, photoUrl: card.providerPhotoUrl, title: shown.title, tag: nil, lines: lines(shown), time: FindCardText.timeLines(card), status: FindCardText.status(card))
    }

    private func lines(_ shown: FindCardText.Lines) -> [(String, Bool)] {
        var out: [(String, Bool)] = []
        if let type = shown.type, !type.isEmpty { out.append((type, true)) }
        if !shown.facts.isEmpty { out.append((shown.facts, false)) }
        if let extra = shown.extra, !extra.isEmpty { out.append((extra, false)) }
        if let needsOk = shown.needsOk, !needsOk.isEmpty { out.append((needsOk, false)) }
        if shown.kidsOnly { out.append(("Kids only", false)) }
        return out
    }
}

private struct FindPlayerRow: View {
    let player: FindPlayerResult

    var body: some View {
        FindRowBody(name: player.name, photoUrl: player.photoUrl, title: player.name, tag: nil, lines: [(PlayersText.subtitle(player), false)], chevron: PlayersText.route(player) != nil)
            .findPlayersLineLimit()
    }
}
