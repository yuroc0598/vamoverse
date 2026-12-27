import Foundation
import Testing
@testable import VamoKit

struct BookingMoveTests {
    @Test func offersOnlyConfirmedFamilyBookingsBeforeTheDeadline() {
        #expect(BookingReschedule.canOffer(status: "confirmed", access: "owner", kind: "private", ended: false, late: false))
        #expect(BookingReschedule.canOffer(status: "confirmed", access: "owner", kind: "hitting", ended: false, late: false))
        #expect(BookingReschedule.canOffer(status: "confirmed", access: "owner", kind: "group", ended: false, late: false))
        #expect(!BookingReschedule.canOffer(status: "confirmed", access: "provider", kind: "private", ended: false, late: false))
        #expect(!BookingReschedule.canOffer(status: "held", access: "owner", kind: "private", ended: false, late: false))
        #expect(!BookingReschedule.canOffer(status: "invited", access: "owner", kind: "private", ended: false, late: false))
        #expect(!BookingReschedule.canOffer(status: "confirmed", access: "owner", kind: "camp", ended: false, late: false))
        #expect(!BookingReschedule.canOffer(status: "confirmed", access: "owner", kind: "private", ended: true, late: false))
        #expect(!BookingReschedule.canOffer(status: "confirmed", access: "owner", kind: "private", ended: false, late: true))
        #expect(!BookingReschedule.canOffer(status: "confirmed", access: "owner", kind: "private", ended: false, late: nil))
        #expect(BookingReschedule.canOffer(status: "confirmed", access: "owner", kind: "private", ended: false, late: true, movedByCoach: true))
        #expect(!BookingReschedule.canOffer(status: "confirmed", access: "owner", kind: "private", ended: false, late: true, movedByCoach: false))
    }

    @Test func offerFollowsTheServerLateFlagNeverAnyClientClock() {
        // Fixture regression (build #10): business-now Dec 1, wall now Dec 11, lesson Dec 3.
        // The server's cancelTerms.late is computed on the business clock; the client
        // must trust the flag and never recompute lateness from a device clock.
        #expect(BookingReschedule.canOffer(status: "confirmed", access: "owner", kind: "private", ended: false, late: false))
        #expect(!BookingReschedule.canOffer(status: "confirmed", access: "owner", kind: "private", ended: false, late: true))
        #expect(BookingReschedule.canOffer(status: "confirmed", access: "owner", kind: "private", ended: false, late: true, movedByCoach: true))
    }

    @Test func firstNamesComeFromTheFullName() {
        #expect(BookingReschedule.coachFirst("Alex Rivera") == "Alex")
        #expect(BookingReschedule.coachFirst("  Alex  ") == "Alex")
        #expect(BookingReschedule.childFirstName(playerName: "Leo Chen", bookingPlayerId: "pl1", accountPlayerId: "me") == "Leo")
        #expect(BookingReschedule.childFirstName(playerName: "Leo Chen", bookingPlayerId: "me", accountPlayerId: "me") == nil)
        #expect(BookingReschedule.childFirstName(playerName: "Leo Chen", bookingPlayerId: nil, accountPlayerId: "me") == nil)
    }

    @Test func movedBannerCopyMatchesTheMock() {
        #expect(BookingReschedule.movedBanner(fromDay: "Mon, Dec 1", coach: "Alex") == "Moved here from Mon, Dec 1. Alex was told.")
    }

    @Test func familyBannerShowsOnlyForTheMoversOwnView() {
        #expect(BookingReschedule.showsFamilyBanner(rescheduledBy: "family"))
        #expect(!BookingReschedule.showsFamilyBanner(rescheduledBy: "coach"))
        #expect(!BookingReschedule.showsFamilyBanner(rescheduledBy: nil))
    }

    @Test func moveTargetsDecodeMatchesTheServerShape() throws {
        let json = """
        {"allowed":true,"reason":null,"deadlineText":"You can switch until then.",
        "times":[{"sessionId":"s2","startsAt":"2026-12-03T17:00:00Z","dayText":"Wed, Dec 3","timeText":"9:00 AM – 10:00 AM","place":null,"priceText":"$80","spotsText":"2 spots left"}],
        "askCoach":{"label":"Message Alex","target":{"providerId":"p1"},"draft":"Hi Alex"}}
        """
        let got = try VamoJSON.decoder().decode(MoveTargetsResponse.self, from: Data(json.utf8))
        #expect(got.allowed)
        #expect(got.times.count == 1)
        #expect(got.times[0].dayText == "Wed, Dec 3")
        #expect(got.times[0].spotsText == "2 spots left")
        #expect(got.askCoach.providerId == "p1")
    }

    private func bookingJSON(extra: String) -> String {
        """
        {"id":"b1","sessionId":"s1","offeringId":"o1","providerId":"p1","playerId":"pl1","playerName":"Leo Chen",
        "status":"confirmed","payMethod":null,"cardTiming":null,"processingFeeCents":0,"priceCents":8000,
        "paymentStatus":"paid","holdExpiresAt":null,"offerExpiresAt":null,"createdAt":"2026-11-01T00:00:00Z"\(extra)}
        """
    }

    @Test func bookingWithoutRescheduleFieldsDecodesWithNoBanner() throws {
        let got = try VamoJSON.decoder().decode(Booking.self, from: Data(bookingJSON(extra: "").utf8))
        #expect(got.rescheduledFrom == nil)
        #expect(got.rescheduledBy == nil)
        #expect(!BookingReschedule.showsFamilyBanner(rescheduledBy: got.rescheduledBy))
    }

    @Test func bookingWithFamilyRescheduleDecodesTheBanner() throws {
        let got = try VamoJSON.decoder().decode(Booking.self, from: Data(bookingJSON(extra: ",\"rescheduledFrom\":\"Mon, Dec 1\",\"rescheduledBy\":\"family\"").utf8))
        #expect(got.rescheduledFrom == "Mon, Dec 1")
        #expect(BookingReschedule.showsFamilyBanner(rescheduledBy: got.rescheduledBy))
        #expect(BookingReschedule.movedBanner(fromDay: got.rescheduledFrom!, coach: "Alex") == "Moved here from Mon, Dec 1. Alex was told.")
    }

    @Test func moveResultCarriesTopLevelRescheduleFields() throws {
        let json = "{\"booking\":\(bookingJSON(extra: "")),\"message\":\"Moved to Wed, Dec 3. Alex has been told.\",\"rescheduledFrom\":\"Mon, Dec 1\",\"rescheduledBy\":\"family\"}"
        let got = try VamoJSON.decoder().decode(MoveBookingResult.self, from: Data(json.utf8))
        #expect(got.rescheduledFrom == "Mon, Dec 1")
        #expect(got.rescheduledBy == "family")
        #expect(BookingReschedule.showsFamilyBanner(rescheduledBy: got.rescheduledBy))
    }

    @Test func moveTargetsDecodeCarriesVersionPlacesAndTerms() throws {
        let json = """
        {"allowed":true,"reason":null,"deadlineText":null,"version":"v9",
        "current":{"freeCancelUntil":"2026-12-01T22:00:00Z","chargeAt":null},
        "places":[{"courtId":"c1","name":"Center Court"},{"courtId":"c2","name":"West Court"}],
        "times":[{"sessionId":"","ref":"t1","startsAt":"2026-12-01T18:00:00Z","dayText":"Tue, Dec 1","timeText":"6–7 PM","place":null,"priceText":"","spotsText":null,"freeCancelUntil":"2026-11-30T22:00:00Z","chargeAt":null,"chargedAtOnce":false}],
        "askCoach":{"label":"Message Alex","target":{"providerId":"p1"},"draft":"Hi Alex"}}
        """
        let got = try VamoJSON.decoder().decode(MoveTargetsResponse.self, from: Data(json.utf8))
        #expect(got.version == "v9")
        #expect(got.places.count == 2)
        #expect(got.places[0].courtId == "c1")
        #expect(got.current?.freeCancelUntil != nil)
        #expect(got.times[0].ref == "t1")
        #expect(got.times[0].sessionId == "")
        #expect(got.times[0].chargedAtOnce == false)
    }

    @Test func moveTargetsDecodeToleratesTheOldShape() throws {
        let json = """
        {"allowed":true,"reason":null,"deadlineText":null,
        "times":[{"sessionId":"s2","startsAt":"2026-12-03T17:00:00Z","dayText":"Wed, Dec 3","timeText":"9:00 AM – 10:00 AM","place":null,"priceText":"$80","spotsText":"2 spots left"}],
        "askCoach":{"label":"Message Alex","target":{"providerId":"p1"},"draft":"Hi Alex"}}
        """
        let got = try VamoJSON.decoder().decode(MoveTargetsResponse.self, from: Data(json.utf8))
        #expect(got.version == nil)
        #expect(got.places.isEmpty)
        #expect(got.times[0].ref == nil)
        #expect(got.times[0].id == "s2")
    }
}
