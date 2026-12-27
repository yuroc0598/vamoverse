import Foundation
import Testing
@testable import VamoKit

struct MoveCardTests {
    static let example = """
    { "changeId": "chg_1", "version": "v_a1", "kind": "class",
      "askedBy": "coach", "askedByName": "Alex Rivera", "state": "open",
      "appliedBy": null, "endReason": null, "endedBy": null, "replacedBy": null,
      "reason": { "key": "court_availability", "label": "Court availability" }, "note": null,
      "ifDeclined": null, "answerBy": "2026-12-05T22:00:00.000Z", "coachAnswer": null,
      "dates": [{
        "sessionId": "ses_1", "title": "Group lesson", "timezone": "America/Los_Angeles",
        "kind": "group", "changes": ["time"], "state": "open",
        "old": { "startsAt": "2026-12-05T22:00:00.000Z", "endsAt": "2026-12-05T23:00:00.000Z", "place": "Fremont Tennis Center" },
        "new": { "startsAt": "2026-12-05T23:00:00.000Z", "endsAt": "2026-12-06T00:00:00.000Z", "place": "Fremont Tennis Center" },
        "bookings": [
          { "bookingId": "bkg_noah", "playerId": "ply_noah", "state": "booked",
            "ifMoves": { "freeCancelUntil": "2026-12-04T23:00:00.000Z", "chargeAt": null, "chargedAtOnce": false },
            "back": { "totalCents": 5680, "lines": [{ "way": "card", "method": null, "priceCents": 5500, "cardFeeCents": 180, "lessons": 0 }] },
            "clashes": [] },
          { "bookingId": "bkg_leo", "playerId": "ply_leo", "state": "booked",
            "ifMoves": { "freeCancelUntil": "2026-12-04T23:00:00.000Z", "chargeAt": null, "chargedAtOnce": false },
            "back": { "totalCents": 5680, "lines": [{ "way": "card", "method": null, "priceCents": 5500, "cardFeeCents": 180, "lessons": 0 }] },
            "clashes": [] }] }],
      "players": [
        { "playerId": "ply_noah", "name": "Noah Kim", "family": null, "answer": "pending", "allowed": ["answer"] },
        { "playerId": "ply_leo", "name": "Leo Kim", "family": null, "answer": "pending", "allowed": ["answer"] }],
      "counts": { "accepted": 0, "declined": 0, "pending": 2, "total": 2 },
      "allowed": ["answer"] }
    """

    static func card() throws -> MoveCard {
        try VamoJSON.decoder().decode(MoveCard.self, from: Data(example.utf8))
    }

    @Test func exampleDecodes() throws {
        let card = try Self.card()
        #expect(card.changeId == "chg_1")
        #expect(card.version == "v_a1")
        #expect(card.isClass)
        #expect(card.isOpen)
        #expect(card.canAnswer)
        #expect(card.askedByName == "Alex Rivera")
        #expect(card.reason?.key == "court_availability")
        #expect(card.reason?.label == "Court availability")
        #expect(card.dates.count == 1)
        #expect(card.players.count == 2)
        #expect(card.pendingPlayers.count == 2)
        #expect(card.counts.total == 2)
    }

    @Test func exampleDateAndBookings() throws {
        let card = try Self.card()
        let date = try #require(card.dates.first)
        #expect(date.sessionId == "ses_1")
        #expect(date.timezone == "America/Los_Angeles")
        #expect(date.changesTime)
        #expect(!date.changesPlace)
        #expect(date.bookings.count == 2)
        let noah = try #require(card.booking(playerId: "ply_noah", in: date))
        #expect(noah.bookingId == "bkg_noah")
        #expect(noah.back.totalCents == 5680)
        #expect(VamoFormat.money(noah.back.totalCents) == "$56.80")
        let line = try #require(noah.back.lines.first)
        #expect(line.way == "card")
        #expect(line.priceCents == 5500)
        #expect(line.cardFeeCents == 180)
    }

    @Test func answerPayloadCarriesVersionAndChoices() throws {
        let input = AnswerMoveInput(changeId: "chg_1", version: "v_a1", answers: [
            MoveChoiceInput(playerId: "ply_noah", choice: "no"),
            MoveChoiceInput(playerId: "ply_leo", choice: "yes"),
        ])
        let data = try VamoJSON.encoder().encode(input)
        let json = try #require(String(data: data, encoding: .utf8))
        #expect(json.contains("\"version\":\"v_a1\""))
        #expect(json.contains("\"playerId\":\"ply_noah\""))
        #expect(json.contains("\"choice\":\"no\""))
        #expect(json.contains("\"playerId\":\"ply_leo\""))
        #expect(json.contains("\"choice\":\"yes\""))
    }

    @Test func conflictCarriesTheFreshCard() throws {
        let cardData = Data(Self.example.utf8)
        let raw = try JSONDecoder().decode(JSONValue.self, from: cardData)
        let error = APIError(code: "conflict", message: "Changed.", status: 409,
                             details: .object(["reason": .string("players_changed"), "card": raw]))
        #expect(MoveConflict.isConflict(error))
        #expect(error.reason == "players_changed")
        let fresh = try #require(MoveConflict.card(from: error))
        #expect(fresh.changeId == "chg_1")
        #expect(fresh.version == "v_a1")
    }

    @Test func answerSheetCopyMatchesTheMock() throws {
        let card = try Self.card()
        let date = try #require(card.dates.first)
        let zone = date.timezone
        #expect(MoveCopy.answerTitle(newStartsAt: date.new.startsAt, timeZone: zone) == "Who can make Sat, Dec 5 at 3 PM?")
        let noah = try #require(card.booking(playerId: "ply_noah", in: date))
        #expect(MoveCopy.ifMovesTerms(freeCancelUntil: noah.ifMoves.freeCancelUntil, timeZone: zone, noun: "class") == "If the class moves: free to cancel until Fri 3 PM.")
        #expect(MoveCopy.separateAnswersNote(oldStartsAt: date.old.startsAt, timeZone: zone) == "Each child gets a separate answer. If you decline and the class moves, that child comes off this date only, at no charge. If it stays at Sat, Dec 5 at 2 PM, that child keeps the spot.")
        #expect(MoveCopy.missingByDeadline(answerBy: card.answerBy, timeZone: zone, noun: "class") == "If any reply is missing by Sat, Dec 5 at 2 PM, the class stays at its current time.")
        #expect(MoveCopy.movedToast(newStart: date.new.startsAt, newEnd: date.new.endsAt, timeZone: zone, coachFirst: "Alex") == "Moved to Sat, Dec 5 · 3–4 PM. Alex is told.")
        #expect(MoveCopy.waitingToast(coachFirst: "Alex") == "Alex is told. Waiting for others.")
        #expect(MoveCopy.staysToast(oldStart: date.old.startsAt, timeZone: zone, coachFirst: "Alex") == "The class stays at Sat, Dec 5 at 2 PM. Alex is told.")
        #expect(MoveCopy.keptToast(oldStart: date.old.startsAt, oldEnd: date.old.endsAt, timeZone: zone, coachFirst: "Alex") == "Alex kept Sat, Dec 5 · 2–3 PM.")
        #expect(MoveCopy.wantsToMoveBox(coachFirst: "Alex", noun: "class") == "Alex wants to move this class")
        #expect(MoveCopy.firstName("Alex Rivera") == "Alex")
    }

    @Test func declineCopyMatchesTheMock() throws {
        let card = try Self.card()
        let date = try #require(card.dates.first)
        let zone = date.timezone
        let noah = try #require(card.booking(playerId: "ply_noah", in: date))
        let back = MoveMoneyText.text(back: noah.back, coachFirst: "Alex", done: false)
        #expect(MoveCopy.cantMakeTitle(newStartsAt: date.new.startsAt, timeZone: zone) == "Can’t make Sat, Dec 5 at 3 PM?")
        #expect(MoveCopy.classDeclineOff(name: "Noah", back: back) == "If the class moves, Noah comes off this date only, at no charge. $56.80 goes back to your card ($55 + $1.80 card fee).")
        #expect(MoveCopy.classDeclineStays(name: "Noah", oldStartsAt: date.old.startsAt, timeZone: zone) == "If it stays at Sat, Dec 5 at 2 PM, Noah keeps the spot.")
        #expect(MoveCopy.declineFor(name: "Noah") == "Decline for Noah")
        #expect(MoveCopy.oneDeclinedKept(day: date, coachFirst: "Alex") == "Declined. It stays at Sat, Dec 5 at 2 PM. Alex is told.")
        #expect(MoveCopy.noun(kind: "group") == "class")
        #expect(MoveCopy.noun(kind: "hitting") == "session")
        #expect(MoveCopy.acceptedLine(noun: "class", day: date) == "You accepted. The class is now Sat, Dec 5 · 3–4 PM.")
        #expect(MoveCopy.oneDeclineCancelTitle(count: 1, noun: "lesson") == "Decline and cancel lesson?")
        #expect(MoveCopy.oneDeclineCancel(count: 1, noun: "lesson") == "Decline and cancel lesson")
        #expect(MoveCopy.oneDeclineCancelTitle(count: 4, noun: "lesson") == "Decline and cancel 4 lessons?")
        #expect(MoveCopy.oneDeclineCancel(count: 4, noun: "lesson") == "Decline and cancel 4 lessons")
        #expect(MoveCopy.oneDeclineCancel(count: 1, noun: "session") == "Decline and cancel session")
    }

    @Test func moneyBackSentencesMatchTheMock() throws {        let card = try Self.card()
        let date = try #require(card.dates.first)
        let noah = try #require(card.booking(playerId: "ply_noah", in: date))
        #expect(MoveMoneyText.text(back: noah.back, coachFirst: "Alex", done: false) == "$56.80 goes back to your card ($55 + $1.80 card fee).")
        #expect(MoveMoneyText.text(back: noah.back, coachFirst: "Alex", done: true) == "$56.80 went back to your card ($55 + $1.80 card fee).")
    }

    @Test func reasonIconsCoverEveryKey() {
        #expect(MoveReasonIcon.symbol(key: "court_availability") == "mappin.slash")
        #expect(MoveReasonIcon.symbol(key: "weather") == "cloud.rain")
        #expect(MoveReasonIcon.symbol(key: "sick") == "thermometer")
        #expect(MoveReasonIcon.symbol(key: "injury") == "bandage")
        #expect(MoveReasonIcon.symbol(key: "work_school") == "briefcase")
        #expect(MoveReasonIcon.symbol(key: "other") == "ellipsis.circle")
        #expect(MoveReasonIcon.symbol(key: "new_time_doesnt_work") == "clock")
        #expect(MoveReasonIcon.symbol(key: "new_place_doesnt_work") == "mappin")
        #expect(MoveReasonIcon.symbol(key: nil) == "ellipsis.circle")
    }

    @Test func ifAcceptsDecodesTolerantly() throws {
        let with = try VamoJSON.decoder().decode(MoveBooking.self, from: Data("""
            {"bookingId":"b1","playerId":"p1","state":"booked",
             "ifMoves":{"freeCancelUntil":null,"chargeAt":null,"chargedAtOnce":false},
             "ifAccepts":{"short":"Too late.","long":"If you accept: too late to cancel for free."},
             "back":{"totalCents":0,"lines":[]},"clashes":[]}
            """.utf8))
        #expect(with.ifAccepts?.long == "If you accept: too late to cancel for free.")
        let without = try VamoJSON.decoder().decode(MoveBooking.self, from: Data("""
            {"bookingId":"b1","playerId":"p1","state":"booked",
             "ifMoves":{"freeCancelUntil":null,"chargeAt":null,"chargedAtOnce":false},
             "back":{"totalCents":0,"lines":[]},"clashes":[]}
            """.utf8))
        #expect(without.ifAccepts == nil)
    }

    @Test func multiDateCopyPorts() {
        #expect(MoveCopy.oneAnswerCovers(count: 4) == "One answer covers all 4 dates.")
        #expect(MoveCopy.lessonNoun(kind: "hitting") == "session")
        #expect(MoveCopy.lessonNoun(kind: "group") == "lesson")
        #expect(MoveCopy.whatText(changesTime: true, changesPlace: true) == "time and place")
        #expect(MoveCopy.whatText(changesTime: false, changesPlace: true) == "place")
        #expect(MoveCopy.whatText(changesTime: true, changesPlace: false) == "time")
        #expect(MoveCopy.answerTitleMulti(what: "time") == "Who can make the new time?")
        #expect(MoveCopy.declineExplainer(ifDeclined: "cancel", kind: "one_on_one", playerCount: 1, firstPlayerName: "Leo", dateCount: 4, lessonNoun: "lesson", stays: "Sat, Dec 5 · 2–3 PM") == "If you decline, all 4 lessons are cancelled. You won’t be charged. Anything already paid is refunded.")
        #expect(MoveCopy.declineExplainer(ifDeclined: "keep", kind: "one_on_one", playerCount: 1, firstPlayerName: "Leo", dateCount: 1, lessonNoun: "lesson", stays: "Sat, Dec 5 · 2–3 PM") == "If you decline, the lesson stays at Sat, Dec 5 · 2–3 PM.")
        #expect(MoveCopy.declineExplainer(ifDeclined: nil, kind: "class", playerCount: 2, firstPlayerName: "Leo", dateCount: 1, lessonNoun: "lesson", stays: "Sat, Dec 5 · 2–3 PM") == "Each child gets a separate answer. If you decline and the class moves, that child comes off this date only, at no charge. If it stays at Sat, Dec 5 · 2–3 PM, that child keeps the spot.")
        #expect(MoveCopy.declineExplainer(ifDeclined: nil, kind: "class", playerCount: 1, firstPlayerName: "Leo", dateCount: 1, lessonNoun: "lesson", stays: "Court 3") == "If you decline and the class moves, Leo comes off this date only, at no charge. If it stays at Court 3, Leo keeps the spot.")
    }

    @Test func dateHeadlinesDistinguishDates() {
        let iso = ISO8601DateFormatter()
        let zone = "America/Los_Angeles"
        let oldStart = iso.date(from: "2026-12-08T01:00:00Z")!
        let oldEnd = iso.date(from: "2026-12-08T02:00:00Z")!
        let newStart = iso.date(from: "2026-12-08T02:00:00Z")!
        let newEnd = iso.date(from: "2026-12-08T03:00:00Z")!
        #expect(MoveCopy.dateHeadline(changesTime: true, oldStartsAt: oldStart, oldEndsAt: oldEnd, newStartsAt: newStart, newEndsAt: newEnd, timeZone: zone) == "Mon, Dec 7 · 5–6 PM → 6–7 PM")
        #expect(MoveCopy.dateHeadline(changesTime: false, oldStartsAt: oldStart, oldEndsAt: oldEnd, newStartsAt: newStart, newEndsAt: newEnd, timeZone: zone) == "Mon, Dec 7 · 5–6 PM")
        let heads = (0..<4).map { day in
            MoveCopy.dateHeadline(changesTime: false, oldStartsAt: oldStart.addingTimeInterval(Double(day) * 86400), oldEndsAt: oldEnd.addingTimeInterval(Double(day) * 86400), newStartsAt: newStart, newEndsAt: newEnd, timeZone: zone)
        }
        #expect(Set(heads).count == 4)
        #expect(MoveCopy.declineMultiIntro(coachFirst: "Alex", what: "time", count: 4) == "Alex chose to cancel if the new time doesn’t work. Declining cancels all 4:")
        #expect(MoveCopy.declineMultiIntro(coachFirst: "Alex", what: "place", count: 4) == "Alex chose to cancel if the new place doesn’t work. Declining cancels all 4:")
        #expect(MoveCopy.declineMultiIntro(coachFirst: "Alex", what: "time", count: 2) == "Alex chose to cancel if the new time doesn’t work. Declining cancels both:")
    }

    private func movedCard(days: [(day: Int, state: String)]) throws -> MoveCard {
        let dates = days.map { day, state in
            let dd = String(format: "%02d", day)
            return """
            {"sessionId":"ses_\(dd)","title":"Monday group \(day)","timezone":"America/Los_Angeles","kind":"group","changes":["time"],"state":"\(state)",
             "old":{"startsAt":"2026-12-\(dd)T22:00:00.000Z","endsAt":"2026-12-\(dd)T23:00:00.000Z","place":"Court 3"},
             "new":{"startsAt":"2026-12-\(dd)T23:00:00.000Z","endsAt":"2026-12-\(dd)T23:30:00.000Z","place":"Court 3"},"bookings":[]}
            """
        }.joined(separator: ",")
        return try VamoJSON.decoder().decode(MoveCard.self, from: Data("""
        {"changeId":"chg_1","askedByName":"Alex Rivera","answerBy":"2026-12-05T22:00:00.000Z","dates":[\(dates)]}
        """.utf8))
    }

    @Test func movedDatesLeaveOutCancelledDates() throws {
        #expect(try movedCard(days: [(7, "applied"), (14, "applied"), (21, "applied"), (28, "applied")]).movedDates.count == 4)
        #expect(try movedCard(days: [(7, "applied"), (14, "cancelled"), (21, "applied"), (28, "applied")]).movedDates.count == 3)
        #expect(try movedCard(days: [(7, "cancelled"), (14, "cancelled"), (21, "cancelled"), (28, "applied")]).movedDates.map(\.title) == ["Monday group 28"])
        #expect(try movedCard(days: [(7, "applied")]).movedDates.count == 1)
    }

    @Test func appliedToastCountsSeveralDates() throws {
        let multi = try movedCard(days: [(7, "applied"), (14, "cancelled"), (21, "applied"), (28, "applied")])
        let first = try #require(multi.movedDates.first)
        #expect(MoveCopy.appliedToast(card: multi, date: first, coachFirst: "Alex") == "Moved 3 dates. Alex is told.")
        let single = try movedCard(days: [(7, "applied")])
        let only = try #require(single.movedDates.first)
        #expect(MoveCopy.appliedToast(card: single, date: only, coachFirst: "Alex").hasPrefix("Moved to "))
    }
}
