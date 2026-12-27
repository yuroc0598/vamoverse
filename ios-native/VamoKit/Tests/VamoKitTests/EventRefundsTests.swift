import Foundation
import Testing
@testable import VamoKit

struct EventRefundsTests {
    static let sample = """
    {"eventId":"evt_1","title":"Winter Junior Camp","wholeCancelled":false,
    "headline":"Tue, Dec 22 was cancelled for rain. Each camper gets one day back: $75.",
    "refundsLine":"Dec 22 cancelled · $75 a day per camper",
    "days":[{"dayId":"day_1","dayLabel":"Tue, Dec 22","reason":"rain","perCamperCents":7500,"headline":"Tue, Dec 22 was cancelled for rain. Each camper gets one day back: $75."}],
    "rows":[
    {"registrationId":"reg_1","refundId":"rfd_1","playerName":"Leo Kim","parentName":"Dave Kim","photoUrl":null,"amountCents":7500,"feeCents":0,"way":"venmo","state":"to_send","sentAt":null,"line":"Send $75 by Venmo.","owesCents":0,
    "markSent":{"title":"Mark $75 as sent?","body":"Only do this after you send it by Venmo. Dave is told.","button":"Mark sent","command":"events.refundSent","input":{"registrationId":"reg_1","refundId":"rfd_1"},"request":{"method":"POST","path":"/v1/host/registrations/reg_1/refund-sent","body":{"refundId":"rfd_1"}}}},
    {"registrationId":"reg_2","refundId":null,"playerName":"Noah Kim","parentName":"Dave Kim","photoUrl":null,"amountCents":0,"feeCents":0,"way":"none","state":"nothing","sentAt":null,"line":"Nothing to refund. Now owes $150.","owesCents":15000,"markSent":null},
    {"registrationId":"reg_3","refundId":null,"playerName":"Mia Lopez","parentName":"Ana Lopez","photoUrl":null,"amountCents":7734,"feeCents":234,"way":"card","state":"refunded","sentAt":null,"line":"$77.34 went back to their card ($75 + $2.34 card fee).","owesCents":0,"markSent":null}],
    "sums":{"autoBackCents":7734,"toSendCents":7500}}
    """

    @Test func refundsDecodeWithRowsAndMarkSent() throws {
        let refunds = try VamoJSON.decoder().decode(EventRefunds.self, from: Data(Self.sample.utf8))
        #expect(refunds.eventId == "evt_1")
        #expect(refunds.headline == "Tue, Dec 22 was cancelled for rain. Each camper gets one day back: $75.")
        #expect(refunds.days.count == 1)
        #expect(refunds.rows.count == 3)
        #expect(refunds.sums.toSendCents == 7500)
        let due = try #require(refunds.rows.first)
        #expect(due.id == "reg_1")
        let mark = try #require(due.markSent)
        #expect(mark.title == "Mark $75 as sent?")
        #expect(mark.button == "Mark sent")
        #expect(mark.request.method == "POST")
        #expect(refunds.rows[1].markSent == nil)
    }

    @Test func sentNoticeNamesTheParent() {
        #expect(EventRefundCopy.sentNotice(parentName: "Dave Kim") == "Dave is told.")
        #expect(EventRefundCopy.title == "Refunds")
        #expect(EventRefundCopy.back == "Back")
    }

    @Test func operationReadsOneEvent() {
        #expect(Operation.getEventRefunds.path == "/v1/host/events/{eventId}/refunds")
    }
}
