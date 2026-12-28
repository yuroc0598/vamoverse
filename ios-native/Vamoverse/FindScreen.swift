import SwiftUI
import VamoKit

private enum FindSide: Hashable { case sessions, players }

private enum FindRunKey: Equatable {
    case waiting
    case sessions(String, FindFilters, FindViewer, ReadScope)
    case players(String, PlayersFilters, FindViewer, ReadScope)

    var queryText: String {
        switch self {
        case .waiting: ""
        case .sessions(let text, _, _, _), .players(let text, _, _, _): text.trimmingCharacters(in: .whitespacesAndNewlines)
        }
    }
}

struct FindScreen: View {
    var start: FindStart? = nil
    var tabRoot = false
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @State private var opened = false
    @State private var picksOnlyChild = false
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
        case (.players, _): return .players(playersQuery, playersFilters, readyViewer ?? FindViewer(children: []), scope)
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
            Group {
                if kind == .myLevel {
                    MyLevelSheet(filters: $playersFilters)
                } else {
                    FindFilterSheet(kind: kind, filters: $filters, today: today)
                }
            }
            .epModalSheet()
            .epSheetPresentation(height: kind.sheetHeight)
        }
        .onChange(of: side) { _, _ in FindKeyboard.hide() }
        .onChange(of: FindBoundary.key(readScope)) { old, new in if FindBoundary.resets(from: old, to: new) { resetLocal() } }
        .onChange(of: readyViewer) { _, viewer in if let viewer { settle(viewer) } }
        .onChange(of: navigator.findStart, initial: true) { _, next in
            guard tabRoot, let next else { return }
            navigator.findStart = nil
            begin(next)
        }
        .onAppear {
            guard !opened, let start else { return }
            opened = true
            begin(start)
        }
        .task(id: scope) { await loadFamily(scope) }
        .task(id: key) { await run(key) }
        .refreshable { await fetch(runKey) }
        .toolbar(.hidden, for: .navigationBar)
    }

    @ViewBuilder private var sideSwitcher: some View {
        if signedIn {
            FindSideSwitch(selection: $side)
                .padding(.vertical, 5)
                .frame(maxWidth: 220)
        }
    }

    @ViewBuilder private var findControls: some View {
        switch side {
        case .sessions:
            HStack(spacing: 8) {
                EPSearchField(title: "Coach, club or area", text: $sessionsQuery, identifier: "find.search", onSubmit: { FindKeyboard.hide() }, border: Color.clear)
                filtersButton
            }
            whatChips
            if filtersOpen { sessionFilters }
        case .players:
            HStack(spacing: 8) {
                EPSearchField(title: "Name, @user or phone", text: $playersQuery, identifier: "find.players.search", onSubmit: { FindKeyboard.hide() }, border: Color.clear)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                filtersButton
            }
            playersRoleChips
            if filtersOpen { playersFilterPanel(readyViewer ?? FindViewer(children: [])) }
        }
    }

    private var filtersButton: some View {
        Button { filtersOpen.toggle() } label: {
            Label(filtersOpen ? "Done" : "Filters", systemImage: "slider.horizontal.3")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(filtersOpen ? EP.white : EP.ink)
                .padding(.horizontal, 12)
                .frame(minHeight: 50)
                .background(filtersOpen ? EP.green : EP.white, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .overlay {
                    if !filtersOpen {
                        RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1)
                    }
                }
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("find.filters")
    }

    @ViewBuilder private var sessionFilters: some View {
        if case .ready(let viewer) = viewerState {
            VStack(alignment: .leading, spacing: 3) {
            FindFilterRow(label: "For") {
                if viewer.isGuardian {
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
                    FindChip(title: levelTitle(levelLabel, viewer: viewer), selected: !filters.anyLevel, identifier: "find.level.mine") { filters.anyLevel = false }
                    FindChip(title: "All levels", selected: filters.anyLevel, identifier: "find.level.any") { filters.anyLevel = true }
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

    private func levelTitle(_ base: String, viewer: FindViewer) -> String {
        let active = filters.activeChild(viewer)?.firstName ?? ((filters.forSelf || !viewer.isGuardian) ? ownFirstName : nil)
        if !filters.anyLevel {
            let basis = filters.activeChild(viewer).map(\.basis) ?? viewer.selfBasis
            if let display = basis.preferred?.display { return "\(base) · \(display)" }
        }
        guard case .loaded(let result) = sessionsLoad.phase(for: readScope) else {
            return FindLevelChip.title(base: base, anyLevel: filters.anyLevel, activeFirstName: active, level: nil)
        }
        return FindLevelChip.title(base: base, anyLevel: filters.anyLevel, activeFirstName: active, level: result.level)
    }

    private var ownFirstName: String? {
        session.account?.displayName.split(separator: " ").first.map(String.init)
    }

    private func open(_ kind: FindSheet) {
        FindKeyboard.hide()
        sheet = kind
    }

    private var whatChips: some View {
        HStack(spacing: 6) {
            ForEach([FindWhat.all, .privateLesson, .group], id: \.self) { what in
                FindOneLineChip(title: what.label, selected: filters.what == what, identifier: "find.what.\(what.label)") { filters.what = what }
            }
            FindMenuChip(title: FindWhat.moreTitle(selected: filters.what, more: FindWhat.more), active: FindWhat.more.contains(filters.what), name: "More", identifier: "find.what.more") {
                ForEach(Array(FindWhat.more.enumerated()), id: \.element) { index, what in
                    Button { filters.what = what } label: {
                        if filters.what == what { Label(what.label, systemImage: "checkmark") } else { Text(what.label) }
                    }
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .contentShape(Rectangle())
                    if index < FindWhat.more.count - 1 { Divider() }
                }
            }
        }
    }

    private var playersRoleChips: some View {
        HStack(spacing: 6) {
            ForEach(PlayersRole.allCases, id: \.self) { role in
                FindOneLineChip(title: role.label, selected: playersFilters.role == role, identifier: "find.players.role.\(role.label)") { playersFilters.role = role }
            }
        }
    }

    @ViewBuilder private var sessionResults: some View {
        switch viewerState {
        case .pending:
            FindStateRow.loading
        case .failed(let message):
            FindStateRow.failed(message) { Task { await loadFamily(readScope) } }
        case .ready(let viewer):
            switch sessionsLoad.phase(for: readScope) {
            case .loading:
                FindStateRow.loading
            case .failed(let message):
                FindStateRow.failed(message) { Task { await fetch(runKey) } }
            case .loaded(let result):
                if viewer.isGuardian { whoRow(viewer) }
                if result.hasNoSessions {
                    FindStateRow.empty("No sessions match right now.", identifier: "find.empty")
                } else {
                    ForEach(result.sessions) { card in
                        FindNavigationRow(route: FindRoute.session(card, date: filters.dates.flatMap { $0.from == $0.to ? $0.from : nil }, forPlayer: filters.activeChild(viewer)?.id)) {
                            FindSessionRow(card: card, juniors: viewer.children, forChild: filters.activeChild(viewer)?.firstName, forSelf: filters.forSelf, selfPlayerId: session.account?.playerId)
                        }
                            .accessibilityIdentifier("find.session.\(card.id)")
                    }
                }
            }
        }
    }

    @ViewBuilder private func playersFilterPanel(_ viewer: FindViewer) -> some View {
        VStack(alignment: .leading, spacing: 3) {
        FindFilterRow(label: "Level", labelWidth: FindLook.playersLabelWidth) {
            FindChip(title: myLevelTitle(viewer), selected: playersFilters.level == .mine, identifier: "find.players.level.mine") { pickMyLevel(viewer) }
            FindChip(title: "All levels", selected: playersFilters.level == .any, identifier: "find.players.level.any") { playersFilters.level = .any; playersFilters.myLevel = nil }
        }
        FindFilterRow(label: "Area", labelWidth: FindLook.playersLabelWidth) {
            ForEach(PlayersArea.allCases, id: \.self) { place in
                FindChip(title: place.label, selected: playersFilters.area == place, identifier: "find.players.area.\(place.label)") { playersFilters.area = place }
            }
        }
        }
    }

    private func myLevelTitle(_ viewer: FindViewer) -> String {
        guard playersFilters.level == .mine else { return "My level" }
        switch playersFilters.myLevel {
        case .pick(let scale, let value):
            return "My level · \(FindRating(scale: scale, value: value).display)"
        case .child(let id):
            if let display = viewer.children.first(where: { $0.id == id })?.basis.preferred?.display { return "My level · \(display)" }
            return "My level"
        case .selfRating, nil:
            if case .loaded(let result) = playersLoad.phase(for: readScope), let basis = result.levelBasis {
                return "My level · \(FindRating(scale: basis.scale, value: basis.value).display)"
            }
            if let display = viewer.selfBasis.preferred?.display { return "My level · \(display)" }
            return "My level"
        }
    }

    private func pickMyLevel(_ viewer: FindViewer) {
        if playersFilters.level == .mine {
            open(.myLevel)
            return
        }
        if let child = filters.activeChild(viewer), child.basis.preferred != nil {
            playersFilters.level = .mine
            playersFilters.myLevel = .child(child.id)
        } else if viewer.selfBasis.preferred != nil {
            playersFilters.level = .mine
            playersFilters.myLevel = .selfRating
        } else {
            open(.myLevel)
        }
    }

    private func whoRow(_ viewer: FindViewer) -> some View {
        HStack(alignment: .top, spacing: 6) {
            Text("Who")
                .font(.footnote.weight(.semibold))
                .epText(.primary)
                .fixedSize()
                .frame(minWidth: FindLook.sessionsLabelWidth, minHeight: FindLook.chipTarget, alignment: .leading)
            FindFlow {
                FindChip(title: "Me", selected: filters.forSelf, identifier: "find.who.Me", style: .who) { filters.toggleSelf() }
                ForEach(viewer.children) { child in
                    let on = filters.childId == child.id
                    FindChip(title: child.firstName, selected: on, identifier: "find.who.\(child.firstName)",
                             avatar: AnyView(Avatar(name: child.firstName, photoUrl: child.photoUrl, size: 20, corner: 10, selected: on).accessibilityHidden(true)), style: .who) { filters.toggleChild(child.id) }
                }
            }
        }
        .frame(minHeight: FindLook.chipTarget)
        .findStateRow()
        .accessibilityIdentifier("find.who")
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
        case .players(let text, let selected, let viewer, let scope): await fetchPlayers(text, selected, viewer, scope)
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

    private func fetchPlayers(_ text: String, _ selected: PlayersFilters, _ viewer: FindViewer, _ scope: ReadScope) async {
        guard FindBoundary.mayDispatch(ticket: scope, current: readScope, signedIn: signedIn) else { return }
        let ticket = playersLoad.begin(scope: scope)
        let input = selected.input(query: text, viewer: viewer)
        do throws(APIError) {
            let result = try await session.api.run(.searchPeople, input)
            playersLoad.accept(result, ticket: ticket, current: checkoutReadScope(session))
        } catch {
            if Task.isCancelled { return }
            session.handle(error)
            playersLoad.fail(error.message, ticket: ticket, current: checkoutReadScope(session))
        }
    }

    private func begin(_ start: FindStart) {
        resetLocal()
        side = start.players ? .players : .sessions
        filters.what = start.what
        playersFilters.role = start.role
        picksOnlyChild = start.onlyChild
        filtersOpen = false
        if let readyViewer { settle(readyViewer) }
    }

    private func settle(_ viewer: FindViewer) {
        filters = filters.reconciled(viewer)
        if picksOnlyChild { filters.pickOnlyChild(viewer) }
        picksOnlyChild = false
        filters.startPicked(viewer)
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

private struct FindSideSwitch: View {
    @Binding var selection: FindSide

    var body: some View {
        HStack(spacing: 0) {
            sideButton(.sessions, "Sessions", "find.side.sessions")
            sideButton(.players, "Players", "find.side.players")
        }
        .padding(2)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Color(hex: 0xB8DACB)))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("find.side")
    }

    private func sideButton(_ value: FindSide, _ label: String, _ identifier: String) -> some View {
        Button { selection = value } label: {
            Text(label).font(.subheadline.weight(.semibold)).lineLimit(1)
                .foregroundStyle(selection == value ? Color(hex: 0x173E2B) : Color(hex: 0x375749))
                .padding(.horizontal, 12)
                .frame(minHeight: 28)
                .frame(maxWidth: .infinity)
                .background {
                    if selection == value { RoundedRectangle(cornerRadius: 10, style: .continuous).fill(.white) }
                }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityAddTraits(selection == value ? .isSelected : [])
        .accessibilityIdentifier(identifier)
    }
}

private struct FindChip: View {
    let title: String
    let selected: Bool
    let identifier: String
    var avatar: AnyView? = nil
    var style = FindChipStyle.header
    let action: () -> Void

    var body: some View {
        FindPill(title: title, selected: selected, wraps: style != .who, avatar: avatar, style: style, action: action)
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
        Button { open.toggle() } label: { Text(title + " ▾").modifier(FindHeaderChipFrame(selected: active)) }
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
        FindPill(title: title, selected: selected, wraps: false, style: .header, action: action)
            .accessibilityIdentifier(identifier)
    }
}

private struct MyLevelSheet: View {
    @Binding var filters: PlayersFilters
    @Environment(\.dismiss) private var dismiss
    @State private var moreUtr = false
    @State private var moreNtrp = false

    private static let ntrpFirst: [(String, Double)] = [("Beginner", 1.5), ("2.0", 2.0), ("2.5", 2.5), ("3.0", 3.0)]
    private static let ntrpMore: [(String, Double)] = [("3.5", 3.5), ("4.0", 4.0), ("4.5", 4.5), ("5.0+", 5.0)]

    var body: some View {
        VStack(spacing: 0) {
            EPModalTitleBand(title: "My level")
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    Text("UTR").font(.footnote.weight(.semibold)).foregroundStyle(SagePaint.secondaryText)
                    chipRows(options: moreUtr ? Array(1...12).map { ("UTR \($0)", Double($0)) } : Array(1...3).map { ("UTR \($0)", Double($0)) }, scale: "utr", idPrefix: "find.mylevel.utr", more: $moreUtr)
                    Text("NTRP").font(.footnote.weight(.semibold)).foregroundStyle(SagePaint.secondaryText)
                    chipRows(options: moreNtrp ? Self.ntrpFirst + Self.ntrpMore : Self.ntrpFirst, scale: "ntrp", idPrefix: "find.mylevel.ntrp", more: $moreNtrp)
                    FindPill(title: "All levels", selected: filters.level == .any, wraps: false, action: { filters.level = .any; filters.myLevel = nil; dismiss() })
                        .accessibilityIdentifier("find.mylevel.any")
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
            }
        }
    }

    private func chipRows(options: [(String, Double)], scale: String, idPrefix: String, more: Binding<Bool>) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(0..<(options.count + 3) / 4, id: \.self) { row in
                HStack(spacing: 8) {
                    ForEach(Array(options.dropFirst(row * 4).prefix(4)), id: \.0) { option in
                        FindPill(title: option.0, selected: filters.myLevel == .pick(scale: scale, value: option.1), wraps: false, action: { pick(scale: scale, value: option.1) })
                            .accessibilityIdentifier("\(idPrefix).\(option.0.lowercased().replacingOccurrences(of: " ", with: ""))")
                    }
                }
            }
            if !more.wrappedValue {
                FindPill(title: "More ▾", selected: false, wraps: false, action: { more.wrappedValue = true })
                    .accessibilityIdentifier("\(idPrefix).more")
            }
        }
    }

    private func pick(scale: String, value: Double) {
        filters.level = .mine
        filters.myLevel = .pick(scale: scale, value: value)
        dismiss()
    }
}

private struct FindSheetChip: View {
    let title: String
    let active: Bool
    let name: String
    let identifier: String
    let action: () -> Void

    var body: some View {
        Button(action: action) { Text(title).modifier(FindHeaderChipFrame(selected: active)) }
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
    var picture: AnyView? = nil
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
            if let picture { picture } else { Avatar(name: name, photoUrl: photoUrl, size: FindLook.photo, corner: FindLook.photoCorner).accessibilityHidden(true) }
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
    let juniors: [FindChild]
    let forChild: String?
    let forSelf: Bool
    var selfPlayerId: String? = nil

    var body: some View {
        let shown = FindCardText.lines(card)
        FindRowBody(name: card.providerName, photoUrl: card.providerPhotoUrl, title: shown.title, tag: nil, lines: lines(shown), time: FindCardText.timeLines(card), status: FindCardText.offeredStatus(card, selfPlayerId: selfPlayerId) ?? FindCardText.invitedStatus(card, selfPlayerId: selfPlayerId) ?? FindCardText.status(card, juniors: juniors, forChild: forChild, forSelf: forSelf), picture: AnyView(FindSessionPicture(card: card)))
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

private struct FindSessionPicture: View {
    let card: FindSessionCard

    var body: some View {
        if let key = FindKindPicture.key(card), let pair = KindStyle.typeFillInk(key) {
            Image(systemName: key == "group" ? "person.2" : AddMenuCopy.icon(for: key, fallback: "person.3"))
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(pair.ink)
                .frame(width: FindLook.photo, height: FindLook.photo)
                .background(Circle().fill(pair.fill))
                .accessibilityHidden(true)
        } else {
            Avatar(name: card.providerName, photoUrl: card.providerPhotoUrl, size: FindLook.photo, corner: FindLook.photoCorner).accessibilityHidden(true)
        }
    }
}

private struct FindPlayerRow: View {
    let player: FindPlayerResult

    var body: some View {
        FindRowBody(name: player.name, photoUrl: player.photoUrl, title: player.name, tag: nil, lines: [(PlayersText.subtitle(player), false)], chevron: PlayersText.route(player) != nil)
            .findPlayersLineLimit()
    }
}
