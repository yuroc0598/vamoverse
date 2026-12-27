import Foundation
import Testing
@testable import VamoKit

struct BookingCancelOutcomeTests {
    private func derived(_ file: String, setting changes: [String: Any?] = [:], booking: [String: Any?] = [:]) throws -> BookingDetail {
        let match = FixtureTests.fixtures.first(where: { $0.file == file })
        let data = try #require(match).data
        let parsed = try JSONSerialization.jsonObject(with: data)
        var payload = try #require(parsed as? [String: Any])
        for (key, value) in changes { payload[key] = value ?? NSNull() }
        if !booking.isEmpty {
            var current = (payload["booking"] as? [String: Any]) ?? [:]
            for (key, value) in booking { current[key] = value ?? NSNull() }
            payload["booking"] = current
        }
        return try FixtureTests.decode(try JSONSerialization.data(withJSONObject: payload), as: BookingDetail.self)
    }

    private func line(_ detail: BookingDetail, late: Bool = false) -> String? {
        BookingCancelOutcome.line(late: late, coachFirst: "Alex", booking: detail.booking, detail: detail)
    }

    @Test func plannedCardSaysItWontBeCharged() throws {
        for cancelledBy in ["sick", "weather"] {
            let detail = try derived("bookings.get.parent.json", setting: ["paidCents": 0, "refundedCents": 0],
                                     booking: ["paymentStatus": "unpaid", "cancelReasonKey": cancelledBy])
            #expect(line(detail) == "Nothing was paid, and the card won’t be charged.")
        }
    }

    @Test func plannedCardLateStaysSilent() throws {
        let detail = try derived("bookings.get.parent.json", setting: ["paidCents": 0, "refundedCents": 0],
                                 booking: ["paymentStatus": "unpaid"])
        #expect(line(detail, late: true) == nil)
    }

    @Test func unpaidVenmoStillOwesNothing() throws {
        let detail = try derived("bookings.get.parent.json", setting: ["paidCents": 0, "refundedCents": 0],
                                 booking: ["payMethod": "venmo", "paymentStatus": "unpaid"])
        #expect(line(detail) == "Nothing is owed.")
    }

    @Test func aReportTheCoachHasNotAnsweredMayComeBack() throws {
        func reported(_ messageLabel: Any?, late: Bool = false) throws -> String? {
            let claim: [String: Any?] = ["text": "Alex is checking that your $35 arrived.", "messageLabel": messageLabel, "providerId": "prv_1"]
            let detail = try derived("bookings.get.parent.json", setting: ["paidCents": 0, "refundedCents": 0, "claimState": claim.mapValues { $0 ?? NSNull() }],
                                     booking: ["payMethod": "venmo", "paymentStatus": "due"])
            return line(detail, late: late)
        }
        #expect(try reported(nil) == "If Alex already has the payment, it comes back.")
        #expect(try reported("Message Alex") == "Nothing is owed.")
        #expect(try reported(nil, late: true) == nil)
    }

    @Test func chargedCardAndPrepaidReadAsToday() throws {
        let charged = try derived("bookings.get.parent.json")
        #expect(line(charged) == "Nothing comes back.")
        let prepaid = try derived("bookings.get.parent.json", booking: ["paymentStatus": "credit"])
        #expect(line(prepaid) == "1 prepaid lesson is back.")
        #expect(line(prepaid, late: true) == "The prepaid lesson was used. Nothing else is charged.")
    }
}
