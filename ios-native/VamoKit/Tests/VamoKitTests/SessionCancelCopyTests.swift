import Foundation
import Testing
@testable import VamoKit

struct SessionCancelCopyTests {
    @Test func groupSessionCancelMatchesTheMock() {
        let copy = SessionCancelCopy.make(CancelCopyInput(
            lessons: [CancelCopyLesson(title: "3.5 Doubles Clinic", timeText: "6 PM")],
            dateShort: "Wed, Dec 9",
            told: 6,
            toldNames: ["Maya", "Ken", "Sam"],
            cardCount: 4,
            directCount: 1,
            unpaidNames: ["Omar"],
            isDay: false
        ))
        #expect(copy.title == "Cancel 3.5 Doubles Clinic on Wed, Dec 9?")
        #expect(copy.body == "3.5 Doubles Clinic at 6 PM. 6 players will be told. 4 paid by card get a full refund. 1 paid by Venmo or Zelle: You’ll need to send the refund yourself. Omar hadn’t paid yet, so there’s nothing to refund.")
        #expect(copy.confirm == "Cancel")
    }

    @Test func privateLessonCancelMatchesTheMock() {
        let copy = SessionCancelCopy.make(CancelCopyInput(
            lessons: [CancelCopyLesson(title: "Private lesson", timeText: "5 PM")],
            dateShort: "Mon, Dec 7",
            told: 1,
            toldNames: ["Maya"],
            cardCount: 1,
            directCount: 0,
            unpaidNames: [],
            isDay: false
        ))
        #expect(copy.title == "Cancel Private lesson on Mon, Dec 7?")
        #expect(copy.body == "Private lesson at 5 PM. 1 player will be told: Maya. 1 paid by card gets a full refund.")
        #expect(copy.confirm == "Cancel")
    }

    @Test func cancelDayMatchesTheMock() {
        let copy = SessionCancelCopy.make(CancelCopyInput(
            lessons: [CancelCopyLesson(title: "Private lesson", timeText: "5 PM"), CancelCopyLesson(title: "3.5 Doubles Clinic", timeText: "6 PM")],
            dateShort: "Mon, Dec 7",
            told: 8,
            toldNames: ["Maya", "Ken", "Sam"],
            cardCount: 6,
            directCount: 2,
            unpaidNames: [],
            isDay: true
        ))
        #expect(copy.title == "Cancel everything on Mon, Dec 7?")
        #expect(copy.body == "Private lesson at 5 PM and 3.5 Doubles Clinic at 6 PM. 8 players will be told. 6 paid by card get a full refund. 2 paid by Venmo or Zelle: You’ll need to send the refund yourself.")
        #expect(copy.confirm == "Cancel day")
    }

    @Test func toldNamesInlineOnlyUpToThree() {
        let two = SessionCancelCopy.make(CancelCopyInput(
            lessons: [CancelCopyLesson(title: "3.5 Doubles Clinic", timeText: "6 PM")],
            dateShort: "Wed, Dec 9",
            told: 2,
            toldNames: ["Maya", "Ken"],
            cardCount: 2,
            directCount: 0,
            unpaidNames: [],
            isDay: false
        ))
        #expect(two.body == "3.5 Doubles Clinic at 6 PM. 2 players will be told: Maya and Ken. 2 paid by card get a full refund.")
        let three = SessionCancelCopy.make(CancelCopyInput(
            lessons: [CancelCopyLesson(title: "3.5 Doubles Clinic", timeText: "6 PM")],
            dateShort: "Wed, Dec 9",
            told: 3,
            toldNames: ["Maya", "Ken", "Sam"],
            cardCount: 0,
            directCount: 3,
            unpaidNames: [],
            isDay: false
        ))
        #expect(three.body == "3.5 Doubles Clinic at 6 PM. 3 players will be told: Maya, Ken and Sam. 3 paid by Venmo or Zelle: You’ll need to send the refund yourself.")
    }

    @Test func emptyRosterSaysNoOneIsBooked() {
        let copy = SessionCancelCopy.make(CancelCopyInput(
            lessons: [CancelCopyLesson(title: "Private lesson", timeText: "5 PM")],
            dateShort: "Mon, Dec 7",
            told: 0,
            toldNames: [],
            cardCount: 0,
            directCount: 0,
            unpaidNames: [],
            isDay: false
        ))
        #expect(copy.body == "Private lesson at 5 PM. No one is booked yet.")
    }

    @Test func rosterMapsToMockGroups() {
        let roster = [
            RosterCancelRow(name: "Maya Chen", paymentStatus: "paid"),
            RosterCancelRow(name: "Ken Ito", paymentStatus: "paid"),
            RosterCancelRow(name: "Sarah Patel", paymentStatus: "paid"),
            RosterCancelRow(name: "Dave Kim", paymentStatus: "paid"),
            RosterCancelRow(name: "Leo Kim", paymentStatus: "paid_external"),
            RosterCancelRow(name: "Omar Haddad", paymentStatus: "due"),
        ]
        let input = SessionCancelCopy.rosterInput(
            lessons: [CancelCopyLesson(title: "3.5 Doubles Clinic", timeText: "6 PM")],
            dateShort: "Wed, Dec 9",
            roster: roster,
            isDay: false
        )
        #expect(input.told == 6)
        #expect(input.cardCount == 4)
        #expect(input.directCount == 1)
        #expect(input.unpaidNames == ["Omar"])
        let copy = SessionCancelCopy.make(input)
        #expect(copy.title == "Cancel 3.5 Doubles Clinic on Wed, Dec 9?")
        #expect(copy.body == "3.5 Doubles Clinic at 6 PM. 6 players will be told. 4 paid by card get a full refund. 1 paid by Venmo or Zelle: You’ll need to send the refund yourself. Omar hadn’t paid yet, so there’s nothing to refund.")
        #expect(copy.confirm == "Cancel")
    }

    @Test func unpaidNamesJoinWithAnd() {
        #expect(SessionCancelCopy.andList(["Omar"]) == "Omar")
        #expect(SessionCancelCopy.andList(["Maya", "Ken"]) == "Maya and Ken")
        #expect(SessionCancelCopy.andList(["Maya", "Ken", "Sam"]) == "Maya, Ken and Sam")
        #expect(SessionCancelCopy.firstName("  Maya Chen ") == "Maya")
    }

    @Test func playerCancelTitlesMatchTheMock() {
        #expect(SessionCancelCopy.playerTitle(kind: "hitting") == "Cancel this paid hitting session?")
        #expect(SessionCancelCopy.playerTitle(kind: "private") == "Cancel this lesson?")
        #expect(SessionCancelCopy.playerTitle(kind: "group") == "Cancel this lesson?")
        #expect(SessionCancelCopy.playerTitle(kind: "camp") == "Cancel this camp day?")
    }

    @Test func playerCancelConfirmsMatchTheMock() {
        #expect(SessionCancelCopy.playerConfirm(kind: "hitting") == "Cancel session")
        #expect(SessionCancelCopy.playerConfirm(kind: "private") == "Cancel lesson")
        #expect(SessionCancelCopy.playerConfirm(kind: "camp") == "Cancel day")
    }

    @Test(.enabled(if: !SessionCancelCopyTests.source("BookingScreen.swift").isEmpty)) func bookingScreenRoutesPlayerCancelThroughTheBuilder() {
        let booking = Self.source("BookingScreen.swift")
        #expect(booking.contains("SessionCancelCopy.playerTitle(kind: detail.session.kind)"))
        #expect(booking.contains(".accessibilityIdentifier(\"booking.cancelTitle\")"))
    }

    private static func source(_ name: String) -> String {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        return (try? String(contentsOf: directory.appendingPathComponent("Vamoverse", isDirectory: true).appendingPathComponent(name), encoding: .utf8)) ?? ""
    }
}

struct CampDayCancelTests {
    @Test func theDayDialogUsesTheSharedCampCopy() {
        #expect(SessionCancelCopy.playerTitle(kind: "camp") == "Cancel this camp day?")
        #expect(SessionCancelCopy.playerConfirm(kind: "camp") == "Cancel day")
        #expect(SessionCancelCopy.campDayMessage(rule: "Free cancellation.", refundLine: "$90 back to your card.") == "Free cancellation. $90 back to your card.")
        #expect(SessionCancelCopy.campDayMessage(rule: "", refundLine: "You now pay $90 less.") == "You now pay $90 less.")
        #expect(SessionCancelCopy.campDayCancelToast(hostName: "Alex Rivera") == "Cancelled. Alex is told.")
    }

    @Test func theDayPreviewDecodesTheServerOutcome() throws {
        func decode(_ object: [String: Any]) throws -> SignupDayCancel {
            try VamoJSON.decoder().decode(SignupDayCancel.self, from: JSONSerialization.data(withJSONObject: object))
        }
        let preview = try decode(["dayId": "day_1", "dayLabel": "Mon, Dec 21", "shareCents": 9000, "feeKeptCents": 0, "refundedCents": 9000,
                                   "priceAfterCents": 36000, "remainingDays": 4, "wholeCancelled": false,
                                   "rule": "Free cancellation.", "refundLine": "$90 back to your card.", "summary": "Mon, Dec 21 cancelled."])
        #expect(preview.dayLabel == "Mon, Dec 21" && preview.shareCents == 9000 && !preview.wholeCancelled)
        #expect(preview.registration == nil)
        #expect(SessionCancelCopy.campDayMessage(rule: preview.rule, refundLine: preview.refundLine) == "Free cancellation. $90 back to your card.")
    }
}
