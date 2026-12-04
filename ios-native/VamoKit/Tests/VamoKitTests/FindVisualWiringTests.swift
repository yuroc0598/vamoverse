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
        #expect(S.findFieldBorder == 0xD5D5D9 && S.findIdleBorder == 0x8F8F96 && S.findIdleBorder != S.findFieldBorder)
        #expect(S.contrast(S.findFieldBorder, S.paper) < 3.0 && S.contrast(S.findFieldBorder, S.surface) < 3.0)
        #expect(S.contrast(S.findIdleBorder, S.paper) >= 3.0 && S.contrast(S.findIdleBorder, S.surface) >= 3.0)
        #expect(S.contrast(S.accent, S.paper) >= 7 && S.contrast(S.accent, S.surface) >= 7)
        #expect(S.contrast(S.ink, S.paper) >= 4.5 && S.contrast(S.muted, S.paper) >= 4.5)
        #expect(S.luminance(S.paper) > S.luminance(S.findIdleBorder))
    }

    @Test func theAppSourceAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        let present = Self.appSources != nil
        print("FIND VISUAL gate: required=\(required) appSourcesPresent=\(present)")
        #expect(present || !required)
    }

    @Test(.enabled(if: FindVisualWiringTests.appSources != nil)) func everyFindStyleAppliesInLightOnlyAndEachDarkBranchIsTheOriginalValue() {
        let look = Self.source("FindLook.swift")
        for token in ["static let rowMinHeight: CGFloat = 62", "static let rowExtraPadding: CGFloat = 6", "static let fieldRadius: CGFloat = 8", "static let fieldHeight: CGFloat = 44", "static let fieldInset: CGFloat = 10", "Color(hex: CalendarPaletteSpec.findIdleBorder)"] {
            #expect(look.contains(token), "\(token)")
        }
        #expect(look.contains(".listRowSeparatorTint(scheme == .light ? CalendarPalette.line : nil)") && look.contains(".tint(scheme == .light ? CalendarPalette.accent : nil)"))
        #expect(look.contains(".frame(minHeight: light ? FindLook.fieldHeight : nil)") && look.contains(".padding(.horizontal, light ? FindLook.fieldInset : 0)"))
        #expect(look.contains(".background(light ? Color(hex: CalendarPaletteSpec.paper) : Color.clear, in: RoundedRectangle(cornerRadius: FindLook.fieldRadius))"))
        #expect(look.contains(".strokeBorder(light ? (focused ? CalendarPalette.accent : FindLook.idleBorder) : Color.clear, lineWidth: light && focused ? 2 : 1)"))
        #expect(look.contains("struct FindFieldLook: ViewModifier {\n    let focused: Bool") && look.contains("func findFieldLook(focused: Bool) -> some View { modifier(FindFieldLook(focused: focused)) }"))
        #expect(!look.contains("findFieldBorder") && !look.contains("FindLook.fieldBorder") && !look.contains("text.isEmpty") && !look.contains("query") && !look.contains("area"))
        #expect(look.contains(".padding(.vertical, scheme == .light ? FindLook.rowExtraPadding : 0)") && look.contains(".frame(minHeight: scheme == .light ? FindLook.rowMinHeight : nil)"))
        #expect(!look.contains("photoUrl") && !look.contains("Avatar") && !look.contains("URL(") && !look.contains("session.") && !look.contains("AsyncImage"))
        for (name, text) in Self.allSources() {
            #expect(!text.contains("preferredColorScheme") && !text.contains("overrideUserInterfaceStyle") && !text.contains("UIUserInterfaceStyle"), "\(name)")
        }
    }

    @Test(.enabled(if: FindVisualWiringTests.appSources != nil)) func theStyleTouchesOnlyTheFindScreenAndSharedRowsKeepTheirOwnSources() {
        for (name, text) in Self.allSources() where !["FindLook.swift", "FindScreen.swift"].contains(name) {
            for token in ["findListStyle", "findFieldLook", "findRowLook", "FindLook", "findChipLook", "findTagLook", "FindFlow", "findSideTabLook", "FindSideTabLook"] { #expect(!text.contains(token), "\(name) \(token)") }
        }
        let find = Self.source("FindScreen.swift")
        #expect(find.components(separatedBy: ".findFieldLook(focused:").count - 1 == 2)
        #expect(find.components(separatedBy: "@FocusState").count - 1 == 1 && find.contains("private enum FindField { case sessions, players }"))
        #expect(find.components(separatedBy: ".findRowLook()").count - 1 == 2)
        #expect(find.components(separatedBy: ".findListStyle()").count - 1 == 1)
        #expect(!Self.source("Components.swift").contains("findRowLook") && !Self.source("EventScreens.swift").contains("findRowLook"))
    }

    @Test func theFrozenAfterChipAndKidsTagColorsMeetTextContrastAndKeepTheirOwnTokens() {
        #expect(S.findChipBorder == 0xD5D5D9 && S.findKidsTagFill == 0xEFE1FB && S.findKidsTagInk == 0x581C87)
        #expect(S.findChipBorder == S.findFieldBorder && S.findChipBorder != S.findIdleBorder)
        #expect(S.contrast(S.ink, S.surface) >= 4.5 && S.contrast(S.accent, S.tint) >= 4.5 && S.contrast(S.findKidsTagInk, S.findKidsTagFill) >= 4.5)
    }

    @Test(.enabled(if: FindVisualWiringTests.appSources != nil)) func theChipAndTagStylesApplyInLightOnlyAndEachDarkBranchIsAStockValue() {
        let look = Self.source("FindLook.swift")
        #expect(look.contains(".font(.footnote.weight(selected ? .bold : .semibold))"))
        #expect(look.contains(".foregroundStyle(light ? (selected ? CalendarPalette.accent : CalendarPalette.ink) : (selected ? Color.accentColor : Color.primary))"))
        #expect(look.contains("light ? (selected ? CalendarPalette.tint : CalendarPalette.surface) : (selected ? Color.accentColor.opacity(0.15) : Color.clear)"))
        #expect(look.contains("strokeBorder(light ? (selected ? CalendarPalette.accent : FindLook.chipBorder) : (selected ? Color.accentColor : Color.secondary.opacity(0.4)), lineWidth: 1)"))
        #expect(!look.contains("CalendarPalette.ink : CalendarPalette.surface") && !look.contains("Color.white"))
        #expect(look.contains(".frame(minHeight: FindLook.chipTarget)") && look.contains("static let chipTarget: CGFloat = 44"))
        #expect(look.contains("static let photo: CGFloat = 42") && look.contains("static let photoCorner: CGFloat = 8") && look.contains("static let chipRadius: CGFloat = 8"))
        #expect(look.contains("static let chipBorder = Color(hex: CalendarPaletteSpec.findChipBorder)") && look.contains("static let tagFill = Color(hex: CalendarPaletteSpec.findKidsTagFill)") && look.contains("static let tagInk = Color(hex: CalendarPaletteSpec.findKidsTagInk)"))
        #expect(look.contains(".foregroundStyle(scheme == .light ? FindLook.tagInk : Color.primary)") && look.contains("scheme == .light ? FindLook.tagFill : Color.secondary.opacity(0.2)"))
        #expect(look.contains("static let rowInset: CGFloat = 16") && look.contains("static let photoGap: CGFloat = 12") && look.contains("static var separatorInset: CGFloat { rowInset + photo + photoGap }"))
        #expect(look.contains(".foregroundStyle(light ? (selected ? CalendarPalette.accent : CalendarPalette.muted) : (selected ? Color.accentColor : Color.secondary))"))
        #expect(look.contains(".fill(selected ? (light ? CalendarPalette.accent : Color.accentColor) : Color.clear)") && look.contains("static let sideUnderline: CGFloat = 2"))
        #expect(look.contains(".frame(maxWidth: .infinity, minHeight: FindLook.chipTarget)") && look.contains(".font(.footnote.weight(selected ? .bold : .semibold))"))
        #expect(!look.contains("query") && !look.contains("area") && !look.contains("text.isEmpty"))
        for (name, text) in Self.allSources() where name != "FindLook.swift" {
            for token in ["findKidsTag", "findChipBorder", "tagFill", "tagInk"] { #expect(!text.contains(token), "\(name) \(token)") }
        }
    }

    @Test(.enabled(if: FindVisualWiringTests.appSources != nil)) func theScreenCallsOnlyTheTypedSearchCommandsAndNoLegacyFindCalls() {
        let find = Self.source("FindScreen.swift")
        for token in [".findSearch", ".playersSearch", ".familyList", "FindFilters", "PlayersFilters", "FindViewer(family: players)"] { #expect(find.contains(token), "\(token)") }
        for token in [".findProviders", ".findSessions", ".findEvents", "FindInput(", "FindEventsInput", "yourCoaches", "Labels.shared.find(", "AsyncImage", "AppLink.parse", ".link"] {
            #expect(!find.contains(token), "\(token)")
        }
        #expect(find.range(of: #"\bkids\b"#, options: .regularExpression) == nil && find.contains("shown.kidsOnly"))
    }

    @Test(.enabled(if: FindVisualWiringTests.appSources != nil)) func theApprovedCopyAndFilterRowsAreExactAndNothingElseIsInvented() {
        let find = Self.source("FindScreen.swift")
        for token in ["TextField(\"Coach, club or area\", text: $sessionsQuery)", "TextField(\"Name or @username\", text: $playersQuery)", "\"Nothing matches. Try fewer filters.\"", "\"No one found.\"",
                      ".navigationTitle(\"Find\")", "FindSideTab(title: \"Sessions\", selected: side == .sessions, identifier: \"find.side.sessions\")", "FindSideTab(title: \"Players\", selected: side == .players, identifier: \"find.side.players\")", "PlayersText.nearHeader(result, query: playersQuery, filters: playersFilters)", ".navigationBarTitleDisplayMode(.large)", "\"Kids only\"",
                      "FindFilterRow(label: \"What\")", "FindFilterRow(label: \"For\")", "FindFilterRow(label: \"Level\")", "FindFilterRow(label: \"When\")", "FindFilterRow(label: \"Price\")",
                      "FindFilterRow(label: \"Role\", labelWidth: FindLook.playersLabelWidth)", "FindFilterRow(label: \"Area\", labelWidth: FindLook.playersLabelWidth)", "FindChip(title: \"Any\", selected: filters.anyLevel", "FindPrice.anyDayLabel", "FindPrice.anyTimeLabel", "FindPrice.anyLabel"] {
            #expect(find.contains(token), "\(token)")
        }
        #expect(find.components(separatedBy: "TextField(").count - 1 == 2 && find.components(separatedBy: "Menu {").count - 1 == 1)
        #expect(find.contains("if signedIn, let levelLabel = filters.levelLabel(viewer)") && find.contains("if viewer.isGuardian {") && find.contains("if filters.what.showsPeople {"))
    }

    @Test(.enabled(if: FindVisualWiringTests.appSources != nil)) func resultsAreStaleAndViewerScopedLoadingAndErrorsAreRealAndTypingShowsResultsFirst() {
        let find = Self.source("FindScreen.swift")
        for token in ["FindLoad<FindSearchResult>", "FindLoad<PlayersSearchResult>", "FindLoad<[Player]>", ".begin(scope: scope)", "current: checkoutReadScope(session)",
                      "if Task.isCancelled { return }", "try? await Task.sleep(for: .milliseconds(300))", ".task(id: key) { await run(key) }", ".task(id: scope) { await loadFamily(scope) }", ".refreshable { await fetch(runKey) }",
                      "FindStateRow.loading", "FindStateRow.failed(message)", "FindStateRow.empty(", "Button(\"Try again\", action: retry)", "session.handle(error)"] {
            #expect(find.contains(token), "\(token)")
        }
        #expect(find.contains("if typing {\n            sessionResults\n            sessionFilters\n        } else {\n            sessionFilters\n            sessionResults\n        }"))
        #expect(find.contains("if typing {\n            playersResults\n            playersFilterRows\n        } else {\n            playersFilterRows\n            playersResults\n        }"))
        #expect(find.contains("@MainActor\nprivate enum FindStateRow {") && find.components(separatedBy: "private enum FindStateRow").count - 1 == 1)
        #expect(find.contains("guard signedIn, FindBoundary.mayDispatch(ticket: scope, current: readScope, signedIn: signedIn) else { return }") && find.contains("case .loaded(let players): return .ready(FindViewer(family: players))"))
        #expect(!find.contains("try? await session.api") && !find.contains("?? []"))
    }

    @Test(.enabled(if: FindVisualWiringTests.appSources != nil)) func photosTypeLinesAndRoutesComeOnlyFromRealFieldsAndSafeTargets() {
        let find = Self.source("FindScreen.swift")
        for token in ["Avatar(name: name, photoUrl: photoUrl, size: FindLook.photo, corner: FindLook.photoCorner).accessibilityHidden(true)", "photoUrl: card.providerPhotoUrl", "photoUrl: person.photoUrl", "photoUrl: player.photoUrl",
                      "FindCardText.lines(card)", "FindCardText.personTypeLine(person)", "FindCardText.personDetailLine(person)", "PlayersText.subtitle(player)",
                      "FindRoute.session(card)", "FindRoute.person(person)", "PlayersText.route(player)",
                      "Button { navigator.open(route, isProvider: session.account?.isProvider ?? false) } label: { content().findRowLook().contentShape(Rectangle()) }", "@Environment(Navigator.self) private var navigator"] {
            #expect(find.contains(token), "\(token)")
        }
        #expect(find.components(separatedBy: "Avatar(").count - 1 == 1 && !find.contains("sessionId") && !find.contains("eventId") && !find.contains("providerSlug"))
        #expect(find.contains(".alignmentGuide(.listRowSeparatorLeading) { _ in FindLook.separatorInset }") && find.contains("FindLook.chipTarget"))
        #expect(find.contains(".listRowInsets(EdgeInsets(top: 0, leading: FindLook.rowInset, bottom: 0, trailing: FindLook.rowInset))") && find.contains("HStack(alignment: .top, spacing: FindLook.photoGap)"))
        #expect(!find.contains("Near you") && !find.contains(".inline") && !find.contains("NavigationLink") && !find.contains("Picker("))
        #expect(find.components(separatedBy: ".buttonStyle(.plain)").count - 1 == 3 && find.components(separatedBy: "navigator.open(").count - 1 == 1)
    }

    @Test(.enabled(if: FindVisualWiringTests.appSources != nil)) func chipsAreSelectableAndAnnouncedAndEveryControlHasAnIdentifier() {
        let find = Self.source("FindScreen.swift")
        #expect(find.components(separatedBy: ".accessibilityAddTraits(selected ? .isSelected : [])").count - 1 == 2)
        #expect(find.components(separatedBy: ".accessibilityIdentifier(identifier)").count - 1 == 4)
        for token in [".accessibilityAddTraits(selected ? .isSelected : [])", ".accessibilityLabel(\"\\(name), \\(title)\")", ".accessibilityIdentifier(\"find.side\")", ".accessibilityLabel(\"Find\")", ".accessibilityElement(children: .contain)", "identifier: \"find.side.sessions\"", "identifier: \"find.side.players\"", ".onChange(of: side) { _, _ in focused = nil }", ".accessibilityIdentifier(\"find.search\")",
                      ".accessibilityIdentifier(\"find.players.search\")", "\"find.what.\\(what.label)\"", "\"find.level.mine\"", "\"find.level.any\"", "identifier: \"find.day\"", "identifier: \"find.time\"", "identifier: \"find.price\"",
                      "\"find.loading\"", "\"find.error\"", "identifier: \"find.empty\"", "identifier: \"find.players.empty\"", ".scrollDismissesKeyboard(.interactively)", ".textInputAutocapitalization(.never)"] {
            #expect(find.contains(token), "\(token)")
        }
    }
}
