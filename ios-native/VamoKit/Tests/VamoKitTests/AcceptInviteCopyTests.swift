import Foundation
import Testing
@testable import VamoKit

struct AcceptInviteCopyTests {
    @Test func sheetWordsMatchTheWeb() {
        #expect(AcceptInviteCopy.title(kind: "private", sessionTitle: "X", coach: "Alex") == "Private lesson with Alex")
        #expect(AcceptInviteCopy.title(kind: "hitting", sessionTitle: "X", coach: "Sam") == "Paid hitting with Sam")
        #expect(AcceptInviteCopy.title(kind: "group", sessionTitle: "Friday Group", coach: "Alex") == "Friday Group")
        #expect(AcceptInviteCopy.bookTotal(totalCents: 9300) == "Book · $93")
        #expect(AcceptInviteCopy.prepaidLeft(count: 6) == "Use a prepaid lesson (6 left)")
        #expect(AcceptInviteCopy.noLogin(kid: "Leo") == "Leo has no login. Only you can change or cancel this booking.")
        #expect(AcceptInviteCopy.inviteEnded == "The invite ended. Nothing was booked or charged.")
        #expect(AcceptInviteCopy.payAtCourt == "Pay at the court")
        #expect(AcceptInviteCopy.venmoExplainer(amountCents: 9000, coach: "Alex") == "Opens Venmo with $90 to Alex filled in. Come back and tap I’ve sent it.")
        #expect(AcceptInviteCopy.zelleExplainer(amountCents: 9000, contact: "alex@demo.vamoverse.app") == "Send $90 by Zelle in your bank app to alex@demo.vamoverse.app. Then tap I’ve sent it.")
    }

    @Test func linesNameTheDayAndDeadline() {
        let zone = "America/Los_Angeles"
        let iso = ISO8601DateFormatter()
        let start = iso.date(from: "2026-12-03T19:00:00-08:00")!
        let end = iso.date(from: "2026-12-03T20:00:00-08:00")!
        #expect(AcceptInviteCopy.whenLine(start: start, end: end, timeZone: zone) == "Thu, Dec 3 · 7–8 PM")
        #expect(AcceptInviteCopy.answerByLine(date: iso.date(from: "2026-12-02T19:00:00-08:00")!, timeZone: zone, now: iso.date(from: "2026-11-30T10:00:00-08:00")!) == "Answer by Wed, Dec 2 at 7 PM")
        #expect(AcceptInviteCopy.answerByLine(date: iso.date(from: "2026-12-02T19:00:00-08:00")!, timeZone: zone, now: iso.date(from: "2026-12-02T10:00:00-08:00")!) == "Answer by today, 7 PM")
        #expect(AcceptInviteCopy.answerByLine(date: iso.date(from: "2026-12-02T19:00:00-08:00")!, timeZone: zone, now: iso.date(from: "2026-12-01T10:00:00-08:00")!) == "Answer by tomorrow, 7 PM")
    }
}
