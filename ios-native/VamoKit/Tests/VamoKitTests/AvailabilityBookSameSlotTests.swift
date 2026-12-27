import Foundation
import Testing
@testable import VamoKit

struct AvailabilityBookSameSlotTests {
    private static let json = """
    {"provider":{"slug":"alex-rivera","name":"Alex Rivera","photoUrl":null},"role":"private","timezone":"America/Los_Angeles","today":"2026-11-30",
     "lengthMinutes":60,"priceCents":7000,"priceText":"$70","canBook":{"ok":true,"reason":null},
     "days":[{"date":"2026-11-30","slots":[
       {"slotToken":"tok-kid-1","startsAt":"2026-12-01T02:00:00Z","endsAt":"2026-12-01T03:00:00Z","courtId":"c1","courtName":"Center","priceCents":7000,"priceText":"$70"},
       {"slotToken":"tok-kid-2","startsAt":"2026-12-01T03:00:00Z","endsAt":"2026-12-01T04:00:00Z","courtId":"c1","courtName":"Center","priceCents":7000,"priceText":"$70"}]},
             {"date":"2026-12-01","slots":[
       {"slotToken":"tok-kid-3","startsAt":"2026-12-01T02:00:00Z","endsAt":"2026-12-01T03:00:00Z","courtId":"c2","courtName":"West","priceCents":7000,"priceText":"$70"},
       {"slotToken":"tok-open","startsAt":"2026-12-02T02:00:00Z","endsAt":"2026-12-02T03:00:00Z","courtId":null,"courtName":null,"priceCents":7000,"priceText":"$70"}]}],
     "nextAvailableDate":"2026-11-30"}
    """

    private static func open() throws -> OpenAvailability {
        try VamoJSON.decoder().decode(OpenAvailability.self, from: Data(json.utf8))
    }

    private static func slot(token: String, start: String, end: String, court: String?) throws -> OpenAvailability.Slot {
        let decode = VamoJSON.decoder()
        func date(_ iso: String) throws -> Date { try decode.decode(Date.self, from: Data("\"\(iso)\"".utf8)) }
        return OpenAvailability.Slot(slotToken: token, startsAt: try date(start), endsAt: try date(end), courtId: court, priceCents: 9000, priceText: "$90")
    }

    @Test func theSameStartEndAndCourtMatchesAcrossDaysWithTheNewToken() throws {
        let open = try Self.open()
        let like = try Self.slot(token: "tok-adult", start: "2026-12-01T02:00:00Z", end: "2026-12-01T03:00:00Z", court: "c1")
        let hit = AvailabilityBook.sameSlot(as: like, in: open)
        #expect(hit?.slotToken == "tok-kid-1" && hit?.priceCents == 7000)
        let other = try Self.slot(token: "tok-adult", start: "2026-12-01T02:00:00Z", end: "2026-12-01T03:00:00Z", court: "c2")
        #expect(AvailabilityBook.sameSlot(as: other, in: open)?.slotToken == "tok-kid-3")
    }

    @Test func aMovedStartEndOrCourtIsNotTheSameTime() throws {
        let open = try Self.open()
        let movedStart = try Self.slot(token: "t", start: "2026-12-01T02:30:00Z", end: "2026-12-01T03:00:00Z", court: "c1")
        let movedEnd = try Self.slot(token: "t", start: "2026-12-01T02:00:00Z", end: "2026-12-01T03:30:00Z", court: "c1")
        let movedCourt = try Self.slot(token: "t", start: "2026-12-01T02:00:00Z", end: "2026-12-01T03:00:00Z", court: "c9")
        #expect(AvailabilityBook.sameSlot(as: movedStart, in: open) == nil)
        #expect(AvailabilityBook.sameSlot(as: movedEnd, in: open) == nil)
        #expect(AvailabilityBook.sameSlot(as: movedCourt, in: open) == nil)
    }

    @Test func anAnswerThatOffersThisChildNoTimesKeepsTheTappedOne() throws {
        let json = Self.json.replacingOccurrences(of: "\"canBook\":{\"ok\":true,\"reason\":null}", with: "\"canBook\":{\"ok\":false,\"reason\":\"unavailable\"}")
        let open = try VamoJSON.decoder().decode(OpenAvailability.self, from: Data(json.utf8))
        let tapped = try Self.slot(token: "tok-adult", start: "2026-12-05T02:00:00Z", end: "2026-12-05T03:00:00Z", court: "c9")
        #expect(!open.canBook.ok && AvailabilityBook.sameSlot(as: tapped, in: open) == tapped)
    }

    @Test func openCourtsMatchEachOtherAndAnEmptyAnswerMatchesNothing() throws {
        let open = try Self.open()
        let walkUp = try Self.slot(token: "t", start: "2026-12-02T02:00:00Z", end: "2026-12-02T03:00:00Z", court: nil)
        #expect(AvailabilityBook.sameSlot(as: walkUp, in: open)?.slotToken == "tok-open")
        let named = try Self.slot(token: "t", start: "2026-12-02T02:00:00Z", end: "2026-12-02T03:00:00Z", court: "c1")
        #expect(AvailabilityBook.sameSlot(as: named, in: open) == nil)
    }
}
