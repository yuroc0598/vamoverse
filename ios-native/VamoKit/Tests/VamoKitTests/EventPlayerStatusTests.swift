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
        #expect(EventPlayerStatus.of(entry: entry(status: "offered", paymentStatus: "due"), eventFree: false) == .offered)
        #expect(EventPlayerStatus.of(entry: entry(status: "requested", paymentStatus: "due"), eventFree: false) == .requested)
        #expect(EventPlayerStatus.of(entry: entry(status: "invited", paymentStatus: "due"), eventFree: false) == .invited)
        #expect(EventPlayerStatus.of(entry: reportedEntry(), eventFree: false) == .reported)
        #expect(EventPlayerStatus.payerName(entry: entry(status: "confirmed", paymentStatus: "due")) == "Omar Haddad")
        #expect(EventPlayerStatus.firstName("Dave Kim") == "Dave")
    }

    private func signedUp(junior: Bool, player: String, contact: String?) -> RosterEntry {
        let named = contact.map { "\"\($0)\"" } ?? "null"
        let json = """
        {"bookingId":"evt:r1","registrationId":"r1","playerName":"\(player)","junior":\(junior),"contactName":\(named),"status":"confirmed","paymentStatus":"due","priceCents":7500}
        """
        return try! VamoJSON.decoder().decode(RosterEntry.self, from: Data(json.utf8))
    }

    @Test func theReasonNamesWhoReadsIt() {
        #expect(EventPlayerStatus.reasonReader(entry: signedUp(junior: true, player: "Noah Kim", contact: "Dave Kim")) == "Dave")
        #expect(EventPlayerStatus.reasonReader(entry: signedUp(junior: false, player: "Ryan Cole", contact: nil)) == "Ryan")
        #expect(EventPlayerStatus.reasonReader(entry: signedUp(junior: false, player: "Ryan Cole", contact: "Dave Kim")) == "Ryan")
        #expect(EventPlayerStatus.reasonReader(entry: signedUp(junior: true, player: "Noah Kim", contact: nil)) == "The family")
        #expect(EventPlayerStatus.reasonReader(entry: signedUp(junior: true, player: "Noah Kim", contact: " ")) == "The family")
        #expect(EventPlayerStatus.reasonReader(entry: signedUp(junior: false, player: "", contact: nil)) == "The player")
    }

    private func reportedEntry() -> RosterEntry {
        let json = """
        {"bookingId": "b1", "playerId": "p1", "playerName": "Omar Haddad", "junior": false, "contactName": "Omar Haddad", "status": "confirmed", "paymentStatus": "due", "paid": "reported", "priceCents": 4500, "sentClaim": {"method": "venmo", "at": "2026-12-01T00:25:00.000Z", "amountCents": 3500, "backCents": 0, "checkId": "c1"}}
        """
        return try! VamoJSON.decoder().decode(RosterEntry.self, from: Data(json.utf8))
    }

    private func openEntry(owedCents: Int?, amountCents: Int?, backCents: Int = 0, gotItCents: Int? = nil) -> RosterEntry {
        let recorded = gotItCents.map(String.init(describing:)) ?? "null"
        let owed = owedCents.map(String.init(describing:)) ?? "null"
        let claim = amountCents.map { "\"sentClaim\":{\"method\":\"venmo\",\"at\":\"2026-12-01T00:25:00.000Z\",\"amountCents\":\($0),\"backCents\":\(backCents)}" } ?? "\"sentClaim\":null"
        let json = """
        {"bookingId":"b1","playerName":"Omar Haddad","junior":false,"status":"confirmed","paymentStatus":"due","priceCents":4500,"owedCents":\(owed),"gotItCents":\(recorded),\(claim)}
        """
        return try! VamoJSON.decoder().decode(RosterEntry.self, from: Data(json.utf8))
    }

    @Test func aFinishedClassNamesTheAmountThatGotItRecords() {
        #expect(openEntry(owedCents: 3000, amountCents: nil, gotItCents: 3000).pastOpenText == "Not paid · $30")
        #expect(openEntry(owedCents: 1500, amountCents: nil, gotItCents: 1500).pastOpenText == "Not paid · $15")
        #expect(openEntry(owedCents: 1500, amountCents: 1500, gotItCents: 1500).pastOpenText == "Reported paid · $15")
        #expect(openEntry(owedCents: 0, amountCents: 3000, gotItCents: 1500).pastOpenText == "Reported paid · $15")
        #expect(openEntry(owedCents: nil, amountCents: nil).pastOpenText == "Not paid")
    }
}
