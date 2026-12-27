import Foundation
import Testing
@testable import VamoKit

struct ViewerNameTests {
    private func span(_ name: String, at start: Int, id: String) -> PersonSpan {
        PersonSpan(userId: id, start: start, length: Array(name.utf16).count, name: name)
    }

    @Test func aViewerMentionBecomesYou() {
        let body = "Mia booked a private lesson with Alex."
        let spans = [span("Alex", at: 33, id: "usr_alex")]
        #expect(ViewerName.text(body, spans: spans, viewerId: "usr_alex") == "Mia booked a private lesson with you.")
        #expect(ViewerName.text(body, spans: spans, viewerId: "usr_mia") == body)
        #expect(ViewerName.text(body, spans: spans, viewerId: nil) == body)
    }

    @Test func aPossessiveViewerMentionBecomesYour() {
        let body = "Through Alex's link Maya joined."
        let spans = [span("Alex", at: 8, id: "usr_alex")]
        #expect(ViewerName.text(body, spans: spans, viewerId: "usr_alex") == "Through your link Maya joined.")
    }

    @Test func aSubjectViewerMentionSaysYouSay() {
        let body = "Dave says they sent $35 by Venmo."
        let spans = [span("Dave", at: 0, id: "usr_dave")]
        #expect(ViewerName.text(body, spans: spans, viewerId: "usr_dave") == "You say they sent $35 by Venmo.")
        #expect(ViewerName.text(body, spans: spans, viewerId: "usr_coach") == body)
    }

    @Test func offsetsAreUtf16CodeUnits() {
        let body = "Hi 😀, welcome."
        let spans = [PersonSpan(userId: "usr_emo", start: 3, length: 2, name: "😀")]
        #expect(ViewerName.text(body, spans: spans, viewerId: "usr_emo") == "Hi you, welcome.")
        let scalar = [PersonSpan(userId: "usr_emo", start: 3, length: 1, name: "😀")]
        #expect(ViewerName.text(body, spans: scalar, viewerId: "usr_emo") == body)
    }

    @Test func aBadSpanKeepsTheCanonicalBody() {
        let body = "Mia booked with Alex."
        #expect(ViewerName.text(body, spans: [PersonSpan(userId: "usr_alex", start: 99, length: 4, name: "Alex")], viewerId: "usr_alex") == body)
        #expect(ViewerName.text(body, spans: [PersonSpan(userId: "usr_alex", start: 16, length: 4, name: "Dave")], viewerId: "usr_alex") == body)
        #expect(ViewerName.text(body, spans: [PersonSpan(userId: "", start: 16, length: 4, name: "Alex")], viewerId: "usr_alex") == body)
    }

    @Test func moneyLinkFocusesWhenAFocusRefIsPresent() {
        #expect(ChatRowCopy.moneyLink(focus: "bkg_1", refund: false) == .moneyPayment(id: "bkg_1", refund: false))
        #expect(ChatRowCopy.moneyLink(focus: "bkg_1", refund: true) == .moneyPayment(id: "bkg_1", refund: true))
        #expect(ChatRowCopy.moneyLink(focus: nil, refund: false) == .money(month: nil))
        #expect(ChatRowCopy.moneyLink(focus: "", refund: false) == .money(month: nil))
        #expect(AppLink.parse("/money?payment=pay_1") == .moneyPayment(id: "pay_1", refund: false))
        #expect(AppLink.parse("/money?payment=pay_1&refund=1") == .moneyPayment(id: "pay_1", refund: true))
        #expect(AppLink.parse("/money") == .money(month: nil))
        #expect(AppLink.moneyPayment(id: "pay_1", refund: false).path == "/money?payment=pay_1")
        #expect(AppLink.moneyPayment(id: "pay_1", refund: true).path == "/money?payment=pay_1&refund=1")
    }

    @Test func chipLabelShowsTheWeekday() {
        let calendar = Calendar(identifier: .gregorian)
        #expect(UpdateRuns.chipLabel(day: "2026-11-29", calendar: calendar) == "Sun, Nov 29")
        #expect(UpdateRuns.chipLabel(day: "2026-12-02", calendar: calendar) == "Wed, Dec 2")
        #expect(UpdateRuns.chipLabel(day: "2025-12-31", calendar: calendar, today: "2026-12-04") == "Wed, Dec 31, 2025")
        #expect(UpdateRuns.chipLabel(day: "nope", calendar: calendar) == "nope")
    }

    @Test func messageDecodesSpansAndPaymentIdTolerantly() throws {
        let json = #"{"id":"m","senderName":"","body":"Mia booked with Alex.","createdAt":"2026-12-03T12:20:30.902Z","mine":false,"kind":"system","update":{"kind":"booking_confirmed","title":"Lesson","personSpans":[{"userId":"usr_alex","start":16,"length":4,"name":"Alex"}],"paymentId":"pay_9"}}"#
        let message = try VamoJSON.decoder().decode(ChatMessage.self, from: Data(json.utf8))
        #expect(message.personSpans == [PersonSpan(userId: "usr_alex", start: 16, length: 4, name: "Alex")])
        #expect(message.paymentId == "pay_9")
        #expect(message.updateRegistrationId == nil && ChatRowCopy.focusRef(message) == nil)
        #expect(ViewerName.text(message.body, spans: message.personSpans, viewerId: "usr_alex") == "Mia booked with you.")
        let bare = try VamoJSON.decoder().decode(ChatMessage.self, from: Data(#"{"id":"m","senderName":"","body":"b","createdAt":"2026-12-03T12:20:30.902Z","mine":false,"kind":"system"}"#.utf8))
        #expect(bare.personSpans == [] && bare.paymentId == nil && bare.updateRegistrationId == nil)
        let reg = try VamoJSON.decoder().decode(ChatMessage.self, from: Data(#"{"id":"m","senderName":"","body":"b","createdAt":"2026-12-03T12:20:30.902Z","mine":false,"kind":"system","update":{"kind":"camp_reminder","title":"Camp","bookingId":null,"registrationId":"reg_7","paymentId":null}}"#.utf8))
        #expect(reg.updateBookingId == nil && reg.updateRegistrationId == "reg_7")
        #expect(ChatRowCopy.focusRef(reg) == "reg_7")
        #expect(ChatRowCopy.focusRef(bookingId: "bkg_1", registrationId: "reg_7") == "bkg_1")
        #expect(ChatRowCopy.focusRef(bookingId: nil, registrationId: nil) == nil)
    }
}
