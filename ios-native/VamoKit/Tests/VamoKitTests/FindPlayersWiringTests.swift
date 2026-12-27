import Foundation
import Testing
@testable import VamoKit

/// Source pins for the r6 Find → Players page (p. 12). Static pins only: they do not prove the app compiles or renders.
struct FindPlayersWiringTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("FindPlayersLook.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test func theAppSourceAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        #expect(Self.appSources != nil || !required)
    }

    @Test(.enabled(if: FindPlayersWiringTests.appSources != nil)) func theNearHeaderIsAnAccessibilityHeaderWithAStableIdentifierAndTheServerDecidesWhenItShows() {
        let look = Self.source("FindPlayersLook.swift")
        for token in ["struct FindPlayersNearHeader: View", ".font(.footnote.weight(.semibold))", ".epText(.primary)", ".accessibilityAddTraits(.isHeader)", ".accessibilityIdentifier(\"find.players.near\")"] {
            #expect(look.contains(token), "\(token)")
        }
        let find = Self.source("FindScreen.swift")
        #expect(find.contains("if let near = PlayersText.nearHeader(result, query: playersQuery, filters: playersFilters) {\n                    FindPlayersNearHeader(text: near).findStateRow()"))
        #expect(!find.contains("Text(near)"))
    }

    @Test(.enabled(if: FindPlayersWiringTests.appSources != nil)) func playerRowsKeepOneLinePerFieldUnlessTheTypeSizeIsAnAccessibilitySize() {
        let look = Self.source("FindPlayersLook.swift")
        for token in ["@Environment(\\.dynamicTypeSize) private var typeSize", "content.lineLimit(typeSize.isAccessibilitySize ? nil : 1)", "func findPlayersLineLimit() -> some View"] {
            #expect(look.contains(token), "\(token)")
        }
        let find = Self.source("FindScreen.swift")
        #expect(find.contains("lines: [(PlayersText.subtitle(player), false)], chevron: PlayersText.route(player) != nil)\n            .findPlayersLineLimit()"))
    }

    @Test(.enabled(if: FindPlayersWiringTests.appSources != nil)) func theLookFileOwnsOnlyPlayerPiecesAndInventsNoNavigationOrNewDiscoverability() {
        let look = Self.source("FindPlayersLook.swift")
        for forbidden in ["NavigationLink", "Navigator", "AppLink", "preferredColorScheme", "Color(", "#", "api.run", "adultOnly"] {
            #expect(!look.contains(forbidden), "\(forbidden)")
        }
        let find = Self.source("FindScreen.swift")
        #expect(find.contains("PlayersSearchInput") == false && find.contains("let input = selected.input(query: text, viewer: viewer)"))
    }

    @Test func theSearchInputStaysAdultOnlyAndTheNearRadiusIsSentOnlyForTheBareDefault() {
        var bare = PlayersFilters()
        #expect(bare.input(query: "  ").adultOnly && bare.input(query: "").nearMiles == PlayersText.nearRadiusMiles)
        #expect(bare.input(query: "al").adultOnly && bare.input(query: "al").nearMiles == nil)
        bare.role = .coach
        #expect(bare.input(query: "").adultOnly && bare.input(query: "").nearMiles == nil && bare.input(query: "").role == "coach")
    }
}
