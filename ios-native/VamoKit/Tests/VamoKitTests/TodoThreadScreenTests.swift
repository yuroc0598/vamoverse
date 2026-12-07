import Foundation
import Testing
@testable import VamoKit

struct TodoThreadScreenTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("MainTabs.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func thread(_ json: String) throws -> TodoThread {
        try VamoJSON.decoder().decode(TodoThread.self, from: Data(json.utf8))
    }

    @Test func aConfirmedSecondaryActionReadsDestructiveAndAPlainOneDoesNot() throws {
        let player = try Self.thread(TodoThreadRealFixtures.playerOpen)
        let invite = try #require(player.open.first(where: { $0.kind == "invite" }))
        #expect(invite.secondary?.key == "decline" && invite.secondary?.confirm != nil && invite.secondaryIsDestructive)
        let coach = try Self.thread(TodoThreadRealFixtures.coachOpen)
        let claim = try #require(coach.open.first(where: { $0.kind == "claim" }))
        #expect(claim.secondary?.key == "remind" && claim.secondary?.confirm == nil && !claim.secondaryIsDestructive)
        #expect(!claim.isDone && claim.primary?.label == "Got it")
    }

    @Test func everyRealFixtureKeepsItsCircleStatic() throws {
        for json in [TodoThreadRealFixtures.playerOpen, TodoThreadRealFixtures.coachOpen] {
            let thread = try Self.thread(json)
            for item in thread.open + thread.done { #expect(!item.manual, "\(item.id)") }
        }
    }

    @Test func theConfirmationOffersCancelAndTheServersConfirmLabel() {
        #expect(TodoThreadCopy.cancel == "Cancel" && TodoThreadCopy.detailsTitle == "To do details")
    }

    @Test(.enabled(if: TodoThreadScreenTests.appSources != nil)) func theThreadAndDetailSitInTheFoundationShellWithoutOwnColorsNavigationOrComposer() {
        let thread = Self.source("TodoThreadScreen.swift"), detail = Self.source("TodoDetailScreen.swift")
        #expect(thread.contains("EPScreen(title: TodoThreadCopy.title)") && detail.contains("EPScreen(title: TodoThreadCopy.detailsTitle)"))
        for (name, text) in [("TodoThreadScreen", thread), ("TodoDetailScreen", detail)] {
            for banned in ["preferredColorScheme", "NavigationLink", "NavigationStack", "Color(", "Color.", "#", "TextField", "EPSearchField", "EPChip", "EPSegmented", "UIColor"] { #expect(!text.contains(banned), "\(name) \(banned)") }
        }
        #expect(thread.contains("EPCheck(isDone: item.isDone)") && !thread.contains("EPCheckButton") && !thread.contains("manual"))
        #expect(thread.contains("AppLink.todoItem(id: item.id)") && thread.contains(".epRow()") && thread.contains("TodoThreadCopy.doneToggle"))
        #expect(thread.contains("TodoThreadCopy.cancel") && !thread.contains("TodoThreadCopy.back"))
        #expect(thread.contains("item.secondaryIsDestructive ? .destructive : .secondary"))
    }
}
