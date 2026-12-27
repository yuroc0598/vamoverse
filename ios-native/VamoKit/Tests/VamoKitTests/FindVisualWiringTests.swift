import Foundation
import Testing
@testable import VamoKit

struct FindVisualWiringTests {
    private typealias S = CalendarPaletteSpec

    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("FindLook.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func allSources() -> [(name: String, text: String)] {
        guard let root = appSources, let names = try? FileManager.default.contentsOfDirectory(atPath: root.path) else { return [] }
        return names.filter { $0.hasSuffix(".swift") }.sorted().map { ($0, source($0)) }
    }

    @Test func theFrozenFindBorderIsUnchangedAndTheFindFieldExceptionIsASeparateTokenMeetingTheBoundaryContrast() {
        #expect(S.findFieldBorder == EmeraldPearl.hairline && S.findIdleBorder == EmeraldPearl.sage && S.findIdleBorder != S.findFieldBorder)
        #expect(S.contrast(S.findFieldBorder, S.paper) < 3.0 && S.contrast(S.findFieldBorder, S.surface) < 3.0)
        #expect(S.contrast(S.findIdleBorder, S.paper) >= 3.0 && S.contrast(S.findIdleBorder, S.surface) >= 3.0)
        #expect(S.contrast(S.accent, S.paper) >= 5.2 && S.contrast(S.accent, S.surface) >= 5.2)
        #expect(S.contrast(S.ink, S.paper) >= 4.5 && S.contrast(S.muted, S.paper) >= 4.5)
        #expect(S.luminance(S.paper) > S.luminance(S.findIdleBorder))
    }

    @Test func theAppSourceAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        let present = Self.appSources != nil
        print("FIND VISUAL gate: required=\(required) appSourcesPresent=\(present)")
        #expect(present || !required)
    }

    @Test(.enabled(if: FindVisualWiringTests.appSources != nil)) func findLooksOnlyAtFoundationTokensAndHasNoColorSchemeBranchHexOrPaletteOfItsOwn() {
        let look = Self.source("FindLook.swift")
        for token in ["static let rowMinHeight: CGFloat = 62", "static let rowExtraPadding: CGFloat = 6", "static let photo: CGFloat = 32", "static let photoCorner: CGFloat = 16", "static let chipTarget: CGFloat = 44", "static let chipRowGap: CGFloat = 3",
                      "static let filterRowGap: CGFloat = 2", "static let controlsMaxHeight: CGFloat = 420", "static let sessionsLabelWidth: CGFloat = 40", "static let playersLabelWidth: CGFloat = 44", "static let photoGap: CGFloat = 12", "static let tagRadius: CGFloat = 4"] {
            #expect(look.contains(token), "\(token)")
        }
        #expect(look.contains("let spec = EmeraldPearl.chip(selected: false, on: .white)") && look.contains(".foregroundStyle(Color(ep: spec.foreground))"))
        #expect(look.contains(".padding(.vertical, FindLook.rowExtraPadding)") && look.contains(".frame(minHeight: FindLook.rowMinHeight)"))
        for text in [look, Self.source("FindScreen.swift")] {
            for token in ["colorScheme", "CalendarPalette", "CalendarMutedStyle", "Color.accentColor", "#colorLiteral", "findFieldBorder", "scheme == .light"] { #expect(!text.contains(token), "\(token)") }
        }
        let allowed = ["0xB8DACB", "0x173E2B", "0x375749", "0x456E59", "0x254A38"]
        for text in [look, Self.source("FindScreen.swift")] {
            var rest = text
            while let at = rest.range(of: "0x") {
                #expect(allowed.contains(String(rest[at.lowerBound...].prefix(8))), "only the five approved hexes")
                rest = String(rest[at.upperBound...])
            }
        }
        for hex in allowed { #expect(look.contains(hex) || Self.source("FindScreen.swift").contains(hex), "\(hex)") }
        #expect(!Self.source("FindScreen.swift").contains("Color.white"), "white lives only in the Look chip styles")
        #expect(!look.contains("photoUrl") && !look.contains("Avatar") && !look.contains("URL(") && !look.contains("session.") && !look.contains("AsyncImage"))
        #expect(!look.contains("query") && !look.contains("area") && !look.contains("text.isEmpty"))
        for (name, text) in Self.allSources() {
            #expect(!text.contains("preferredColorScheme") && !text.contains("overrideUserInterfaceStyle") && !text.contains("UIUserInterfaceStyle"), "\(name)")
        }
    }

    @Test(.enabled(if: FindVisualWiringTests.appSources != nil)) func theStyleTouchesOnlyTheFindScreenAndSharedRowsKeepTheirOwnSources() {
        for (name, text) in Self.allSources() where !["FindLook.swift", "FindScreen.swift", "FindFilterSheets.swift"].contains(name) {
            let tokens = name == "PlayerPicker.swift" ? ["findRowLook", "FindLook", "findTagLook", "FindFilterBlock", "FindKeyboard", "FindMenuChip"] : ["findRowLook", "FindLook", "findTagLook", "FindFlow", "FindFilterBlock", "FindKeyboard", "FindMenuChip"]
            for token in tokens { #expect(!text.contains(token), "\(name) \(token)") }
        }
        let find = Self.source("FindScreen.swift")
        #expect(find.components(separatedBy: "EPSearchField(").count - 1 == 2 && find.components(separatedBy: "FindKeyboard.hide()").count - 1 == 5)
        #expect(!find.contains("@FocusState") && !find.contains(".focused(") && !find.contains("FindField"))
        #expect(find.components(separatedBy: ".findRowLook()").count - 1 == 2)
        #expect(!find.contains(".findListStyle()") && !find.contains(".findFieldLook(") && !find.contains(".findChipLook(") && !find.contains(".findSideTabLook(") && !find.contains(".findHeaderRow()") && !find.contains(".findFilterRow()"))
        #expect(!Self.source("Components.swift").contains("findRowLook") && !Self.source("EventScreens.swift").contains("findRowLook"))
    }

    @Test(.enabled(if: FindVisualWiringTests.appSources != nil)) func theScreenIsTheSharedEmeraldShellWithSearchSegmentsAndChipsOnGreenAndRowsOnTheWhiteSheet() {
        let find = Self.source("FindScreen.swift")
        for token in ["EPTabRootScreen(title: \"Find\", titleSize: 28, topPadding: 18, controlsTopPadding: 17, trailing: { sideSwitcher }, controls: { findControls }, content: {",
                      "FindSideSwitch(selection: $side)", "sideButton(.sessions, \"Sessions\", \"find.side.sessions\")", "sideButton(.players, \"Players\", \"find.side.players\")",
                      "EPSearchField(title: \"Coach, club or area\", text: $sessionsQuery, identifier: \"find.search\", onSubmit: { FindKeyboard.hide() }, border: Color.clear)",
                      "EPSearchField(title: \"Name, @user or phone\", text: $playersQuery, identifier: \"find.players.search\", onSubmit: { FindKeyboard.hide() }, border: Color.clear)",
                      "FindPill(title: title, selected: selected, wraps: style != .who, avatar: avatar, style: style, action: action)", ".buttonStyle(EPButtonStyle(role: .secondary, fillsWidth: false))", ".epRow()", ".epText(.secondary)", ".epText(.primary)",
                      "Button { open.toggle() } label: { Text(title + \" ▾\").modifier(FindHeaderChipFrame(selected: active)) }"] {
            #expect(find.contains(token), "\(token)")
        }
        #expect(find.contains("List {\n                switch side {\n                case .sessions: sessionResults\n                case .players: playersResults\n                }\n            }"))
        #expect(find.contains("if filtersOpen { sessionFilters }") && find.contains("if filtersOpen { playersFilterPanel(readyViewer ?? FindViewer(children: [])) }"))
        #expect(find.contains("EPTabRootScreen(title: \"Find\", titleSize: 28, topPadding: 18,") && !find.contains("controlsMaxHeight:"), "the filter panel never scrolls: fixed header on both sides (24/68/126)")
        #expect(find.contains(".frame(minHeight: 54)\n        .padding(.vertical, 4)"), "people rows hold the 62 pt pitch")
        #expect(!find.contains("FindFilterBlock") && !find.contains("ViewThatFits") && !find.contains("@Environment(\\.epSurface)") && !find.contains("EmeraldPearl.chip("))
        let levelStart = find.range(of: "private struct MyLevelSheet: View {")!.lowerBound
        let levelEnd = find.range(of: "private struct FindSheetChip: View {", range: levelStart..<find.endIndex)!.lowerBound
        #expect(find.components(separatedBy: "ScrollView").count - 1 == 1 && find[levelStart..<levelEnd].contains("ScrollView"), "only the My-level sheet scrolls, never the filter panel")
        #expect(!find.contains(".navigationTitle(") && !find.contains(".navigationBarTitleDisplayMode(") && !find.contains(".listStyle(") && !find.contains(".toolbar(") || find.contains(".toolbar(.hidden, for: .navigationBar)"))
        let shell = Self.source("EmeraldPearl.swift")
        #expect(shell.contains("struct EPScreen<Controls: View, Trailing: View, Content: View>: View") && shell.contains(".accessibilityAddTraits(selected ? .isSelected : [])"))
        #expect(shell.contains("init(title: String? = nil, controlsMaxHeight: CGFloat? = nil, @ViewBuilder controls: () -> Controls, @ViewBuilder content: () -> Content)") && shell.contains("var wraps = false") && shell.contains("var optionIdentifier: ((Value) -> String)? = nil") && shell.contains("func epChipLook(selected: Bool, surface: EPSurface? = nil)"))
        #expect(shell.contains(".onSubmit { onSubmit?() }") && shell.contains(".accessibilityIdentifier(identifier ?? \"\")") && shell.contains(".accessibilityIdentifier(optionIdentifier?(option.value) ?? \"\")") && shell.contains(".accessibilityIdentifier(identifier ?? \"\")"))
        #expect(find.contains("func findStateRow() -> some View { epRow().listRowSeparator(.hidden) }"))
    }

    @Test(.enabled(if: FindVisualWiringTests.appSources != nil)) func theScreenCallsOnlyTheTypedSearchCommandsAndNoLegacyFindCalls() {
        let find = Self.source("FindScreen.swift")
        for token in [".search", ".searchPeople", "allPages(.listPlayers", "FindFilters", "PlayersFilters", "FindViewer(family: players)"] { #expect(find.contains(token), "\(token)") }
        for token in [".findProviders", ".findSessions", ".findEvents", "FindInput(", "FindEventsInput", "yourCoaches", "Labels.shared.find(", "AsyncImage", "AppLink.parse", ".link"] {
            #expect(!find.contains(token), "\(token)")
        }
        #expect(find.range(of: #"\bkids\b"#, options: .regularExpression) == nil && find.contains("shown.kidsOnly"))
    }

    @Test(.enabled(if: FindVisualWiringTests.appSources != nil)) func theApprovedCopyAndFilterRowsAreExactAndNothingElseIsInvented() {
        let find = Self.source("FindScreen.swift")
        for token in ["\"No sessions match right now.\"", "\"No one found.\"", "PlayersText.nearHeader(result, query: playersQuery, filters: playersFilters)",
                      "private var whatChips: some View {", "private var playersRoleChips: some View {", "FindFilterRow(label: \"For\")", "FindFilterRow(label: \"Level\")", "FindFilterRow(label: \"When\")", "FindFilterRow(label: \"Price\")",
                      "FindFilterRow(label: \"Area\", labelWidth: FindLook.playersLabelWidth)", "FindChip(title: \"All levels\", selected: filters.anyLevel", "FindDateRange.anyLabel", "FindTimeRange.anyLabel", "FindPriceRange.anyLabel"] {
            #expect(find.contains(token), "\(token)")
        }
        #expect(!find.contains("TextField(") && find.components(separatedBy: "Menu {").count - 1 == 0)
        #expect(find.contains("if signedIn {\n            FindSideSwitch(selection: $side)") && find.contains("if signedIn, let levelLabel = filters.levelLabel(viewer)") && find.contains("if viewer.isGuardian {"))
        #expect(!find.contains("typing") && !find.contains("sessionsContent") && !find.contains("playersContent"))
    }

    @Test(.enabled(if: FindVisualWiringTests.appSources != nil)) func resultsAreStaleAndViewerScopedLoadingAndErrorsAreReal() {
        let find = Self.source("FindScreen.swift")
        for token in ["FindLoad<FindSearchResult>", "FindLoad<PlayersSearchResult>", "FindLoad<[Player]>", ".begin(scope: scope)", "current: checkoutReadScope(session)",
                      "if Task.isCancelled { return }", "try? await Task.sleep(for: .milliseconds(300))", ".task(id: key) { await run(key) }", ".task(id: scope) { await loadFamily(scope) }", ".refreshable { await fetch(runKey) }",
                      "FindStateRow.loading", "FindStateRow.failed(message)", "FindStateRow.empty(", "Button(\"Try again\", action: retry)", "session.handle(error)"] {
            #expect(find.contains(token), "\(token)")
        }
        #expect(find.contains("@MainActor\nprivate enum FindStateRow {") && find.components(separatedBy: "private enum FindStateRow").count - 1 == 1)
        #expect(find.contains("guard signedIn, FindBoundary.mayDispatch(ticket: scope, current: readScope, signedIn: signedIn) else { return }") && find.contains("case .loaded(let players): return .ready(FindViewer(family: players))"))
        #expect(!find.contains("try? await session.api") && !find.contains("?? []"))
    }

    @Test(.enabled(if: FindVisualWiringTests.appSources != nil)) func photosTypeLinesAndRoutesComeOnlyFromRealFieldsAndSafeTargets() {
        let find = Self.source("FindScreen.swift")
        for token in ["Avatar(name: name, photoUrl: photoUrl, size: FindLook.photo, corner: FindLook.photoCorner).accessibilityHidden(true)", "photoUrl: card.providerPhotoUrl", "photoUrl: player.photoUrl",
                      "FindCardText.lines(card)", "PlayersText.subtitle(player)",
                      "FindRoute.session(card, date:", "PlayersText.route(player)",
                      "Button { navigator.open(route, isProvider: session.account?.isProvider ?? false) } label: { content().findRowLook().contentShape(Rectangle()) }", "@Environment(Navigator.self) private var navigator"] {
            #expect(find.contains(token), "\(token)")
        }
        #expect(find.components(separatedBy: "Avatar(").count - 1 == 4 && !find.contains("sessionId") && !find.contains("eventId") && !find.contains("providerSlug"))
        #expect(find.contains(".epRow()") && find.contains("FindLook.chipTarget") && !find.contains(".alignmentGuide(.listRowSeparatorLeading)") && !find.contains(".listRowInsets("))
        #expect(find.contains("HStack(alignment: .top, spacing: FindLook.photoGap)"))
        #expect(!find.contains("Near you") && !find.contains(".inline") && !find.contains("NavigationLink") && !find.contains("Picker("))
        #expect(find.components(separatedBy: ".buttonStyle(.plain)").count - 1 == 5 && find.components(separatedBy: "navigator.open(").count - 1 == 1)
    }

    @Test(.enabled(if: FindVisualWiringTests.appSources != nil)) func chipsAreSelectableAndAnnouncedAndEveryControlKeepsItsIdentifierIncludingBothSideTabs() {
        let find = Self.source("FindScreen.swift")
        #expect(find.components(separatedBy: ".accessibilityIdentifier(identifier)").count - 1 == 6)
        let shell = Self.source("EmeraldPearl.swift")
        let chipBlock = shell.components(separatedBy: "struct EPChip: View {").last?.components(separatedBy: "struct EPSegmentBody").first ?? ""
        let segmentBlock = shell.components(separatedBy: "struct EPSegmented<Value: Hashable>: View {").last?.components(separatedBy: "struct EPSegmentStyle").first ?? ""
        let switchStart = find.range(of: "private struct FindSideSwitch: View {")!.lowerBound
        let switchEnd = find.range(of: "private struct FindChip: View {", range: switchStart..<find.endIndex)!.lowerBound
        #expect(find.components(separatedBy: ".accessibilityAddTraits(").count - 1 == 1 && find[switchStart..<switchEnd].contains(".accessibilityAddTraits(selection == value ? .isSelected : [])"), "traits live only in the side switch")
        #expect(chipBlock.components(separatedBy: ".accessibilityAddTraits(selected ? .isSelected : [])").count - 1 == 1)
        #expect(segmentBlock.components(separatedBy: ".accessibilityAddTraits(selection == option.value ? .isSelected : [])").count - 1 == 1)
        for token in [".accessibilityLabel(\"\\(name), \\(title)\")", ".accessibilityIdentifier(\"find.side\")", "sideButton(.sessions, \"Sessions\", \"find.side.sessions\")", "sideButton(.players, \"Players\", \"find.side.players\")", ".onChange(of: side) { _, _ in FindKeyboard.hide() }", "identifier: \"find.search\"",
                      "identifier: \"find.players.search\"", "\"find.what.\\(what.label)\"", "\"find.level.mine\"", "\"find.level.any\"", "identifier: \"find.day\"", "identifier: \"find.time\"", "identifier: \"find.price\"",
                      "\"find.loading\"", "\"find.error\"", "identifier: \"find.empty\"", "identifier: \"find.players.empty\"", ".scrollDismissesKeyboard(.interactively)", ".textInputAutocapitalization(.never)", ".autocorrectionDisabled()"] {
            #expect(find.contains(token), "\(token)")
        }
        #expect(find.components(separatedBy: "onSubmit: { FindKeyboard.hide() }").count - 1 == 2 && find.components(separatedBy: "FindKeyboard.hide()").count - 1 == 5)
        #expect(find.components(separatedBy: "\"find.side.sessions\"").count - 1 == 1 && find.components(separatedBy: "\"find.side.players\"").count - 1 == 1)
    }
}
