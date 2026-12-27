import Foundation
import Testing
@testable import VamoKit

struct MoveCardShownTests {
    static let dave271 = """
    {"changeId":"chg_1","version":"v_a1","kind":"class",
     "askedBy":"coach","askedByName":"Alex Rivera","state":"open",
     "appliedBy":null,"endReason":null,"endedBy":null,"replacedBy":null,
     "reason":{"key":"court_availability","label":"Court availability"},"note":null,
     "ifDeclined":null,"answerBy":"2026-12-05T22:00:00.000Z","coachAnswer":null,
     "dates":[{"sessionId":"ses_1","title":"Junior Development (10–14)","timezone":"America/Los_Angeles",
       "kind":"group","changes":["time"],"state":"open",
       "old":{"startsAt":"2026-12-05T22:00:00.000Z","endsAt":"2026-12-05T23:00:00.000Z","place":"Fremont Tennis Center"},
       "new":{"startsAt":"2026-12-05T23:00:00.000Z","endsAt":"2026-12-06T00:00:00.000Z","place":"Fremont Tennis Center"},
       "bookings":[
        {"bookingId":"bkg_noah","playerId":"ply_noah","state":"booked",
         "ifMoves":{"freeCancelUntil":"2026-12-04T23:00:00.000Z","chargeAt":null,"chargedAtOnce":false},
         "back":{"totalCents":5680,"lines":[{"way":"card","method":null,"priceCents":5500,"cardFeeCents":180,"lessons":0}]},
         "clashes":[]},
        {"bookingId":"bkg_leo","playerId":"ply_leo","state":"booked",
         "ifMoves":{"freeCancelUntil":"2026-12-04T23:00:00.000Z","chargeAt":null,"chargedAtOnce":false},
         "back":{"totalCents":5680,"lines":[{"way":"card","method":null,"priceCents":5500,"cardFeeCents":180,"lessons":0}]},
         "clashes":[]}]}],
     "players":[
       {"playerId":"ply_noah","name":"Noah Kim","family":null,"answer":"pending","allowed":["answer"]},
       {"playerId":"ply_leo","name":"Leo Kim","family":null,"answer":"pending","allowed":["answer"]}],
     "counts":{"accepted":0,"declined":0,"pending":2,"total":2},
     "allowed":["answer"]}
    """

    static let zone = TimeZone(identifier: "America/Los_Angeles")!
    static let before = Date(timeIntervalSince1970: 1_796_148_000)

    private func decode(_ text: String = dave271) throws -> MoveCard {
        try VamoJSON.decoder().decode(MoveCard.self, from: Data(text.utf8))
    }

    private func shown(_ card: MoveCard, otherName: String? = "Alex Rivera", inClassChat: Bool = false, viewerIsCoach: Bool = false, openMine: Bool = false, now: Date? = nil) -> MoveCardShown.Shown {
        MoveCardShown.shown(card: card, otherName: otherName, inClassChat: inClassChat, viewerIsCoach: viewerIsCoach, openMine: openMine, now: now ?? Self.before, fallbackZone: Self.zone)
    }

    private func vary(state: String? = nil, dateState: String? = nil, appliedBy: String? = nil, endReason: String? = nil, endedBy: String? = nil, answers: [String]? = nil, allowed: String? = nil, counts: String? = nil, dropLeo: Bool = false, base: String = dave271) throws -> MoveCard {
        var text = base
        if dropLeo {
            text = text.replacingOccurrences(of: ",\n   {\"playerId\":\"ply_leo\",\"name\":\"Leo Kim\",\"family\":null,\"answer\":\"pending\",\"allowed\":[\"answer\"]}", with: "")
            text = text.replacingOccurrences(of: "\"counts\":{\"accepted\":0,\"declined\":0,\"pending\":2,\"total\":2}", with: "\"counts\":{\"accepted\":0,\"declined\":0,\"pending\":1,\"total\":1}")
        }
        if let state { text = text.replacingOccurrences(of: "\"state\":\"open\"", with: "\"state\":\"\(state)\"") }
        if let dateState, let state { text = text.replacingOccurrences(of: "\"changes\":[\"time\"],\"state\":\"\(state)\"", with: "\"changes\":[\"time\"],\"state\":\"\(dateState)\"") }
        if let appliedBy { text = text.replacingOccurrences(of: "\"appliedBy\":null", with: "\"appliedBy\":\"\(appliedBy)\"") }
        if let endReason { text = text.replacingOccurrences(of: "\"endReason\":null", with: "\"endReason\":\"\(endReason)\"") }
        if let endedBy { text = text.replacingOccurrences(of: "\"endedBy\":null", with: "\"endedBy\":\(endedBy)") }
        if let answers {
            var idx = 0
            while let range = text.range(of: "\"answer\":\"pending\""), idx < answers.count {
                text.replaceSubrange(range, with: "\"answer\":\"\(answers[idx])\"")
                idx += 1
            }
        }
        if let allowed {
            text = text.replacingOccurrences(of: "[\"answer\"]", with: allowed)
        }
        if let counts {
            text = text.replacingOccurrences(of: "\"counts\":{\"accepted\":0,\"declined\":0,\"pending\":2,\"total\":2}", with: "\"counts\":\(counts)")
        }
        return try decode(text)
    }

    @Test func the271CardDecodesEveryVersion4Field() throws {
        let card = try decode()
        #expect(card.changeId == "chg_1" && card.version == "v_a1" && card.kind == "class" && card.state == "open")
        #expect(card.askedBy == "coach" && card.askedByName == "Alex Rivera")
        #expect(card.appliedBy == nil && card.endReason == nil && card.endedBy == nil && card.replacedBy == nil)
        #expect(card.reason?.key == "court_availability" && card.note == nil && card.ifDeclined == nil && card.coachAnswer == nil)
        #expect(card.answerBy == VamoJSON.parseDate("2026-12-05T22:00:00.000Z"))
        let day = try #require(card.dates.first)
        #expect(day.sessionId == "ses_1" && day.timezone == "America/Los_Angeles" && day.kind == "group" && day.changes == ["time"])
        #expect(day.bookings.count == 2 && day.bookings[0].bookingId == "bkg_noah" && day.bookings[0].registrationId == nil)
        #expect(day.bookings[0].ifMoves.freeCancelUntil == VamoJSON.parseDate("2026-12-04T23:00:00.000Z"))
        #expect(day.bookings[0].back.totalCents == 5680 && day.bookings[0].back.lines.first?.way == "card")
        #expect(day.bookings[0].back.lines.first?.cardFeeCents == 180 && day.bookings[0].clashes.isEmpty)
        #expect(card.players.map(\.name) == ["Noah Kim", "Leo Kim"] && card.players.allSatisfy { $0.family == nil })
        #expect(card.counts.total == 2 && card.allowed == ["answer"])
    }

    @Test func daveSeesOneSheetButtonForTwoChildren() throws {
        let card = try decode()
        let now = try #require(VamoJSON.parseDate("2026-12-01T20:00:00.000Z"))
        let view = MoveCardShown.perspective(card: card, viewerIsCoach: false, openMine: false)
        #expect(view == .family)
        #expect(MoveCardShown.chatTitle(card: card, view: view, inClassChat: false) == "Noah and Leo’s group lesson")
        let shown = self.shown(card, now: now)
        #expect(shown.band == "Alex asks to change the time" && shown.tone == "wait")
        #expect(shown.title == "Junior Development (10–14)" && shown.subtitle == "for Noah and Leo")
        #expect(shown.answer == nil)
        #expect(shown.buttons.map(\.label) == ["Answer for each child"] && shown.buttons[0].style == "primary")
        #expect(shown.terms == "If the class moves: free to cancel until Fri 3 PM.")
        #expect(shown.coachChoice == false)
    }

    @Test func oneChildLeftGetsInlineAcceptAndDecline() throws {
        let card = try vary(answers: ["yes", "pending"])
        let shown = self.shown(card)
        #expect(shown.buttons.map(\.label) == ["Accept change", "Decline"])
    }

    @Test func aSingleLessonAcceptsAndDeclinesInline() throws {
        var text = Self.dave271
        text = text.replacingOccurrences(of: "\"kind\":\"class\"", with: "\"kind\":\"one_on_one\"")
        text = text.replacingOccurrences(of: "\"kind\":\"group\"", with: "\"kind\":\"lesson\"")
        let card = try vary(dropLeo: true, base: text)
        let now = try #require(VamoJSON.parseDate("2026-12-01T20:00:00.000Z"))
        let view = MoveCardShown.perspective(card: card, viewerIsCoach: false, openMine: false)
        #expect(MoveCardShown.chatTitle(card: card, view: view, inClassChat: false) == "Noah’s private lesson")
        let shown = self.shown(card, now: now)
        #expect(shown.buttons.map(\.label) == ["Accept change", "Decline"])
        #expect(shown.terms == "If you accept: free to cancel until Fri 3 PM.")
    }

    @Test func aSingleClassChildIsNamedWithTheClass() throws {
        let card = try vary(dropLeo: true)
        let view = MoveCardShown.perspective(card: card, viewerIsCoach: false, openMine: false)
        #expect(MoveCardShown.chatTitle(card: card, view: view, inClassChat: false) == "Noah’s Junior Development (10–14)")
    }

    @Test func theAskerSeesWaitingAndTheDeadline() throws {
        let card = try vary(allowed: "[\"retract\",\"change\",\"move_now\"]")
        let now = try #require(VamoJSON.parseDate("2026-12-01T20:00:00.000Z"))
        let view = MoveCardShown.perspective(card: card, viewerIsCoach: true, openMine: true)
        #expect(view == .asker)
        let shown = self.shown(card, otherName: "Dave Kim", viewerIsCoach: true, openMine: true, now: now)
        #expect(shown.band == "You asked to change the time")
        #expect(shown.answer == "Waiting for Dave. Answer by Sat, Dec 5 at 2 PM.")
        #expect(shown.buttons.map(\.label) == ["View class"] && shown.buttons[0].style == "primary")
        #expect(shown.terms == nil)
    }

    @Test func theCoachSeesCountsInTheClassChat() throws {
        let card = try vary(allowed: "[\"retract\",\"change\",\"move_now\"]", counts: "{\"accepted\":5,\"declined\":0,\"pending\":1,\"total\":6}")
        let view = MoveCardShown.perspective(card: card, viewerIsCoach: true, openMine: true)
        #expect(MoveCardShown.chatTitle(card: card, view: view, inClassChat: true) == "Junior Development (10–14)")
        let shown = self.shown(card, otherName: nil, inClassChat: true, viewerIsCoach: true, openMine: true)
        #expect(shown.answer == "5 of 6 accepted. 1 to answer" && shown.answerTone == "wait")
    }

    @Test func theCoachSeesDeclinesInTheCountsLine() throws {
        let card = try vary(allowed: "[\"retract\",\"change\",\"move_now\"]", counts: "{\"accepted\":4,\"declined\":1,\"pending\":1,\"total\":6}")
        let shown = self.shown(card, otherName: nil, inClassChat: true, viewerIsCoach: true, openMine: true)
        #expect(shown.answer == "4 of 6 accepted. 1 declined · 1 to answer")
    }

    @Test func theCoachSeesTheFamilyOutcomeInAPrivateChat() throws {
        let card = try vary(answers: ["no", "yes"], allowed: "[]")
        let shown = self.shown(card, otherName: "Dave Kim", viewerIsCoach: true)
        #expect(shown.answer == "Dave accepted for Leo and declined for Noah." && shown.answerTone == "yes")
    }

    @Test func aFamilySeesItsOwnSplitOutcomeWhileOthersAreMissing() throws {
        let card = try vary(answers: ["no", "yes"], allowed: "[]")
        let shown = self.shown(card)
        #expect(shown.answer == "You accepted for Leo and declined for Noah. Waiting for others." && shown.answerTone == "yes")
    }

    @Test func aFamilyThatSaidNoWaitsForOthers() throws {
        let card = try vary(answers: ["no", "no"], allowed: "[]")
        let shown = self.shown(card)
        #expect(shown.answer == "You declined. Waiting for others." && shown.answerTone == "no")
    }

    @Test func afterMoveNowTheFamilyGetsOkAndCantMakeIt() throws {
        let card = try vary(state: "applied", appliedBy: "move_now", answers: ["told", "told"], allowed: "[\"ok\",\"cant_make_it\"]")
        let shown = self.shown(card)
        #expect(shown.band == "Alex changed the time" && shown.tone == "done")
        #expect(shown.answer == "Noah and Leo keep the spots. If the new time doesn’t work, cancelling is free until it starts.")
        #expect(shown.answerTone == nil)
        #expect(shown.buttons.map(\.label) == ["OK", "Can’t make it"])
        #expect(shown.terms == nil)
    }

    @Test func afterMoveNowOneChildKeepsTheSpot() throws {
        let card = try vary(state: "applied", appliedBy: "move_now", answers: ["told"], allowed: "[\"ok\",\"cant_make_it\"]", dropLeo: true)
        #expect(self.shown(card).answer == "Noah keeps the spot. If the new time doesn’t work, cancelling is free until it starts.")
    }

    @Test func aMoveOfSeveralDatesNamesTheOtherDatesAfterItMoved() throws {
        let second = ",{\"sessionId\":\"ses_2\",\"title\":\"Junior Development (10–14)\",\"timezone\":\"America/Los_Angeles\",\"kind\":\"group\",\"changes\":[\"time\"],\"state\":\"open\",\"old\":{\"startsAt\":\"2026-12-12T22:00:00.000Z\",\"endsAt\":\"2026-12-12T23:00:00.000Z\",\"place\":\"Fremont Tennis Center\"},\"new\":{\"startsAt\":\"2026-12-12T23:00:00.000Z\",\"endsAt\":\"2026-12-13T00:00:00.000Z\",\"place\":\"Fremont Tennis Center\"},\"bookings\":[]}],"
        for (answer, allowed) in [("told", "[\"ok\",\"cant_make_it\"]"), ("seen", "[]")] {
            var text = Self.dave271.replacingOccurrences(of: "\"clashes\":[]}]}],", with: "\"clashes\":[]}]}" + second)
            text = text.replacingOccurrences(of: "\"state\":\"open\"", with: "\"state\":\"applied\"").replacingOccurrences(of: "\"appliedBy\":null", with: "\"appliedBy\":\"move_now\"")
            text = text.replacingOccurrences(of: "\"answer\":\"pending\"", with: "\"answer\":\"\(answer)\"").replacingOccurrences(of: "\"allowed\":[\"answer\"]", with: "\"allowed\":\(allowed)")
            let card = try decode(text)
            #expect(card.dates.count == 2 && self.shown(card).multiDatesLine == "Same change on Dec 12")
        }
    }

    @Test func afterOkAServerThatStillAllowsCantMakeItGivesNoButtonsToAnswer() throws {
        let card = try vary(state: "applied", appliedBy: "move_now", answers: ["seen", "seen"], allowed: "[\"cant_make_it\"]")
        #expect(self.shown(card).buttons.map(\.label) == ["View class"])
    }

    @Test func aDateThatIsGoneIsNotFreeToCancel() throws {
        #expect(self.shown(try decode()).terms == "If the class moves: free to cancel until Fri 3 PM.")
        let late = Date(timeIntervalSince1970: 1_796_148_000 + 5 * 86_400)
        #expect(self.shown(try decode(), now: late).terms == "If the class moves: too late to cancel for free.")
    }

    @Test func afterOkTheFamilyReadsWhatMoved() throws {
        let card = try vary(state: "applied", appliedBy: "move_now", answers: ["seen", "seen"], allowed: "[]")
        let shown = self.shown(card)
        #expect(shown.answer == "Alex moved this class from Sat, Dec 5 · 2–3 PM." && shown.answerTone == "yes")
        #expect(shown.buttons.map(\.label) == ["View class"])
    }

    @Test func nobodyAcceptsAClassThatWasMovedAtOnce() throws {
        let moved = "Alex moved this class from Sat, Dec 5 · 2–3 PM."
        for answers in [["told", "told"], ["seen", "told"], ["cant", "seen"], ["cant", "told"], ["yes", "told"]] {
            let shown = self.shown(try vary(state: "applied", appliedBy: "move_now", answers: answers, allowed: "[]"))
            #expect(shown.answer == moved && shown.answerTone == "yes", "\(answers)")
        }
        let cancelled = self.shown(try vary(state: "applied", appliedBy: "move_now", answers: ["cant", "cant"], allowed: "[]"))
        #expect(cancelled.answer == "You cancelled. \(moved)" && cancelled.answerTone == "off")
        #expect(cancelled.buttons.map(\.label) == ["View class"])
    }

    @Test func anAnswerGivenBeforeTheCoachMovedItStays() throws {
        let moved = "Alex moved this class from Sat, Dec 5 · 2–3 PM."
        let yes = self.shown(try vary(state: "applied", appliedBy: "move_now", answers: ["yes", "yes"], allowed: "[]"))
        #expect(yes.answer == "You accepted. \(moved)" && yes.answerTone == "yes")
        let split = self.shown(try vary(state: "applied", appliedBy: "move_now", answers: ["yes", "no"], allowed: "[]"))
        #expect(split.answer == "You accepted for Noah and declined for Leo. \(moved)" && split.answerTone == "yes")
        let no = self.shown(try vary(state: "applied", appliedBy: "move_now", answers: ["no"], allowed: "[]", dropLeo: true))
        #expect(no.answer == "You declined. Noah is off this class." && no.answerTone == "no")
    }

    @Test func afterMoveNowTheCoachReadsWhatMoved() throws {
        let card = try vary(state: "applied", appliedBy: "move_now", answers: ["told", "told"], allowed: "[\"move_now\"]")
        let shown = self.shown(card, otherName: nil, inClassChat: true, viewerIsCoach: true)
        #expect(shown.answer == "Moved from Sat, Dec 5 · 2–3 PM. Everyone was told." && shown.answerTone == "yes")
    }

    @Test func anAcceptedClassNamesOnlyTheChildrenWhoStay() throws {
        let card = try vary(state: "applied", appliedBy: "answers", answers: ["no", "yes"], allowed: "[]")
        let view = MoveCardShown.perspective(card: card, viewerIsCoach: false, openMine: false)
        #expect(MoveCardShown.chatTitle(card: card, view: view, inClassChat: false) == "Leo’s Junior Development (10–14)")
        let shown = self.shown(card)
        #expect(shown.band == "The time changed")
        #expect(shown.answer == "You accepted. The class is now Sat, Dec 5 · 3–4 PM." && shown.answerTone == "yes")
    }

    @Test func aDeclinedClassMoveTellsWhoIsOff() throws {
        let card = try vary(state: "applied", appliedBy: "answers", answers: ["no", "no"], allowed: "[]")
        let shown = self.shown(card)
        #expect(shown.answer == "You declined. Noah and Leo are off this class." && shown.answerTone == "no")
    }

    @Test func aMovedClassTellsTheCoachWhoCameOff() throws {
        let card = try vary(state: "applied", appliedBy: "answers", answers: ["no", "yes"], allowed: "[]")
        let shown = self.shown(card, otherName: nil, inClassChat: true, viewerIsCoach: true)
        #expect(shown.answer == "Now Sat, Dec 5 · 3–4 PM. Noah came off." && shown.answerTone == "yes")
    }

    @Test func aKeptTimeNamesWhoKeptIt() throws {
        let card = try vary(state: "ended", endReason: "kept", endedBy: "{\"name\":\"Alex Rivera\",\"isYou\":false}")
        let shown = self.shown(card)
        #expect(shown.band == "The time stays the same" && shown.tone == "off")
        #expect(shown.answer == "Alex kept Sat, Dec 5 · 2–3 PM." && shown.answerTone == "off")
        let mine = try vary(state: "ended", endReason: "kept", endedBy: "{\"name\":\"Dave Kim\",\"isYou\":true}")
        #expect(self.shown(mine).answer == "You kept Sat, Dec 5 · 2–3 PM.")
    }

    @Test func nobodyAnsweringInTimeKeepsTheTime() throws {
        let card = try vary(state: "ended", endReason: "expired", allowed: "[]")
        let shown = self.shown(card)
        #expect(shown.answer == "No answer in time. It stays at Sat, Dec 5 at 2 PM." && shown.answerTone == "off")
        #expect(shown.band == "The time stays the same")
    }

    @Test func aDeclinedLessonStaysOrIsCancelled() throws {
        var text = Self.dave271
        text = text.replacingOccurrences(of: "\"kind\":\"class\"", with: "\"kind\":\"one_on_one\"")
        let card = try vary(state: "ended", endReason: "declined", endedBy: "{\"name\":\"Dave Kim\",\"isYou\":true}", answers: ["no", "no"], allowed: "[]", base: text)
        #expect(self.shown(card).answer == "You declined. It stays at Sat, Dec 5 at 2 PM.")
        #expect(self.shown(card).band == "The time stays the same")
        let card2 = try vary(state: "ended", dateState: "cancelled", endReason: "declined", endedBy: "{\"name\":\"Dave Kim\",\"isYou\":true}", answers: ["no", "no"], allowed: "[]", base: text)
        #expect(self.shown(card2).answer == "You declined. The lesson is cancelled.")
        #expect(self.shown(card2).band == "The lesson is cancelled")
    }

    @Test func aCancelledLessonSaysSo() throws {
        var text = Self.dave271
        text = text.replacingOccurrences(of: "\"kind\":\"class\"", with: "\"kind\":\"one_on_one\"")
        let card = try vary(state: "ended", endReason: "cancelled", answers: ["pending", "pending"], allowed: "[]", base: text)
        #expect(self.shown(card).answer == "This lesson was cancelled. Nothing changed." && self.shown(card).answerTone == "off")
    }

    @Test func aReplacedRequestShowsNoButtons() throws {
        let card = try vary(state: "replaced", allowed: "[]")
        let shown = self.shown(card)
        #expect(shown.band == "Replaced by a newer change" && shown.answer == "Replaced by a newer request.")
        #expect(shown.buttons.isEmpty)
    }

    @Test func aPlaceOnlyChangeSaysPlace() throws {
        var text = Self.dave271
        text = text.replacingOccurrences(of: "\"changes\":[\"time\"]", with: "\"changes\":[\"place\"]")
        text = text.replacingOccurrences(of: "\"new\":{\"startsAt\":\"2026-12-05T23:00:00.000Z\",\"endsAt\":\"2026-12-06T00:00:00.000Z\",\"place\":\"Fremont Tennis Center\"}",
                                         with: "\"new\":{\"startsAt\":\"2026-12-05T22:00:00.000Z\",\"endsAt\":\"2026-12-05T23:00:00.000Z\",\"place\":\"Central Park Courts\"}")
        let card = try decode(text)
        #expect(MoveCardFormat.what(card: card) == "place")
        #expect(self.shown(card).band == "Alex asks to change the place")
    }

    @Test func severalDatesGetAReviewButton() throws {
        let second = ",{\"sessionId\":\"ses_2\",\"title\":\"Junior Development (10–14)\",\"timezone\":\"America/Los_Angeles\",\"kind\":\"group\",\"changes\":[\"time\"],\"state\":\"open\",\"old\":{\"startsAt\":\"2026-12-12T22:00:00.000Z\",\"endsAt\":\"2026-12-12T23:00:00.000Z\",\"place\":\"Fremont Tennis Center\"},\"new\":{\"startsAt\":\"2026-12-12T23:00:00.000Z\",\"endsAt\":\"2026-12-13T00:00:00.000Z\",\"place\":\"Fremont Tennis Center\"},\"bookings\":[]}]"
        var text = Self.dave271
        text = text.replacingOccurrences(of: "\"clashes\":[]}]}]", with: "\"clashes\":[]}]}")
        text = text.replacingOccurrences(of: "\"clashes\":[]}]}", with: "\"clashes\":[]}]}" + second)
        let card = try decode(text)
        let shown = self.shown(card)
        #expect(shown.buttons.map(\.label) == ["Review 2 dates"])
        #expect(shown.multiDatesLine == "Same change on Dec 12")
        let view = MoveCardShown.perspective(card: card, viewerIsCoach: false, openMine: false)
        #expect(MoveCardShown.chatTitle(card: card, view: view, inClassChat: false) == "Group lesson")
    }

    @Test func staleReasonsMapToTheFourApprovedCopies() throws {
        #expect(MoveCardStale.copy(reason: "players_changed", openDates: 1) == "The request changed. Check it again.")
        #expect(MoveCardStale.copy(reason: "version_changed", openDates: 3) == "The request changed. Review the 3 dates that are left.")
        #expect(MoveCardStale.copy(reason: "already_answered", openDates: 1) == "This request was already answered or replaced.")
        #expect(MoveCardStale.copy(reason: "request_replaced", openDates: 1) == "This request was already answered or replaced.")
        #expect(MoveCardStale.copy(reason: "booking_cancelled", openDates: 1) == "This booking was cancelled. Nothing changed.")
        #expect(MoveCardStale.copy(reason: "too_late_to_ask", openDates: 1) == "The request changed. Check it again.")
    }

    @Test func the409CarriesTheCurrentCardInDetails() throws {
        let body = """
        {"error":{"code":"conflict","message":"Noah is no longer on this class. Check the request again.",
         "details":{"reason":"players_changed","card":\(Self.dave271)}}}
        """
        let failure: APIClient.ErrorBody = try VamoJSON.decoder().decode(APIClient.ErrorBody.self, from: Data(body.utf8))
        let error = APIError(code: failure.error.code, message: failure.error.message, status: 409, details: failure.error.details)
        #expect(error.reason == "players_changed")
        let card = try #require(MoveCardStale.currentCard(from: error))
        #expect(card.changeId == "chg_1" && card.version == "v_a1")
    }

    @Test func theAnswerCallsHitTheirVersion4Paths() throws {
        let call = Call<AnswerMoveInput, MoveAnswersResult>.answerMoveRequest
        #expect(call.operation.name == "answerMoveRequest" && call.operation.path == "/v1/move-requests/{changeId}/answers")
        #expect(Call<MoveOkInput, MoveStatusResult>.okMoveRequest.operation.path == "/v1/move-requests/{changeId}/ok")
        #expect(Call<MoveCantMakeItInput, MoveStatusResult>.cantMakeItMoveRequest.operation.path == "/v1/move-requests/{changeId}/cant-make-it")
        #expect(Call<CoachMoveAnswerInput, MoveStatusResult>.answerCoachMoveRequest.operation.path == "/v1/coach/move-requests/{changeId}/answer")
    }

    @Test func theCoachAnswersAPlayerAskWithOneYesAndNo() throws {
        let text = Self.dave271.replacingOccurrences(of: "\"askedBy\":\"coach\",\"askedByName\":\"Alex Rivera\"", with: "\"askedBy\":\"player\",\"askedByName\":\"Dave Kim\"")
        let card = try decode(text)
        let shown = self.shown(card, otherName: "Dave Kim", viewerIsCoach: true)
        #expect(shown.coachChoice)
        #expect(shown.buttons.map(\.label) == ["Accept change", "Decline"])
    }

    @Test func aChatMessageCarriesTheVerbatimCard() throws {
        let wire = """
        {"id":"m1","senderName":"Alex Rivera","body":"Ask","createdAt":"2026-12-01T20:00:00.000Z","mine":false,"kind":"system",
         "update":{"kind":"change_request","title":"Change","action":null,"secondAction":null,"change":\(Self.dave271)}}
        """
        let message = try VamoJSON.decoder().decode(ChatMessage.self, from: Data(wire.utf8))
        #expect(message.updateKind == "change_request" && message.moveCard?.changeId == "chg_1")
        #expect(message.updateAction == nil)
    }

    @Test func changeCardsNeverJoinACollapsedRun() throws {
        let one = try VamoJSON.decoder().decode(ChatMessage.self, from: Data("""
        {"id":"m1","senderName":"A","body":"b","createdAt":"2026-12-01T20:00:00.000Z","mine":false,"kind":"system",
         "update":{"kind":"change_request","title":"Change","change":\(Self.dave271)}}
        """.utf8))
        let two = try VamoJSON.decoder().decode(ChatMessage.self, from: Data("""
        {"id":"m2","senderName":"A","body":"b","createdAt":"2026-12-01T21:00:00.000Z","mine":false,"kind":"system",
         "update":{"kind":"payment_sent","title":"Paid","action":{"label":"Got it"}}}
        """.utf8))
        let rows = UpdateRuns.group([one, two], calendar: ChatMessageTime.calendar(), cut: UpdateRuns.Cut(older: false, newer: false))
        #expect(rows.count == 2)
    }

    static let mayPlace270 = """
    {"changeId":"chg_270","version":"v_1","kind":"lesson",
     "askedBy":"player","askedByName":"Maya Chen","state":"applied",
     "appliedBy":"answer","endReason":null,"endedBy":null,"replacedBy":null,
     "reason":null,"note":null,
     "ifDeclined":null,"answerBy":"2026-12-04T18:00:00.000Z","coachAnswer":"yes",
     "dates":[{"title":"Private lesson","timezone":"America/Los_Angeles",
       "kind":"private","changes":["place"],"state":"moved",
       "old":{"startsAt":"2026-12-04T17:00:00.000Z","endsAt":"2026-12-04T18:00:00.000Z","place":"Fremont"},
       "new":{"startsAt":"2026-12-04T17:00:00.000Z","endsAt":"2026-12-04T18:00:00.000Z","place":"Central Park Courts"},
       "bookings":[]}],
     "players":[
       {"playerId":"ply_maya","name":"Maya Chen","family":null,"answer":"yes","allowed":[]}],
     "counts":{"accepted":1,"declined":0,"pending":0,"total":1},
     "allowed":[]}
    """

    @Test func placeMovesHeadlineThePlace() throws {
        let card = try decode(Self.mayPlace270)
        let day = try #require(card.dates.first)
        #expect(MoveCardShown.newHeadline(day: day, timeZone: Self.zone) == "Central Park Courts")
        #expect(MoveCardShown.oldHeadline(day: day, timeZone: Self.zone) == "Fremont")
        #expect(MoveCardShown.staysHeadline(day: day, timeZone: Self.zone) == "Fremont")
    }

    @Test func timeMovesKeepTheirSpans() throws {
        let card = try decode()
        let day = try #require(card.dates.first)
        #expect(MoveCardShown.newHeadline(day: day, timeZone: Self.zone) == "Sat, Dec 5 · 3–4 PM")
        #expect(MoveCardShown.staysHeadline(day: day, timeZone: Self.zone) == "Sat, Dec 5 at 2 PM")
        #expect(MoveWhen.headline(time: "", place: "Fremont", changes: ["time", "place"]) == "Fremont")
        #expect(MoveWhen.headline(time: "Sat, Dec 5 · 3–4 PM", place: "Fremont", changes: ["time", "place"]) == "Sat, Dec 5 · 3–4 PM · Fremont")
    }

    @Test func appliedPlayerAskNamesTheCoach() throws {
        let card = try decode(Self.mayPlace270)
        let family = shown(card, otherName: "Alex Rivera", viewerIsCoach: false)
        #expect(family.answer == "Alex accepted. Now Central Park Courts.")
        let coach = shown(card, viewerIsCoach: true)
        #expect(coach.answer == "You accepted. Now Central Park Courts.")
    }

    @Test func declinedPlaceMoveStaysAtTheOldPlace() throws {
        var text = Self.mayPlace270
        text = text.replacingOccurrences(of: "\"state\":\"applied\"", with: "\"state\":\"ended\"")
        text = text.replacingOccurrences(of: "\"endReason\":null", with: "\"endReason\":\"declined\"")
        text = text.replacingOccurrences(of: "\"answer\":\"yes\"", with: "\"answer\":\"no\"")
        text = text.replacingOccurrences(of: "\"coachAnswer\":\"yes\"", with: "\"coachAnswer\":\"no\"")
        let card = try decode(text)
        let family = shown(card, otherName: "Alex Rivera", viewerIsCoach: false)
        #expect(family.answer?.contains("It stays at Fremont.") == true)
    }

    @Test func paidHittingAsksToViewTheSession() throws {
        let text = Self.dave271
            .replacingOccurrences(of: "\"kind\":\"class\"", with: "\"kind\":\"one_on_one\"")
            .replacingOccurrences(of: "\"kind\":\"group\"", with: "\"kind\":\"hitting\"")
            .replacingOccurrences(of: "[\"answer\"]", with: "[\"retract\",\"change\",\"move_now\"]")
        let hitting = shown(try decode(text), otherName: "Dave Kim", viewerIsCoach: true, openMine: true)
        #expect(hitting.buttons.map(\.label) == ["View session"])
        let lesson = Self.dave271
            .replacingOccurrences(of: "\"kind\":\"class\"", with: "\"kind\":\"one_on_one\"")
            .replacingOccurrences(of: "[\"answer\"]", with: "[\"retract\",\"change\",\"move_now\"]")
        #expect(shown(try decode(lesson), otherName: "Dave Kim", viewerIsCoach: true, openMine: true).buttons.map(\.label) == ["View lesson"])
    }

    private static func camp(_ kind: String = "camp") -> String {
        dave271.replacingOccurrences(of: "\"kind\":\"group\"", with: "\"kind\":\"\(kind)\"")
            .replacingOccurrences(of: "\"sessionId\":\"ses_1\"", with: "\"dayId\":\"evd_1\"")
            .replacingOccurrences(of: "\"bookingId\":\"bkg_", with: "\"registrationId\":\"reg_")
    }

    private static func moved(_ text: String, answer: String, allowed: String = "") -> String {
        text.replacingOccurrences(of: "\"askedByName\":\"Alex Rivera\",\"state\":\"open\"", with: "\"askedByName\":\"Alex Rivera\",\"state\":\"applied\"")
            .replacingOccurrences(of: "\"appliedBy\":null", with: "\"appliedBy\":\"move_now\"")
            .replacingOccurrences(of: "\"answer\":\"pending\",\"allowed\":[\"answer\"]", with: "\"answer\":\"\(answer)\",\"allowed\":[\(allowed)]")
            .replacingOccurrences(of: "\"allowed\":[\"answer\"]", with: "\"allowed\":[]")
    }

    @Test func aCampDayIsCalledACampDay() throws {
        let done = shown(try decode(Self.moved(Self.camp(), answer: "seen")))
        #expect(done.answer?.hasPrefix("Alex moved this camp day from ") == true)
        #expect(done.buttons.map(\.label) == ["View camp day"])
        let cancelled = shown(try decode(Self.moved(Self.camp(), answer: "told")))
        #expect(cancelled.buttons.map(\.label) == ["View camp day"])
        #expect(cancelled.answer?.contains("keep") == false)
        let open = shown(try decode(Self.moved(Self.camp(), answer: "told", allowed: "\"ok\",\"cant_make_it\"")))
        #expect(open.buttons.map(\.id) == ["ok", "cant_make_it"])
        #expect(shown(try decode(Self.camp())).terms?.hasPrefix("If the camp day moves: ") == true)
        #expect(shown(try decode(Self.moved(Self.camp("tournament"), answer: "seen"))).buttons.map(\.label) == ["View tournament"])
        #expect(shown(try decode(Self.moved(Self.dave271, answer: "seen"))).buttons.map(\.label) == ["View class"])
        #expect(shown(try decode()).terms?.hasPrefix("If the class moves: ") == true)
    }

    @Test func viewLeadsSomewhereForACampDayToo() throws {
        #expect(MoveCardShown.target(card: try decode()) == .booking(id: "bkg_noah", token: nil))
        #expect(MoveCardShown.target(card: try decode(Self.camp())) == .registration(id: "reg_noah", token: nil))
        let coach = Self.camp().replacingOccurrences(of: "\"family\":null", with: "\"family\":{\"userId\":\"usr_dave\",\"name\":\"Dave Kim\"}")
        #expect(MoveCardShown.target(card: try decode(coach)) == .manageSession(id: "evd_1"))
        let empty = Self.dave271.replacingOccurrences(of: "\"bookingId\":\"bkg_", with: "\"other\":\"bkg_")
        #expect(MoveCardShown.target(card: try decode(empty)) == .session(id: "ses_1"))
    }

    @Test func aMovedClassWithoutADeadlineIsStillAMoveCard() throws {
        let text = Self.moved(Self.dave271, answer: "told", allowed: "\"ok\",\"cant_make_it\"")
            .replacingOccurrences(of: "\"answerBy\":\"2026-12-05T22:00:00.000Z\"", with: "\"answerBy\":null")
        #expect(text.contains("\"answerBy\":null"))
        let card = try decode(text)
        #expect(shown(card).buttons.map(\.id) == ["ok", "cant_make_it"])
        let item = try VamoJSON.decoder().decode(TodoThread.Item.self, from: Data("""
        {"id":"move:chg_1","kind":"move_ok","title":"Junior Development for Noah","context":"","detail":"","at":"2026-12-04T22:00:00.000Z","state":"open",
         "manual":false,"path":"/b/bkg_noah","actions":[],"rule":"Noah keeps the spot. If the new time doesn’t work, cancelling is free until it starts.","change":\(text)}
        """.utf8))
        #expect(item.change != nil)
        #expect(item.moveTerms(nil)?.hasSuffix("cancelling is free until it starts.") == true)
    }

    private func movedCard(days: [(day: Int, state: String)], cardState: String = "applied", kind: String = "class", endReason: String? = nil) throws -> MoveCard {
        let dates = days.map { day, state in
            let dd = String(format: "%02d", day)
            return """
            {"sessionId":"ses_\(dd)","title":"Monday group \(day)","timezone":"America/Los_Angeles","kind":"group","changes":["time"],"state":"\(state)",
             "old":{"startsAt":"2026-12-\(dd)T22:00:00.000Z","endsAt":"2026-12-\(dd)T23:00:00.000Z","place":"Court 3"},
             "new":{"startsAt":"2026-12-\(dd)T23:00:00.000Z","endsAt":"2026-12-\(dd)T23:30:00.000Z","place":"Court 3"},"bookings":[]}
            """
        }.joined(separator: ",")
        let reason = endReason.map { "\"endReason\":\"\($0)\"," } ?? ""
        return try VamoJSON.decoder().decode(MoveCard.self, from: Data("""
        {"changeId":"chg_1","askedByName":"Alex Rivera","answerBy":"2026-12-05T22:00:00.000Z",
         "kind":"\(kind)","state":"\(cardState)",\(reason)"dates":[\(dates)]}
        """.utf8))
    }

    @Test func sameChangeLineSkipsTheCancelledDate() throws {
        let card = try movedCard(days: [(7, "applied"), (14, "cancelled"), (21, "applied"), (28, "applied")])
        #expect(MoveCardShown.multiDatesLine(card: card, timeZone: Self.zone) == "Same change on Dec 21 and Dec 28")
    }

    @Test func sameChangeLineVanishesWithOneMovedDate() throws {
        let card = try movedCard(days: [(7, "cancelled"), (14, "applied")])
        #expect(MoveCardShown.multiDatesLine(card: card, timeZone: Self.zone) == nil)
    }

    @Test func declinedCardNamesAMovedDate() throws {
        let card = try movedCard(days: [(7, "cancelled"), (14, "applied")], cardState: "ended", kind: "one_on_one", endReason: "declined")
        let answer = shown(card, otherName: "Dave Kim", viewerIsCoach: true).answer ?? ""
        #expect(!answer.contains("Dec 7"))
        #expect(answer.contains("Dec 14"))
    }

    @Test func onePlannedChargeShowsTheServersShortLine() throws {
        func charged(_ base: String = Self.dave271, chargeAt: String?, atOnce: Bool, short: String?) throws -> MoveCard {
            var text = base
            if let at = text.range(of: "\"chargeAt\":null") {
                text.replaceSubrange(at, with: chargeAt == nil ? "\"chargeAt\":null" : "\"chargeAt\":\"\(chargeAt!)\"")
            }
            if atOnce, let at = text.range(of: "\"chargedAtOnce\":false") {
                text.replaceSubrange(at, with: "\"chargedAtOnce\":true")
            }
            if let short, let at = text.range(of: "\"back\":{\"totalCents\":5680") {
                text.replaceSubrange(at, with: "\"ifAccepts\":{\"short\":\"\(short)\",\"long\":\"\(short)\"},\"back\":{\"totalCents\":5680")
            }
            return try decode(text)
        }
        let cutoff = "If the class moves: free to cancel until Fri 3 PM. $62.11 is charged to your card then."
        #expect(shown(try charged(chargeAt: "2026-12-04T23:00:00.000Z", atOnce: false, short: cutoff)).terms == cutoff)
        let once = "If the class moves: too late to cancel for free. $62.11 is charged to your card right away."
        #expect(shown(try charged(chargeAt: nil, atOnce: true, short: once)).terms == once)
        #expect(shown(try charged(chargeAt: nil, atOnce: false, short: cutoff)).terms == "If the class moves: free to cancel until Fri 3 PM.")
        var two = Self.dave271
        if let at = two.range(of: "\"clashes\":[]}]}") {
            two.replaceSubrange(at, with: "\"clashes\":[]}]}" + ",{\"sessionId\":\"ses_2\",\"title\":\"Junior Development (10–14)\",\"timezone\":\"America/Los_Angeles\",\"kind\":\"group\",\"changes\":[\"time\"],\"state\":\"open\",\"old\":{\"startsAt\":\"2026-12-12T22:00:00.000Z\",\"endsAt\":\"2026-12-12T23:00:00.000Z\",\"place\":\"Fremont Tennis Center\"},\"new\":{\"startsAt\":\"2026-12-12T23:00:00.000Z\",\"endsAt\":\"2026-12-13T00:00:00.000Z\",\"place\":\"Fremont Tennis Center\"},\"bookings\":[]}")
        }
        let several = try charged(two, chargeAt: "2026-12-04T23:00:00.000Z", atOnce: false, short: cutoff)
        #expect(several.dates.count == 2 && shown(several).terms == "If the class moves: free to cancel until Fri 3 PM.")
        let camp = try charged(Self.camp(), chargeAt: "2026-12-04T23:00:00.000Z", atOnce: false, short: nil)
        #expect(shown(camp).terms?.contains("charged to your card") != true)
        let askerBase = Self.dave271.replacingOccurrences(of: "[\"answer\"]", with: "[\"retract\",\"change\",\"move_now\"]")
        let coach = try charged(askerBase, chargeAt: "2026-12-04T23:00:00.000Z", atOnce: false, short: cutoff)
        #expect(shown(coach, otherName: "Dave Kim", viewerIsCoach: true, openMine: true).terms == nil)
    }
}
