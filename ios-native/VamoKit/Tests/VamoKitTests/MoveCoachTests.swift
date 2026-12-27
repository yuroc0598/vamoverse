import Foundation
import Testing
@testable import VamoKit

struct MoveCoachTests {
    static let preview = """
    { "version": "v_p1", "kind": "class", "onlyInvited": false, "reasonNeeded": true,
      "booked": { "families": 6, "players": 8, "countAs": "families",
                  "names": ["Dave", "Maya", "Noah", "Leo", "Kate", "Ken"] },
      "invited": { "names": [] },
      "dates": [
        { "sessionId": "ses_sat5", "title": "Saturday Match Play", "kind": "group",
          "old": { "startsAt": "2026-12-05T19:00:00.000Z", "endsAt": "2026-12-05T20:30:00.000Z", "place": "Court 3" },
          "new": { "startsAt": "2026-12-05T20:00:00.000Z", "endsAt": "2026-12-05T21:30:00.000Z", "place": "Court 3" },
          "booked": true } ],
      "clashes": [], "refusal": null }
    """

    static func preview(kind: String = "class", families: Int = 6, players: Int = 8, countAs: String? = "families", names: [String] = ["Dave"], onlyInvited: Bool = false) throws -> CoachMovePreview {
        let namesJson = names.map { "\"\($0)\"" }.joined(separator: ",")
        let countJson = countAs.map { "\"\($0)\"" } ?? "null"
        return try VamoJSON.decoder().decode(CoachMovePreview.self, from: Data("""
        { "version": "v_p1", "kind": "\(kind)", "onlyInvited": \(onlyInvited), "reasonNeeded": true,
          "booked": { "families": \(families), "players": \(players), "countAs": \(countJson), "names": [\(namesJson)] },
          "invited": { "names": [] }, "dates": [], "clashes": [], "refusal": null }
        """.utf8))
    }

    static let serverSample = """
    { "version": "", "kind": "one_on_one", "onlyInvited": true, "reasonNeeded": true,
      "booked": { "families": 1, "players": 1, "names": [""] },
      "invited": { "names": [] },
      "dates": [
        { "sessionId": "", "dayId": "", "title": "", "kind": "lesson",
          "old": { "startsAt": "2026-12-01T00:25:00.000Z", "endsAt": "2026-12-01T00:25:00.000Z", "place": "" },
          "new": { "startsAt": "2026-12-01T00:25:00.000Z", "endsAt": "2026-12-01T00:25:00.000Z", "place": "" },
          "booked": 1 } ],
      "clashes": [
        { "date": "", "title": "", "startsAt": "2026-12-01T00:25:00.000Z", "endsAt": "2026-12-01T00:25:00.000Z" } ],
      "refusal": { "reason": "", "title": "", "startsAt": "2026-12-01T00:25:00.000Z", "endsAt": "2026-12-01T00:25:00.000Z" } }
    """

    static let openCard = """
    { "changeId": "chg_9", "version": "v_c9", "kind": "class",
      "askedBy": "coach", "askedByName": "Alex Rivera", "state": "open",
      "appliedBy": null, "endReason": null, "endedBy": null, "replacedBy": null,
      "reason": { "key": "court_availability", "label": "Court availability" }, "note": "Resurface",
      "ifDeclined": null, "answerBy": "2026-12-05T22:00:00.000Z", "coachAnswer": null,
      "dates": [{
        "sessionId": "ses_1", "title": "Group lesson", "timezone": "America/Los_Angeles",
        "kind": "group", "changes": ["time"], "state": "open",
        "old": { "startsAt": "2026-12-05T22:00:00.000Z", "endsAt": "2026-12-05T23:00:00.000Z", "place": "Court 3" },
        "new": { "startsAt": "2026-12-05T23:00:00.000Z", "endsAt": "2026-12-06T00:00:00.000Z", "place": "Court 3" },
        "bookings": [] }],
      "players": [
        { "playerId": "ply_noah", "name": "Noah Kim", "family": null, "answer": "pending", "allowed": [] },
        { "playerId": "ply_ava", "name": "Ava Lin", "family": null, "answer": "no", "allowed": [] },
        { "playerId": "ply_leo", "name": "Leo Kim", "family": null, "answer": "yes", "allowed": [] }],
      "counts": { "accepted": 1, "declined": 1, "pending": 1, "total": 3 },
      "allowed": ["move_now", "change", "retract"] }
    """

    static func card(_ json: String = openCard) throws -> MoveCard {
        try VamoJSON.decoder().decode(MoveCard.self, from: Data(json.utf8))
    }

    @Test func previewDecodesWithBookedDates() throws {
        let preview = try VamoJSON.decoder().decode(CoachMovePreview.self, from: Data(Self.preview.utf8))
        #expect(preview.version == "v_p1")
        #expect(preview.isClass && preview.hasBooked)
        #expect(preview.booked.families == 6)
        #expect(preview.dates.count == 1)
        #expect(preview.dates.first?.old.place == "Court 3")
    }

    @Test func cardHeadingsFollowRoster() throws {
        #expect(MoveCoachCopy.cardHeading(preview: try Self.preview()) == "6 families are booked")
        #expect(MoveCoachCopy.cardHeading(preview: try Self.preview(families: 1, players: 2, names: ["Dave Kim"])) == "Dave is booked")
        #expect(MoveCoachCopy.cardHeading(preview: try Self.preview(kind: "one_on_one", families: 1, players: 1, names: ["Maya Chen"])) == "Maya has to accept first")
        #expect(MoveCoachCopy.cardHeading(preview: try Self.preview(families: 0, players: 8, countAs: nil)) == "8 players are booked")
        #expect(MoveCoachCopy.cardHeading(preview: try Self.preview(onlyInvited: true)) == "The invite changes at once")
        #expect(MoveCoachCopy.cardHeading(preview: try Self.preview(families: 0, players: 0, names: [])) == nil)
    }

    @Test func askButtonsNameTheAsk() throws {
        #expect(MoveCoachCopy.askButton(preview: try Self.preview()) == "Ask 6 families first")
        #expect(MoveCoachCopy.askButton(preview: try Self.preview(families: 1, players: 2, names: ["Dave Kim"])) == "Ask Dave first")
        #expect(MoveCoachCopy.askButton(preview: try Self.preview(kind: "one_on_one", families: 1, players: 1, names: ["Maya Chen"])) == "Ask Maya")
        #expect(MoveCoachCopy.askButton(preview: try Self.preview(onlyInvited: true)) == nil)
    }

    @Test func seesLinesNameTheWatchers() throws {
        #expect(MoveCoachCopy.seesLine(preview: try Self.preview(), camp: false) == "Everyone in the class sees this.")
        #expect(MoveCoachCopy.seesLine(preview: try Self.preview(), camp: true) == "Everyone in the camp sees this.")
        #expect(MoveCoachCopy.seesLine(preview: try Self.preview(kind: "one_on_one", families: 1, players: 1, names: ["Maya Chen"]), camp: false) == "Maya sees this.")
    }

    @Test func sentAndMovedLinesMatchWeb() throws {
        #expect(MoveCoachCopy.sentLine(preview: try Self.preview(), total: 8) == "Sent to 6 families. Waiting for answers.")
        #expect(MoveCoachCopy.sentLine(preview: try Self.preview(families: 1, players: 2, names: ["Dave Kim"]), total: 2) == "Sent to Dave. 2 children to answer for.")
        #expect(MoveCoachCopy.sentLine(preview: try Self.preview(kind: "one_on_one", families: 1, players: 1, names: ["Maya Chen"]), total: 1) == "Sent. Waiting for Maya.")
        #expect(MoveCoachCopy.movedNowLine(preview: try Self.preview()) == "Moved. 6 families are told.")
        #expect(MoveCoachCopy.movedNowLine(preview: try Self.preview(families: 1, players: 2, names: ["Dave Kim"])) == "Moved. Dave is told.")
        #expect(MoveCoachCopy.movedNowLine(preview: try Self.preview(families: 0, players: 0, names: [])) == "Moved.")
    }

    @Test func pendingHeadingCountsPlayers() throws {
        #expect(MoveCoachCopy.pendingHeading(card: try Self.card()) == "1 of 3 accepted · 1 declined · 1 to answer")
        let solo = try Self.card(Self.openCard.replacingOccurrences(of: "\"kind\": \"class\"", with: "\"kind\": \"one_on_one\""))
        #expect(MoveCoachCopy.pendingHeading(card: solo) == "Waiting for Noah")
        let quiet = try Self.card(Self.openCard.replacingOccurrences(of: "\"counts\": { \"accepted\": 1, \"declined\": 1, \"pending\": 1, \"total\": 3 }", with: "\"counts\": { \"accepted\": 0, \"declined\": 0, \"pending\": 0, \"total\": 0 }"))
        #expect(MoveCoachCopy.pendingHeading(card: quiet) == "Waiting for answers")
        #expect(MoveCoachCopy.sameChange(days: ["Sat, Dec 5", "Sat, Dec 12"]) == "Same change for 2 dates: Sat, Dec 5 and Sat, Dec 12")
    }

    @Test func moveNowChangedComparesAnswers() throws {
        let before = try Self.card()
        let fresh = try Self.card(Self.openCard.replacingOccurrences(of: "\"playerId\": \"ply_noah\", \"name\": \"Noah Kim\", \"family\": null, \"answer\": \"pending\"", with: "\"playerId\": \"ply_noah\", \"name\": \"Noah Kim\", \"family\": null, \"answer\": \"no\""))
        #expect(MoveCoachCopy.moveNowChangedLine(before: before, fresh: fresh) == "Noah declined and will come off at no charge. 1 keep their spots. Nothing moved yet.")
    }

    @Test func moveNowLinesAndChangedMatchWeb() throws {
        let card = try Self.card()
        #expect(MoveCoachCopy.moveNowPlayerLines(players: card.players) == [
            "Noah hasn’t answered. Noah keeps the spot, and cancelling is free until it starts.",
            "Ava declined and comes off, at no charge.",
        ])
        #expect(MoveCoachCopy.keepLabel(count: 1, changesTime: true, changesPlace: false) == "Keep current time")
        #expect(MoveCoachCopy.keepLabel(count: 1, changesTime: false, changesPlace: true) == "Keep current place")
        #expect(MoveCoachCopy.keepLabel(count: 5, changesTime: true, changesPlace: false) == "Keep all 5 dates")
        #expect(MoveCoachCopy.moveNowQuestion(count: 1, camp: false) == "Move the class now?")
        #expect(MoveCoachCopy.moveNowQuestion(count: 1, camp: true) == "Move the camp day now?")
        #expect(MoveCoachCopy.moveNowQuestion(count: 5, camp: false) == "Move all 5 dates now?")
    }

    @Test func outcomeLinesFollowTheCard() throws {
        let applied = try Self.card(Self.openCard
            .replacingOccurrences(of: "\"state\": \"open\"", with: "\"state\": \"applied\"")
            .replacingOccurrences(of: "\"appliedBy\": null", with: "\"appliedBy\": \"move_now\""))
        #expect(MoveCoachCopy.outcomeLines(card: applied) == [
            "Moved from Sat, Dec 5 · 2–3 PM. Everyone was told.",
            "Ava came off.",
        ])
        let kept = try Self.card(Self.openCard
            .replacingOccurrences(of: "\"state\": \"open\"", with: "\"state\": \"ended\"")
            .replacingOccurrences(of: "\"endReason\": null", with: "\"endReason\": \"kept\""))
        #expect(MoveCoachCopy.outcomeLines(card: kept) == ["You kept Sat, Dec 5 · 2–3 PM."])
    }

    @Test func refusalLinesFollowTheTaxonomy() throws {
        let zone = "America/Los_Angeles"
        let start = try #require(VamoJSON.parseDate("2026-12-23T17:00:00.000Z"))
        let end = try #require(VamoJSON.parseDate("2026-12-23T23:00:00.000Z"))
        #expect(MoveCoachCopy.refusalLine(reason: "same_class_overlap", title: "Winter Junior Camp", start: start, end: end, timeZone: zone, message: nil) == "Winter Junior Camp already has a session on Wed, Dec 23 · 9 AM–3 PM. Pick another day or time.")
        #expect(MoveCoachCopy.refusalLine(reason: "same_camp_overlap", title: "Winter Junior Camp", start: start, end: end, timeZone: zone, message: nil) == "Winter Junior Camp already has a session on Wed, Dec 23 · 9 AM–3 PM. Pick another day or time.")
        #expect(MoveCoachCopy.refusalLine(reason: "time_passed", title: nil, start: nil, end: nil, timeZone: zone, message: nil) == "That time has passed. Pick another day or time.")
        #expect(MoveCoachCopy.refusalLine(reason: "ends_after_midnight", title: nil, start: nil, end: nil, timeZone: zone, message: nil) == "It would end after midnight. Pick another day or time.")
        #expect(MoveCoachCopy.refusalLine(reason: "day_ask_open", title: nil, start: start, end: end, timeZone: zone, message: nil) == "You already asked to move another camp day to Wed, Dec 23 · 9 AM–3 PM. Pick another day or time.")
        #expect(MoveCoachCopy.refusalLine(reason: "camp_days_not_yet", title: nil, start: nil, end: nil, timeZone: zone, message: "Camp days move with the next update.") == "Camp days move with the next update.")
        #expect(MoveCoachCopy.refusalLine(reason: "camp_days_not_yet", title: nil, start: nil, end: nil, timeZone: zone, message: nil) == "Pick another day or time.")
        #expect(MoveCoachCopy.refusalLine(reason: "other", title: nil, start: nil, end: nil, timeZone: zone, message: nil) == "Pick another day or time.")
    }

    @Test func singleTextsUseSessionForHitting() throws {
        let old = MoveEndpoint(startsAt: try #require(VamoJSON.parseDate("2026-12-01T01:00:00.000Z")), endsAt: try #require(VamoJSON.parseDate("2026-12-01T02:00:00.000Z")), place: nil)
        let zone = "America/Los_Angeles"
        #expect(MoveCoachCopy.pendingSingleText(askedBy: "coach", name: "Maya", noun: "session", ifDeclined: "keep", old: old, timeZone: zone) == "If Maya declines, the session stays at Mon, Nov 30 · 5–6 PM.")
        #expect(MoveCoachCopy.pendingSingleText(askedBy: "player", name: "Maya", noun: "lesson", ifDeclined: "cancel", old: old, timeZone: zone) == "If you decline, the lesson is cancelled. Maya won’t be charged. Anything already paid is refunded.")
        #expect(MoveCoachCopy.deadlineLine(oneOnOne: true, hitting: true, camp: false, answerBy: try #require(VamoJSON.parseDate("2026-12-01T01:00:00.000Z")), timeZone: zone) == "No answer by Mon, Nov 30 at 5 PM? The session stays at its current time.")
        #expect(MoveCoachCopy.keepAsIs(noun: "session") == "Keep the session as it is")
        #expect(MoveCoachCopy.answerWord("yes") == "Accepted")
        #expect(MoveCoachCopy.answerWord(nil) == "No answer yet")
    }

    @Test func serverSampleDecodesAndCountsPlayersWithoutCountAs() throws {
        let preview = try VamoJSON.decoder().decode(CoachMovePreview.self, from: Data(Self.serverSample.utf8))
        #expect(preview.booked.countAs == nil)
        #expect(preview.dates.first?.booked == true)
        #expect(MoveCoachCopy.cardHeading(preview: preview) == "The invite changes at once")
        let missing = try Self.preview(countAs: nil)
        #expect(MoveCoachCopy.cardHeading(preview: missing) == "8 players are booked")
        #expect(MoveCoachCopy.askButton(preview: missing) == "Ask 8 players first")
    }

    @Test func sendPayloadsCarryWishVersionAndReason() throws {
        let wish = MoveWish(sessionId: "ses_1", scope: "one", date: "2026-12-05", startTime: "15:00", durationMinutes: 90, place: MoveWishPlace(text: "Court 3"))
        let input = CoachMoveSendInput(wish: wish, version: "v_p1", reasonKey: "court_availability", note: "Resurfaced")
        let json = try #require(String(data: VamoJSON.encoder().encode(input), encoding: .utf8))
        #expect(json.contains("\"version\":\"v_p1\""))
        #expect(json.contains("\"reasonKey\":\"court_availability\""))
        #expect(json.contains("\"date\":\"2026-12-05\""))
        #expect(json.contains("\"text\":\"Court 3\""))
    }

    @Test func directCardResultDecodes() throws {
        let card = try VamoJSON.decoder().decode(CoachMoveResult.self, from: Data(MoveCardTests.example.utf8))
        #expect(card.card?.changeId == "chg_1")
        #expect(card.movedDates == nil)
    }

    private func movedCard(states: [String]) throws -> MoveCard {
        let dates = states.enumerated().map { index, state in
            """
            {"sessionId":"ses_\(index)","title":"Group lesson \(index)","timezone":"America/Los_Angeles","kind":"group","changes":["time"],"state":"\(state)",
             "old":{"startsAt":"2026-12-05T22:00:00.000Z","endsAt":"2026-12-05T23:00:00.000Z","place":"Court 3"},
             "new":{"startsAt":"2026-12-05T23:00:00.000Z","endsAt":"2026-12-06T00:00:00.000Z","place":"Court 3"},"bookings":[]}
            """
        }.joined(separator: ",")
        return try VamoJSON.decoder().decode(MoveCard.self, from: Data("""
        {"changeId":"chg_1","askedByName":"Alex Rivera","answerBy":"2026-12-05T22:00:00.000Z","dates":[\(dates)]}
        """.utf8))
    }

    @Test func movedLineCountsOnlyMovedDates() throws {
        #expect(MoveCoachCopy.movedLine(card: try movedCard(states: ["applied", "applied", "applied", "applied"])) == "Moved 4 dates. Alex is told.")
        #expect(MoveCoachCopy.movedLine(card: try movedCard(states: ["applied", "applied", "applied", "cancelled"])) == "Moved 3 dates. Alex is told.")
        #expect(MoveCoachCopy.movedLine(card: try movedCard(states: ["applied", "cancelled"])).hasPrefix("Moved to "))
    }
}
