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
        #expect(thread.contains("EPPageHeader(title: TodoThreadCopy.title, back: { dismiss() })") && detail.contains("EPPageHeader(title: TodoThreadCopy.detailsTitle, back: { dismiss() })"))
        for (name, text) in [("TodoThreadScreen", thread), ("TodoDetailScreen", detail)] {
            for banned in ["preferredColorScheme", "NavigationLink", "NavigationStack", "Color(", "Color.", "#", "TextField", "EPSearchField", "EPChip", "EPSegmented", "UIColor"] { #expect(!text.contains(banned), "\(name) \(banned)") }
        }
        #expect(thread.contains("EPCheck(isDone: false)") && !thread.contains("EPCheckButton") && !thread.contains("manual"), "open and done rows both show the locked empty outline circle")
        #expect(thread.contains("AppLink.todoItem(id: item.id)") && thread.contains(".epRow()") && thread.contains("TodoThreadCopy.doneToggle"))
        #expect(thread.contains("TodoThreadCopy.cancel") && !thread.contains("TodoThreadCopy.back"))
        #expect(thread.contains("item.secondaryIsDestructive ? .destructive : .secondary"))
    }

    @Test(.enabled(if: TodoThreadScreenTests.appSources != nil)) func theOpenSectionSitsInWhiteCardsWithCenteredTallActions() {
        let thread = Self.source("TodoThreadScreen.swift")
        #expect(thread.contains(".background(EP.white, in: RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.cardRadius, style: .continuous))"), "individual white cards")
        #expect(thread.contains("VStack(alignment: .leading, spacing: 13)"), "cards sit ~13 apart")
        #expect(thread.contains(".background(EP.green, in: RoundedRectangle(cornerRadius: 10, style: .continuous))") && thread.contains(".frame(minHeight: 44)"), "tall primary pills")
        #expect(thread.contains(".frame(maxWidth: .infinity, alignment: .center)"), "actions centered")
        #expect(thread.contains(".foregroundStyle(role == .destructive ? EP.red : EP.green)"), "secondaries are plain text with Remind in green (frames 12/13 pixels)")
        #expect(thread.contains(".padding(.horizontal, item.kind == \"attendance\" ? 6 : 10)"), "Everyone came renders about 115 wide and Got it 58 per frame 13 (fix-1 overshot 67 at 14); Remind is green, Decline red (frames 12/13 pixels)")
        #expect(thread.contains("private var shownSecondary: TodoList.Action? { item.kind == \"attendance\" ? nil : item.secondary }"), "attendance rows show only Everyone came")
    }
}
