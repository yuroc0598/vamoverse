import Foundation
import Testing
@testable import VamoKit

struct InviteLevelAskTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("InviteLevelAsk.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test(.enabled(if: InviteLevelAskTests.appSources != nil)) func theHelperAsksOnceForTheNamedPlayer() throws {
        let helper = Self.source("InviteLevelAsk.swift")
        try #require(!helper.isEmpty)
        #expect(helper.contains("static func player(session: SessionStore, error: APIError) async -> Player?"), "one fetch for the player the server names")
        #expect(helper.contains("error.detail(\"playerId\")"), "the server names the player, nobody else")
        #expect(helper.contains("PlayerProfileForm(player: p) { player = nil; await onSaved() }"), "saving closes the sheet and goes back, nothing is accepted by itself")
        #expect(!helper.contains("sendAccept") && !helper.contains("acceptInvite"), "the helper never accepts")
    }

    @Test(.enabled(if: InviteLevelAskTests.appSources != nil)) func everyAcceptCatchesTheRefusal() throws {
        for name in ["AcceptPaySheet.swift", "SeriesAcceptSheet.swift", "InviteCardViews.swift", "InboxScreens.swift", "CalendarAgendaViews.swift"] {
            let screen = Self.source(name)
            try #require(!screen.isEmpty)
            #expect(screen.contains("InviteLevelAsk.player(session: session, error: error)"), "\(name) resolves the named player through the helper")
        }
        #expect(Self.source("InviteCardViews.swift").contains("case .level(let player):"), "the card runner carries the player back to the card")
    }

    @Test(.enabled(if: InviteLevelAskTests.appSources != nil)) func everyAcceptMountsTheSheet() throws {
        for name in ["AcceptPaySheet.swift", "SeriesAcceptSheet.swift", "InviteCardViews.swift", "InboxScreens.swift", "CalendarAgendaViews.swift"] {
            let screen = Self.source(name)
            try #require(!screen.isEmpty)
            #expect(screen.contains("inviteLevelAskSheet(player: $addingLevel)"), "\(name) mounts the shared sheet")
        }
    }
}
