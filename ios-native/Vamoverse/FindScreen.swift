import SwiftUI
import VamoKit

private enum FindSide: Hashable { case sessions, players }

private enum FindField { case sessions, players }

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
    @FocusState private var focused: FindField?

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
        List {
            if signedIn {
                FindSideSwitch(side: $side)
                    .findHeaderRow()
            }
            switch side {
            case .sessions: sessionsContent
            case .players: playersContent
            }
        }
        .listStyle(.plain)
        .findListStyle()
        .scrollDismissesKeyboard(.interactively)
        .navigationTitle("Find")
        .navigationBarTitleDisplayMode(.large)
        .onChange(of: side) { _, _ in focused = nil }
        .onChange(of: FindBoundary.key(readScope)) { old, new in if FindBoundary.resets(from: old, to: new) { resetLocal() } }
        .onChange(of: readyViewer) { _, viewer in if let viewer { filters = filters.reconciled(viewer) } }
        .task(id: scope) { await loadFamily(scope) }
        .task(id: key) { await run(key) }
        .refreshable { await fetch(runKey) }
    }

    @ViewBuilder private var sessionsContent: some View {
        TextField("Coach, club or area", text: $sessionsQuery)
            .submitLabel(.search)
            .onSubmit { focused = nil }
            .focused($focused, equals: .sessions)
            .findFieldLook(focused: focused == .sessions)
            .accessibilityIdentifier("find.search")
            .findHeaderRow()
        let typing = !sessionsQuery.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        if typing {
            sessionResults
            sessionFilters
        } else {
            sessionFilters
            sessionResults
        }
    }

    @ViewBuilder private var sessionFilters: some View {
        if case .ready(let viewer) = viewerState {
            FindFilterRow(label: "What") {
                ForEach(FindWhat.allCases, id: \.self) { what in
                    FindChip(title: what.label, selected: filters.what == what, identifier: "find.what.\(what.label)") { filters.what = what }
                }
            }
            .findFilterRow()
            FindFilterRow(label: "For") {
                if viewer.isGuardian {
                    ForEach(viewer.children) { child in
                        FindChip(title: child.firstName, selected: filters.childId == child.id, identifier: "find.for.\(child.firstName)") { filters.toggleChild(child.id) }
                    }
                } else {
                    ForEach(FindAudience.allCases, id: \.self) { audience in
                        FindChip(title: audience.label, selected: filters.audience == audience, identifier: "find.for.\(audience.label)") { filters.toggleAudience(audience) }
                    }
                }
            }
            .findFilterRow()
            if signedIn, let levelLabel = filters.levelLabel(viewer) {
                FindFilterRow(label: "Level") {
                    FindChip(title: levelLabel, selected: !filters.anyLevel, identifier: "find.level.mine") { filters.anyLevel = false }
                    FindChip(title: "Any", selected: filters.anyLevel, identifier: "find.level.any") { filters.anyLevel = true }
                }
                .findFilterRow()
            }
            FindFilterRow(label: "When") {
                FindMenuChip(title: filters.day?.label ?? FindPrice.anyDayLabel, active: filters.day != nil, name: "Day", identifier: "find.day") {
                    Button(FindPrice.anyDayLabel) { filters.day = nil }
                    ForEach(FindDay.allCases, id: \.self) { day in
                        Button { filters.day = day } label: { if filters.day == day { Label(day.label, systemImage: "checkmark") } else { Text(day.label) } }
                    }
                }
                FindMenuChip(title: filters.time?.label ?? FindPrice.anyTimeLabel, active: filters.time != nil, name: "Time", identifier: "find.time") {
                    Button(FindPrice.anyTimeLabel) { filters.time = nil }
                    ForEach(FindTime.allCases, id: \.self) { time in
                        Button { filters.time = time } label: { if filters.time == time { Label(time.label, systemImage: "checkmark") } else { Text(time.label) } }
                    }
                }
            }
            .findFilterRow()
            FindFilterRow(label: "Price") {
                FindMenuChip(title: filters.maxPrice.map(FindPrice.label) ?? FindPrice.anyLabel, active: filters.maxPrice != nil, name: "Price", identifier: "find.price") {
                    Button(FindPrice.anyLabel) { filters.maxPrice = nil }
                    ForEach(FindPrice.options, id: \.self) { price in
                        Button { filters.maxPrice = price } label: { if filters.maxPrice == price { Label(FindPrice.label(price), systemImage: "checkmark") } else { Text(FindPrice.label(price)) } }
                    }
                }
            }
            .findFilterRow()
        }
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
                if result.isEmpty {
                    FindStateRow.empty("Nothing matches. Try fewer filters.", identifier: "find.empty")
                } else {
                    if filters.what.showsPeople {
                        ForEach(result.people) { person in
                            FindNavigationRow(route: FindRoute.person(person)) { FindPersonRow(person: person) }
                                .accessibilityIdentifier("find.person.\(person.providerId)")
                        }
                    }
                    ForEach(result.sessions) { card in
                        FindNavigationRow(route: FindRoute.session(card)) { FindSessionRow(card: card) }
                            .accessibilityIdentifier("find.session.\(card.id)")
                    }
                }
            }
        }
    }

    @ViewBuilder private var playersContent: some View {
        TextField("Name or @username", text: $playersQuery)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .submitLabel(.search)
            .onSubmit { focused = nil }
            .focused($focused, equals: .players)
            .findFieldLook(focused: focused == .players)
            .accessibilityIdentifier("find.players.search")
            .findHeaderRow()
        let typing = !playersQuery.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        if typing {
            playersResults
            playersFilterRows
        } else {
            playersFilterRows
            playersResults
        }
    }

    @ViewBuilder private var playersFilterRows: some View {
        FindFilterRow(label: "Role", labelWidth: FindLook.playersLabelWidth) {
            ForEach(PlayersRole.allCases, id: \.self) { role in
                FindChip(title: role.label, selected: playersFilters.role == role, identifier: "find.players.role.\(role.label)") { playersFilters.role = role }
            }
        }
        .findFilterRow()
        FindFilterRow(label: "Level", labelWidth: FindLook.playersLabelWidth) {
            ForEach(PlayersLevel.allCases, id: \.self) { level in
                FindChip(title: level.label, selected: playersFilters.level == level, identifier: "find.players.level.\(level.label)") { playersFilters.level = level }
            }
        }
        .findFilterRow()
        FindFilterRow(label: "Area", labelWidth: FindLook.playersLabelWidth) {
            ForEach(PlayersArea.allCases, id: \.self) { place in
                FindChip(title: place.label, selected: playersFilters.area == place, identifier: "find.players.area.\(place.label)") { playersFilters.area = place }
            }
        }
        .findFilterRow()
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
                    Text(near).font(.footnote.weight(.semibold)).foregroundStyle(CalendarMutedStyle()).findHeaderRow()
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
            let result = try await session.api.run(.findSearch, input)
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
            let result = try await session.api.run(.playersSearch, input)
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
        focused = nil
    }

    private func loadFamily(_ scope: ReadScope) async {
        guard signedIn, FindBoundary.mayDispatch(ticket: scope, current: readScope, signedIn: signedIn) else { return }
        let ticket = family.begin(scope: scope)
        do throws(APIError) {
            let players = try await session.api.run(.familyList, NoInput())
            family.accept(players, ticket: ticket, current: checkoutReadScope(session))
        } catch {
            if Task.isCancelled { return }
            session.handle(error)
            family.fail(error.message, ticket: ticket, current: checkoutReadScope(session))
        }
    }
}

private extension View {
    func findHeaderRow() -> some View { listRowSeparator(.hidden) }

    func findFilterRow() -> some View {
        listRowSeparator(.hidden)
            .listRowInsets(EdgeInsets(top: FindLook.groupInsetY, leading: FindLook.rowInset, bottom: FindLook.groupInsetY, trailing: FindLook.rowInset))
    }
}

private struct FindSideSwitch: View {
    @Binding var side: FindSide

    var body: some View {
        HStack(spacing: 0) {
            FindSideTab(title: "Sessions", selected: side == .sessions, identifier: "find.side.sessions") { side = .sessions }
            FindSideTab(title: "Players", selected: side == .players, identifier: "find.side.players") { side = .players }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Find")
        .accessibilityIdentifier("find.side")
    }
}

private struct FindSideTab: View {
    let title: String
    let selected: Bool
    let identifier: String
    let action: () -> Void

    var body: some View {
        Button(action: action) { Text(title).findSideTabLook(selected: selected) }
            .buttonStyle(.plain)
            .accessibilityAddTraits(selected ? .isSelected : [])
            .accessibilityIdentifier(identifier)
    }
}

private struct FindChip: View {
    let title: String
    let selected: Bool
    let identifier: String
    let action: () -> Void

    var body: some View {
        Button(action: action) { Text(title).findChipLook(selected: selected) }
            .buttonStyle(.plain)
            .accessibilityAddTraits(selected ? .isSelected : [])
            .accessibilityIdentifier(identifier)
    }
}

private struct FindMenuChip<Items: View>: View {
    let title: String
    let active: Bool
    let name: String
    let identifier: String
    @ViewBuilder var items: () -> Items

    var body: some View {
        Menu { items() } label: { Text(title).findChipLook(selected: active) }
            .accessibilityLabel("\(name), \(title)")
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
                .foregroundStyle(CalendarMutedStyle())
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
            .findHeaderRow()
    }

    static func failed(_ message: String, retry: @escaping () -> Void) -> some View {
        VStack(spacing: 8) {
            Text(message).font(.subheadline).multilineTextAlignment(.center)
            Button("Try again", action: retry).buttonStyle(.bordered)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 16)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("find.error")
        .findHeaderRow()
    }

    static func empty(_ text: String, identifier: String) -> some View {
        Text(text)
            .font(.subheadline)
            .foregroundStyle(CalendarMutedStyle())
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, 12)
            .accessibilityIdentifier(identifier)
            .findHeaderRow()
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
        .listRowInsets(EdgeInsets(top: 0, leading: FindLook.rowInset, bottom: 0, trailing: FindLook.rowInset))
        .alignmentGuide(.listRowSeparatorLeading) { _ in FindLook.separatorInset }
    }
}

private struct FindRowBody: View {
    let name: String
    let photoUrl: String?
    let title: String
    let tag: String?
    let lines: [(String, Bool)]
    var chevron = false

    var body: some View {
        HStack(alignment: .top, spacing: FindLook.photoGap) {
            Avatar(name: name, photoUrl: photoUrl, size: FindLook.photo, corner: FindLook.photoCorner).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(title).font(.headline)
                    if let tag { Text(tag).findTagLook() }
                }
                ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                    Text(line.0)
                        .font(line.1 ? .caption.weight(.semibold) : .caption)
                        .foregroundStyle(CalendarMutedStyle())
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if chevron {
                Image(systemName: "chevron.right")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(CalendarMutedStyle())
                    .padding(.top, 12)
                    .accessibilityHidden(true)
            }
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }
}

private struct FindSessionRow: View {
    let card: FindSessionCard

    var body: some View {
        let shown = FindCardText.lines(card)
        FindRowBody(name: card.providerName, photoUrl: card.providerPhotoUrl, title: shown.title, tag: shown.kidsOnly ? "Kids only" : nil, lines: lines(shown))
    }

    private func lines(_ shown: FindCardText.Lines) -> [(String, Bool)] {
        var out: [(String, Bool)] = []
        if let type = shown.type, !type.isEmpty { out.append((type, true)) }
        if !shown.facts.isEmpty { out.append((shown.facts, false)) }
        if let extra = shown.extra, !extra.isEmpty { out.append((extra, false)) }
        if let needsOk = shown.needsOk, !needsOk.isEmpty { out.append((needsOk, false)) }
        return out
    }
}

private struct FindPersonRow: View {
    let person: FindPersonCard

    var body: some View {
        FindRowBody(name: person.name, photoUrl: person.photoUrl, title: person.name, tag: nil, lines: lines)
    }

    private var lines: [(String, Bool)] {
        var out: [(String, Bool)] = [(FindCardText.personTypeLine(person), true)]
        if let detail = FindCardText.personDetailLine(person) { out.append((detail, false)) }
        return out
    }
}

private struct FindPlayerRow: View {
    let player: FindPlayerResult

    var body: some View {
        FindRowBody(name: player.name, photoUrl: player.photoUrl, title: player.name, tag: nil, lines: [(PlayersText.subtitle(player), false)], chevron: PlayersText.route(player) != nil)
    }
}
