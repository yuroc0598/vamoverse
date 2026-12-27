import Foundation
import Testing
@testable import VamoKit

struct AcceptPrepaidTests {
    private static func source(_ name: String) -> String {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let url = directory.appendingPathComponent("Vamoverse", isDirectory: true).appendingPathComponent(name)
        return (try? String(contentsOf: url, encoding: .utf8)) ?? ""
    }

    @Test(.enabled(if: !AcceptPrepaidTests.source("AcceptPaySheet.swift").isEmpty)) func aPrepaidLessonIsASingleRequestWithoutAWayToPay() {
        let sheet = Self.source("AcceptPaySheet.swift")
        #expect(!sheet.contains("usePrepaidLesson") && !sheet.contains("runSilent"))
        #expect(sheet.contains("method: creditPays ? nil : chosen?.method"))
        #expect(sheet.contains("useCredit: creditPays ? true : nil"))
        #expect(sheet.contains("guard !creditPays, let chosen else { return nil }"))
    }

    @Test(.enabled(if: !AcceptPrepaidTests.source("AcceptPaySheet.swift").isEmpty)) func noPriceBoxOrAddressStandsBesideAPrepaidLesson() {
        for (name, how) in [("AcceptPaySheet.swift", "detail.howToPay"), ("OfferTakeSheet.swift", "howToPay")] {
            let sheet = Self.source(name)
            #expect(sheet.contains("Text(VamoFormat.money(amountCents))") && sheet.contains("private var amountCents: Int { creditPays ? 0 : "), "\(name)")
            #expect(sheet.contains("if !creditPays, let chosen {"), "\(name)")
            #expect(sheet.contains("if !creditPays, let chosen, chosen.method == \"venmo\", let venmo = \(how)?.venmo {"), "\(name)")
            #expect(sheet.contains("if !creditPays, let chosen, chosen.method == \"zelle\", let contact = \(how)?.zelle?.contact {"), "\(name)")
        }
    }

    @Test(.enabled(if: !AcceptPrepaidTests.source("InviteCardViews.swift").isEmpty)) func toDoAndChatOpenTheSamePaySheetAsTheCalendar() {
        let cards = Self.source("InviteCardViews.swift")
        let inbox = Self.source("InboxScreens.swift")
        let calendar = Self.source("CalendarAgendaViews.swift")
        #expect(cards.components(separatedBy: "if runner.opensPayPage(card: ").count == 3)
        #expect(cards.components(separatedBy: ".acceptPaySheet(bookingId: ").count == 3)
        #expect(cards.components(separatedBy: ".acceptInvite,").count == 2)
        #expect(inbox.contains("InviteCardShown.acceptWay(priceCents: detail.booking.priceCents, dates: detail.confirmAll?.count ?? 1)"))
        #expect(inbox.contains(".acceptPaySheet(bookingId: bookingId, isPresented: $paying"))
        #expect(inbox.components(separatedBy: ".acceptInvite,").count == 2)
        #expect(calendar.components(separatedBy: "if error.reason == \"method_required\" {\n                paySheet = true").count == 3)
    }

    @Test(.enabled(if: !AcceptPrepaidTests.source("AcceptPaySheet.swift").isEmpty)) func addingALevelKeepsTheChosenWayToPay() {
        let sheet = Self.source("AcceptPaySheet.swift")
        #expect(sheet.contains("let picked = detail != nil && (creditPays || method != nil)"))
        #expect(sheet.contains(".inviteLevelAskSheet(player: $addingLevel) { await load() }"))
    }
}
