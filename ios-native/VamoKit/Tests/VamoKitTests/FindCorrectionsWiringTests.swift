import Foundation
import Testing
@testable import VamoKit

struct FindCorrectionsWiringTests {
    private static let appDirectory: URL? = {
        if let path = ProcessInfo.processInfo.environment["VK_APP_SOURCES"] { return URL(fileURLWithPath: path, isDirectory: true) }
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("PlayerProfileScreen.swift").path) ? candidate : nil
    }()

    private static let kitDirectory: URL? = {
        if let path = ProcessInfo.processInfo.environment["VK_KIT_SOURCES"] { return URL(fileURLWithPath: path, isDirectory: true) }
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("VamoKit/Sources/VamoKit", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("AppLink.swift").path) ? candidate : nil
    }()

    private static var present: Bool { appDirectory != nil && kitDirectory != nil }

    private static func app(_ name: String) -> String {
        guard let appDirectory else { return "" }
        return (try? String(contentsOf: appDirectory.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func kit(_ name: String) -> String {
        guard let kitDirectory else { return "" }
        return (try? String(contentsOf: kitDirectory.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test func theAppSourceAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        print("FIND CORRECTIONS gate: required=\(required) appSourcesPresent=\(Self.present)")
        #expect(Self.present || !required)
    }

    @Test(.enabled(if: FindCorrectionsWiringTests.present)) func theProfileScreenReadsOnlyTheBoundedDisplayCommandAndShowsOnlyDisplayFacts() {
        let screen = Self.app("PlayerProfileScreen.swift")
        for token in ["session.api.run(.getPerson", "FindBoundary.mayDispatch(ticket: key.scope", "load.begin(scope: key.scope)", "load.accept(", "load.fail(",
                      "ProviderScreen(slug: slug, invite: nil, account: account)", "if let slug = profile.providerSlug {", "if Task.isCancelled { return }", "session.handle(error)",
                      ".task(id: key) { await fetch(key) }", "PersonBar(dismiss:", "\"player.profile\"", "\"player.loading\""] {
            #expect(screen.contains(token), "\(token)")
        }
        for token in ["connection", "kids", "contact", "phone", "href", "AsyncImage", "URL(string:", "UIImage(", "UserDefaults", "print(", "AppLink.parse", "FindLook", "Add", "Book", "friend"] {
            #expect(!screen.contains(token), "\(token)")
        }
        #expect(screen.components(separatedBy: "Avatar(").count - 1 == 1)
    }

    @Test(.enabled(if: FindCorrectionsWiringTests.present)) func thePlayerRouteIsOnePushedDestinationBuiltOnlyFromAnExplicitTarget() {
        let navigator = Self.app("Navigator.swift")
        #expect(navigator.contains("case .player(let userId): PlayerProfileScreen(userId: userId, account: account)") && navigator.components(separatedBy: "PlayerProfileScreen(").count - 1 == 1)
        let link = Self.kit("AppLink.swift")
        #expect(link.contains("    case player(userId: String)\n") && link.contains("case \"player\": return params[\"userId\"].flatMap { FindSafe.isID($0) ? .player(userId: $0) : nil }") && link.contains("case .player(let userId): \"/players/\\(userId)\""))
        let players = Self.kit("PlayersFind.swift")
        #expect(players.contains("public static func route(_ player: FindPlayerResult) -> AppLink? { player.target?.route }") && !players.contains("href.split") && !players.contains("AppLink.parse"))
        let routes = Self.kit("Resources/routes.json")
        #expect(routes.components(separatedBy: "\"pattern\": \"/players/:userId\"").count - 1 == 1)
        #expect(routes.contains("\"pattern\": \"/players/:userId\",\n      \"screen\": \"player\",\n      \"target\": \"native\"\n    },"))
    }

    @Test(.enabled(if: FindCorrectionsWiringTests.present)) func playersRowsShowAChevronOnlyWithARealDestinationAndSessionRowsFollowTheWebLineOrder() {
        let find = Self.app("FindScreen.swift")
        for token in ["chevron: PlayersText.route(player) != nil", "if chevron {", "Image(systemName: \"chevron.right\")", ".accessibilityHidden(true)", "let shown = FindCardText.lines(card)",
                      "title: shown.title, tag: nil, lines: lines(shown)", "if let type = shown.type, !type.isEmpty { out.append((type, true)) }",
                      "if !shown.facts.isEmpty { out.append((shown.facts, false)) }", "if let extra = shown.extra, !extra.isEmpty { out.append((extra, false)) }"] {
            #expect(find.contains(token), "\(token)")
        }
        let order = ["out.append((type, true))", "out.append((shown.facts, false))", "out.append((extra, false))", "out.append((needsOk, false))"].compactMap { find.range(of: $0)?.lowerBound }
        #expect(order.count == 4 && order == order.sorted())
        #expect(find.components(separatedBy: "Image(systemName: \"chevron.right\")").count - 1 == 1)
    }

    @Test(.enabled(if: FindCorrectionsWiringTests.present)) func theFiltersAreDenseWithTheRightLabelColumnsAndKeepFortyFourPointHitFramesAndDynamicTypeReflow() {
        let find = Self.app("FindScreen.swift")
        let look = Self.app("FindLook.swift")
        #expect(!find.contains(".findFilterRow()") && find.components(separatedBy: "FindFilterRow(").count - 1 == 6)
        #expect(find.contains("var labelWidth: CGFloat = FindLook.sessionsLabelWidth") && find.contains(".frame(minWidth: labelWidth, minHeight: FindLook.chipTarget, alignment: .leading)"))
        #expect(find.contains(".font(.footnote.weight(.semibold))") && find.contains(".epText(.primary)") && find.components(separatedBy: "VStack(alignment: .leading, spacing: 3)").count - 1 == 2)
        #expect(find.components(separatedBy: "labelWidth: FindLook.playersLabelWidth").count - 1 == 2)
        for token in ["static let chipTarget: CGFloat = 44", "static let chipRowGap: CGFloat = 3", "static let filterRowGap: CGFloat = 2", "static let controlsMaxHeight: CGFloat = 420", "static let sessionsLabelWidth: CGFloat = 40",
                      "static let playersLabelWidth: CGFloat = 44", "var spacing: CGFloat = 6", "y += rowHeight + rowSpacing"] {
            #expect(look.contains(token), "\(token)")
        }
        #expect(find.components(separatedBy: ".lineLimit(1)").count - 1 == 3 && !find.contains("ScrollView(.horizontal") && !look.contains(".lineLimit(1)"))
        #expect(find.contains("wraps: style != .who") && find.contains("FindHeaderChipFrame(selected: active)") && find.contains("FindFlow { content() }"))
        #expect(find.contains("HStack(alignment: .top, spacing: 6)") && find.contains("FindFlow {") && find.contains("FindChip(title: \"Me\"") && find.contains("ForEach(viewer.children)"), "a Who name never breaks, other chips may")
        #expect(look.contains("if size.width > width, width.isFinite { size = view.sizeThatFits(ProposedViewSize(width: width, height: nil)) }"))
    }

    @Test(.enabled(if: FindCorrectionsWiringTests.present)) func theBottomInsetHasOneOwnerAndFindAddsNoSecondOneAndBackKeepsTheFilterState() {
        for name in ["FindScreen.swift", "FindLook.swift", "PlayerProfileScreen.swift"] {
            let text = Self.app(name)
            for token in ["contentMargins", ".safeAreaInset(edge: .bottom", "Spacer(minLength: 9", "UIScreen", "safeAreaInsets"] { #expect(!text.contains(token), "\(name) \(token)") }
        }
        let tabs = Self.app("MainTabs.swift")
        #expect(tabs.components(separatedBy: ".safeAreaInset(edge: .bottom, spacing: 0)").count - 1 == 1 && !tabs.contains(".contentMargins(.bottom, 96, for: .scrollContent)"))
        let find = Self.app("FindScreen.swift")
        for token in ["@State private var side = FindSide.sessions", "@State private var filters = FindFilters()", "@State private var playersFilters = PlayersFilters()", "@State private var sessionsQuery = \"\"", "@State private var playersQuery = \"\"",
                      "Button { navigator.open(route, isProvider: session.account?.isProvider ?? false) } label:"] { #expect(find.contains(token), "\(token)") }
        for token in [".fullScreenCover(", "NavigationLink", "navigator.sheet"] { #expect(!find.contains(token), "\(token)") }
        let myLevelStart = find.range(of: "private struct MyLevelSheet: View {")!.lowerBound
        let myLevelEnd = find.range(of: "private struct FindSheetChip: View {", range: myLevelStart..<find.endIndex)!.lowerBound
        #expect(find.components(separatedBy: "dismiss()").count - 1 == 2 && find[myLevelStart..<myLevelEnd].components(separatedBy: "dismiss()").count - 1 == 2, "dismiss only closes the My-level sheet after picking")
        #expect(find.components(separatedBy: ".sheet(").count - 1 == 1 && find.contains(".sheet(item: $sheet) { kind in"))
    }

    @Test(.enabled(if: FindCorrectionsWiringTests.present)) func photosComeOnlyFromServerAuthorizedFieldsThroughTheSharedAvatarAndNoOtherScreenWasTouched() {
        let find = Self.app("FindScreen.swift")
        for token in ["photoUrl: card.providerPhotoUrl", "photoUrl: player.photoUrl"] { #expect(find.contains(token), "\(token)") }
        for name in ["FindScreen.swift", "PlayerProfileScreen.swift"] {
            let text = Self.app(name)
            for token in ["AsyncImage", "URL(string:", "systemName: \"person", "Image(\"", "sessionId", "eventId"] { #expect(!text.contains(token), "\(name) \(token)") }
        }
        #expect(!find.contains("providerSlug") && Self.app("PlayerProfileScreen.swift").components(separatedBy: "providerSlug").count - 1 == 1)
        for other in ["CoachCalendar.swift", "HomeScreen.swift", "MoneyScreen.swift", "MeScreen.swift", "InboxScreens.swift", "OfferingScreens.swift", "SettingsScreens.swift"] {
            let text = Self.app(other)
            for token in ["PlayerProfileScreen", "findFilterRow", "FindCardText", "PlayersText"] { #expect(!text.contains(token), "\(other) \(token)") }
        }
    }

    @Test(.enabled(if: FindCorrectionsWiringTests.present)) func theViewerBoundaryResetsLocalStateReconcilesTheChildAndReadsOnlyForTheCurrentScope() {
        let find = Self.app("FindScreen.swift")
        for token in ["private var mayRead: Bool { FindBoundary.mayRead(readScope, signedIn: signedIn) }", "guard mayRead else { return .pending }", "guard mayRead else { return .waiting }", "guard signedIn, FindBoundary.mayDispatch(ticket: scope, current: readScope, signedIn: signedIn) else { return }",
                      ".onChange(of: FindBoundary.key(readScope)) { old, new in if FindBoundary.resets(from: old, to: new) { resetLocal() } }",
                      ".onChange(of: readyViewer) { _, viewer in if let viewer { settle(viewer) } }", "private func settle(_ viewer: FindViewer) {", "filters = filters.reconciled(viewer)",
                      "case (.sessions, .ready(let viewer)): return .sessions(sessionsQuery, filters.reconciled(viewer), viewer, scope)",
                      "switch family.phase(for: readScope) {", "switch sessionsLoad.phase(for: readScope) {", "switch playersLoad.phase(for: readScope) {",
                      "fetchSessions(text, selected, viewer, scope)", "fetchPlayers(text, selected, viewer, scope)", "let ticket = sessionsLoad.begin(scope: scope)", "let ticket = playersLoad.begin(scope: scope)"] {
            #expect(find.contains(token), "\(token)")
        }
        let reset = find.components(separatedBy: "    private func resetLocal() {\n").last?.components(separatedBy: "\n    }\n").first ?? ""
        let body = ["side = .sessions", "sessionsQuery = \"\"", "filters = FindFilters()", "playersQuery = \"\"", "playersFilters = PlayersFilters()", "lastQuery = \"\"", "FindKeyboard.hide()"]
        #expect(body.allSatisfy { reset.contains($0) } && reset.components(separatedBy: "\n").count == body.count)
        #expect(find.components(separatedBy: "resetLocal()").count - 1 == 3 && find.components(separatedBy: "filters.reconciled(").count - 1 == 2)
        #expect(find.contains("private func begin(_ start: FindStart) {"), "the deep-link start resets too")
        #expect(find.components(separatedBy: ".phase").count - 1 == find.components(separatedBy: ".phase(for: readScope)").count - 1)
        let profile = Self.app("PlayerProfileScreen.swift")
        #expect(profile.components(separatedBy: ".phase(for: ").count - 1 == 1 && profile.components(separatedBy: ".phase").count - 1 == 1)
    }

    @Test(.enabled(if: FindCorrectionsWiringTests.present)) func everyReadIsFencedBeforeItsTicketBeginsAndBeforeItDispatchesSoAStaleTaskCannotSubmitAnOldQueryOrChild() {
        let find = Self.app("FindScreen.swift")
        let guardText = "FindBoundary.mayDispatch(ticket: scope, current: readScope, signedIn: signedIn)"
        let reads: [(String, String, String)] = [("private func fetchSessions(", "sessionsLoad.begin(scope: scope)", "session.api.run(.search"), ("private func fetchPlayers(", "playersLoad.begin(scope: scope)", "session.api.run(.searchPeople"),
                                                 ("private func loadFamily(", "family.begin(scope: scope)", "session.api.allPages(.listPlayers")]
        for (function, begin, run) in reads {
            let body = find.components(separatedBy: function).last?.components(separatedBy: "\n    private func").first ?? ""
            let positions = [guardText, begin, run].compactMap { body.range(of: $0)?.lowerBound }
            #expect(positions.count == 3 && positions == positions.sorted(), "\(function)")
        }
        let profile = Self.app("PlayerProfileScreen.swift")
        let fetch = profile.components(separatedBy: "    private func fetch(_ key: LoadKey) async {").last ?? ""
        let order = ["FindBoundary.mayDispatch(ticket: key.scope, current: checkoutReadScope(session), signedIn: session.account != nil)", "load.begin(scope: key.scope)", "session.api.run(.getPerson"].compactMap { fetch.range(of: $0)?.lowerBound }
        #expect(order.count == 3 && order == order.sorted())
        #expect(find.contains("let key = runKey") && find.contains("let scope = readScope") && profile.contains("let key = LoadKey(userId: userId, scope: checkoutReadScope(session), tick: tick)"))
        #expect(!find.contains("await loadFamily()") && !find.contains("await run(runKey)") && !profile.contains("await fetch()"))
    }
}
