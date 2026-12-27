import Foundation
import Testing
@testable import VamoKit

struct FindSessionsOnlyTests {
    private static let appDirectory: URL? = {
        if let path = ProcessInfo.processInfo.environment["VK_APP_SOURCES"] { return URL(fileURLWithPath: path, isDirectory: true) }
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("FindScreen.swift").path) ? candidate : nil
    }()

    private static func app(_ name: String) -> String {
        guard let appDirectory else { return "" }
        return (try? String(contentsOf: appDirectory.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func result(_ json: String) -> FindSearchResult {
        try! VamoJSON.decoder().decode(FindSearchResult.self, from: Data(json.utf8))
    }

    private static let person = #"{"providerId":"prv_1","slug":"alex-rivera","name":"Alex Rivera","photoUrl":null,"roleLabel":"Coach","rating":"NTRP 4.5","area":"Fremont","fromText":"from $60","nextOpenText":"Open today"}"#
    private static func session(_ id: String, _ title: String) -> String {
        #"{"kind":"session","sessionId":"\#(id)","eventId":null,"title":"\#(title)","providerName":"Alex Rivera","whenText":"Sat, Dec 5 · 7 AM","levelText":null,"kidsOnly":false,"spotsText":null,"priceText":"$60","needsOk":null,"link":"/s/\#(id)","target":{"kind":"session","id":"\#(id)"}}"#
    }

    @Test func aResultWithOnlyProviderSummariesHasNoSessionsSoTheNormalEmptyStateShows() {
        let providerOnly = Self.result(#"{"level":null,"yourCoaches":[],"people":[\#(Self.person)],"sessions":[]}"#)
        #expect(providerOnly.hasNoSessions && !providerOnly.isEmpty && providerOnly.people.count == 1)
        let nothing = Self.result(#"{"level":null,"yourCoaches":[],"people":[],"sessions":[]}"#)
        #expect(nothing.hasNoSessions && nothing.isEmpty)
    }

    @Test func realSessionsKeepTheirOrderAndAreNeverHiddenByProviderSummariesOrTheirProviderName() {
        let both = Self.result(#"{"level":null,"yourCoaches":[],"people":[\#(Self.person)],"sessions":[\#(Self.session("ses_1", "Private lesson")),\#(Self.session("ses_2", "Tuesday clinic")),\#(Self.session("ses_3", "Alex Rivera"))]}"#)
        #expect(!both.hasNoSessions && both.sessions.map(\.title) == ["Private lesson", "Tuesday clinic", "Alex Rivera"] && both.sessions.map(\.id) == ["session:ses_1", "session:ses_2", "session:ses_3"])
        #expect(both.sessions.allSatisfy { FindRoute.session($0) != nil } && both.sessions.map { FindCardText.lines($0).title } == ["Private lesson", "Tuesday clinic", "Alex Rivera"])
        let sessionsOnly = Self.result(#"{"level":null,"yourCoaches":[],"people":[],"sessions":[\#(Self.session("ses_9", "Paid hitting"))]}"#)
        #expect(!sessionsOnly.hasNoSessions && sessionsOnly.sessions.count == 1)
    }

    @Test func theServerStillSendsProviderSummariesAndTheModelStillDecodesThemUnchanged() {
        let result = Self.result(#"{"level":null,"yourCoaches":[],"people":[\#(Self.person)],"sessions":[]}"#)
        #expect(result.people.map(\.name) == ["Alex Rivera"] && FindRoute.person(result.people[0]) == .provider(slug: "alex-rivera"))
        #expect(FindWhat.allCases.map(\.showsPeople) == [true, true, false, true, false, false])
    }

    @Test(.enabled(if: FindSessionsOnlyTests.appDirectory != nil)) func theSessionsTabRendersOnlyRealSessionsAndEventsAndBasesItsEmptyStateOnThem() {
        let find = Self.app("FindScreen.swift")
        for token in ["if result.hasNoSessions {", "ForEach(result.sessions) { card in", "FindNavigationRow(route: FindRoute.session(card, date:", "FindSessionRow(card: card, juniors: viewer.children", ".accessibilityIdentifier(\"find.session.\\(card.id)\")",
                      "FindStateRow.empty(\"No sessions match right now.\", identifier: \"find.empty\")"] {
            #expect(find.contains(token), "\(token)")
        }
        for token in ["result.people", "FindPersonRow", "find.person.", "FindRoute.person", "showsPeople", "result.isEmpty", "personTypeLine", "personDetailLine", "FindPersonCard", "result.sessions.filter", "result.sessions.prefix", "result.sessions.dropFirst", "providerName =="] { #expect(!find.contains(token), "\(token)") }
        #expect(find.components(separatedBy: "ForEach(result.sessions)").count - 1 == 1)
        let branch = find.components(separatedBy: "if result.hasNoSessions {").last ?? ""
        let order = ["FindStateRow.empty(\"No sessions match right now.", "} else {", "ForEach(result.sessions) { card in"].compactMap { branch.range(of: $0)?.lowerBound }
        #expect(order.count == 3 && order == order.sorted())
        #expect(!branch.components(separatedBy: "ForEach(result.sessions)").first!.contains("ForEach"))
    }

    @Test(.enabled(if: FindSessionsOnlyTests.appDirectory != nil)) func playersResultsAndTheProviderProfileRouteAreUntouched() {
        let find = Self.app("FindScreen.swift")
        for token in ["ForEach(result.results) { player in", "FindNavigationRow(route: PlayersText.route(player)) { FindPlayerRow(player: player) }", "chevron: PlayersText.route(player) != nil", "FindStateRow.empty(\"No one found.\", identifier: \"find.players.empty\")"] {
            #expect(find.contains(token), "\(token)")
        }
        #expect(find.contains("if result.results.isEmpty {\n                FindStateRow.empty(\"No one found.\", identifier: \"find.players.empty\")"))
        #expect(Self.app("Navigator.swift").contains("case .provider(let slug, let invite): ProviderScreen(slug: slug, invite: invite, account: account)") && Self.app("Navigator.swift").contains("case .player(let userId): PlayerProfileScreen(userId: userId, account: account)"))
    }
}
