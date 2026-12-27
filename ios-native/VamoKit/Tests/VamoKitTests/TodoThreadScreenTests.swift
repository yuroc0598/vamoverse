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

    private static func source(_ name: String) throws -> String {
        let root = try #require(appSources)
        return try String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)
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
        #expect(TodoThreadCopy.confirmMoneyNote == "Only confirm money you already have.")
        #expect(TodoThreadCopy.moneyKinds == ["pay", "claim", "claim_check"])
    }

    @Test(.enabled(if: TodoThreadScreenTests.appSources != nil)) func theConfirmAsksOverTheWholeScreenWithGreenMoneyTone() throws {
        let thread = try Self.source("TodoThreadScreen.swift")
        #expect(thread.contains(".confirmCardCover(isPresented: Binding { confirming != nil }"))
        #expect(thread.contains("actionTone: TodoThreadCopy.moneyKinds.contains(item.kind) ? .confirm : .destructive"))
        #expect(thread.contains("message: TodoThreadCopy.moneyKinds.contains(item.kind) ? TodoThreadCopy.confirmMoneyNote : nil"))
    }

    @Test(.enabled(if: TodoThreadScreenTests.appSources != nil)) func theThreadAndDetailSitInTheFoundationShellWithoutOwnColorsNavigationOrComposer() throws {
        let thread = try Self.source("TodoThreadScreen.swift"), detail = try Self.source("TodoDetailScreen.swift")
        #expect(thread.contains("EPPageHeader(title: TodoThreadCopy.title, back: { dismiss() })") && detail.contains("EPPageHeader(title: TodoThreadCopy.detailsTitle, back: { dismiss() })"))
        let shell = thread.components(separatedBy: "struct TodoAttendanceFaces: View {").first ?? ""
        let faces = thread.components(separatedBy: "struct TodoAttendanceFaces: View {").last ?? ""
        #expect(!shell.isEmpty && !faces.isEmpty && shell != thread)
        for (name, text) in [("TodoThreadScreen", shell), ("TodoDetailScreen", detail)] {
            let painted = text.replacingOccurrences(of: "Color.clear", with: "").replacingOccurrences(of: "Color.white", with: "")
            for banned in ["preferredColorScheme", "NavigationLink", "NavigationStack", "Color(", "Color.", "#", "TextField", "EPSearchField", "EPChip", "EPSegmented", "UIColor"] { #expect(!painted.contains(banned), "\(name) \(banned)") }
        }
        for hex in ["0x1D2124", "0x5A3A00", "0xFFF1CF", "0x2E7D4F", "0xA7202D"] { #expect(faces.contains(hex), "faces \(hex)") }
        #expect(faces.components(separatedBy: "Color(hex:").count - 1 == 8, "the attendance faces use only the five approved inks")
        #expect(!thread.contains("EPCheck(isDone: false)") && !thread.contains("EPCheckButton"), "rows share the day-leaf look, no locked circle")
        #expect(thread.contains("AppLink.todoItem(id: item.id)") && thread.contains(".epRow()") && thread.contains("TodoThreadCopy.doneToggle"))
        #expect(thread.contains("TodoThreadCopy.cancel") && !thread.contains("TodoThreadCopy.back"))
        #expect(thread.contains("action.confirm != nil ? .destructive : .secondary"))
    }

    @Test(.enabled(if: TodoThreadScreenTests.appSources != nil)) func theOpenSectionSitsInWhiteCardsWithCenteredTallActions() throws {
        let thread = try Self.source("TodoThreadScreen.swift")
        #expect(thread.contains(".background(EP.white, in: RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.cardRadius, style: .continuous))"), "individual white cards")
        #expect(thread.contains("VStack(alignment: .leading, spacing: 13)"), "cards sit ~13 apart")
        #expect(thread.contains(".background(EP.green, in: RoundedRectangle(cornerRadius: 10, style: .continuous))") && thread.contains(".frame(minHeight: 44)"), "tall primary pills")
        #expect(thread.contains(".frame(maxWidth: .infinity, alignment: .leading)"), "actions share one left edge")
        #expect(thread.contains("role == .destructive ? EP.red : EP.green"), "secondaries are plain text with Remind in green (frames 12/13 pixels)")
        #expect(thread.contains(".padding(.horizontal, item.kind == \"attendance\" ? 6 : 10)"), "Everyone came renders about 115 wide and Got it 58 per frame 13 (fix-1 overshot 67 at 14); Remind is green, Decline red (frames 12/13 pixels)")
        #expect(thread.contains("guard !item.isDone, item.kind != \"attendance\" else { return [] }"), "attendance rows show only Everyone came")
    }

    @Test(.enabled(if: TodoThreadScreenTests.appSources != nil)) func theQuestionMessageWrapsInsteadOfTruncating() throws {
        let inbox = try Self.source("InboxScreens.swift")
        #expect(inbox.contains(".fixedSize(horizontal: false, vertical: true)"), "message takes its full height")
    }
}
