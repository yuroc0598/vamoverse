import Testing
import Foundation
@testable import VamoKit

struct EventPlayerStatusTests {
    private func entry(status: String, paymentStatus: String) -> RosterEntry {
        let json = """
        {"bookingId": "b1", "playerId": "p1", "playerName": "Omar Haddad", "junior": false, "contactName": "Omar Haddad", "status": "\(status)", "paymentStatus": "\(paymentStatus)", "priceCents": 4500}
        """
        return try! JSONDecoder().decode(RosterEntry.self, from: Data(json.utf8))
    }

    @Test func sheetSwitchByStatus() {
        #expect(EventPlayerStatus.of(entry: entry(status: "confirmed", paymentStatus: "paid_external"), eventFree: false) == .paid)
        #expect(EventPlayerStatus.of(entry: entry(status: "confirmed", paymentStatus: "due"), eventFree: false) == .unpaid)
        #expect(EventPlayerStatus.of(entry: entry(status: "confirmed", paymentStatus: "due"), eventFree: true) == .booked)
        #expect(EventPlayerStatus.of(entry: entry(status: "waitlisted", paymentStatus: "due"), eventFree: false) == .waitlisted)
        #expect(EventPlayerStatus.of(entry: entry(status: "invited", paymentStatus: "due"), eventFree: false) == .invited)
        #expect(EventPlayerStatus.payerName(entry: entry(status: "confirmed", paymentStatus: "due")) == "Omar Haddad")
        #expect(EventPlayerStatus.firstName("Dave Kim") == "Dave")
    }
}
