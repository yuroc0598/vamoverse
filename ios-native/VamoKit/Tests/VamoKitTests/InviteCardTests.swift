import Foundation
import Testing
@testable import VamoKit

struct InviteCardTests {
    static let maya16 = """
    {"inviteId":"inv_1","kind":"lesson","title":"Private lesson",
     "startsAt":"2026-12-04T03:00:00.000Z","endsAt":"2026-12-04T04:00:00.000Z","timezone":"America/Los_Angeles",
     "place":"Fremont Tennis Center","priceCents":9000,"invitedBy":"Alex Rivera","forPlayer":null,
     "answerBy":"2026-12-03T03:00:00.000Z","state":"waiting","allowed":["accept","decline"],
     "bookingId":"bkg_1","registrationId":null}
    """

    static let zone = TimeZone(identifier: "America/Los_Angeles")!

    private func decode(_ text: String = maya16) throws -> InviteCard {
        try VamoJSON.decoder().decode(InviteCard.self, from: Data(text.utf8))
    }

    private func shown(_ card: InviteCard, viewerIsCoach: Bool = false, otherName: String? = "Alex Rivera") -> InviteCardShown.Shown {
        InviteCardShown.shown(card: card, viewerIsCoach: viewerIsCoach, otherName: otherName, fallbackZone: Self.zone)
    }

    private func vary(state: String? = nil, kind: String? = nil, allowed: String? = nil, answerBy: String? = "keep", base: String = maya16) throws -> InviteCard {
        var text = base
        if let state { text = text.replacingOccurrences(of: "\"state\":\"waiting\"", with: "\"state\":\"\(state)\"") }
        if let kind { text = text.replacingOccurrences(of: "\"kind\":\"lesson\"", with: "\"kind\":\"\(kind)\"") }
        if let allowed { text = text.replacingOccurrences(of: "\"allowed\":[\"accept\",\"decline\"]", with: "\"allowed\":\(allowed)") }
        if answerBy == nil { text = text.replacingOccurrences(of: "\"answerBy\":\"2026-12-03T03:00:00.000Z\",", with: "") }
        return try decode(text)
    }

    @Test func the16CardDecodesEveryInviteField() throws {
        let card = try decode()
        #expect(card.inviteId == "inv_1" && card.kind == "lesson" && card.title == "Private lesson")
        #expect(card.startsAt == VamoJSON.parseDate("2026-12-04T03:00:00.000Z"))
        #expect(card.timezone == "America/Los_Angeles" && card.place == "Fremont Tennis Center")
        #expect(card.priceCents == 9000 && card.invitedBy == "Alex Rivera" && card.forPlayer == nil)
        #expect(card.answerBy == VamoJSON.parseDate("2026-12-03T03:00:00.000Z"))
        #expect(card.state == "waiting" && card.allowed == ["accept", "decline"])
        #expect(card.bookingId == "bkg_1" && card.registrationId == nil && card.days.isEmpty)
    }

    @Test func inviteCardsTolerateMissingFields() throws {
        let card = try decode("{\"inviteId\":\"i\"}")
        #expect(card.kind == "" && card.title == "" && card.startsAt == nil && card.endsAt == nil)
        #expect(card.priceCents == 0 && card.state == "" && card.allowed.isEmpty && card.answerBy == nil)
    }

    @Test func sideComesFromAllowedThenViewerRole() throws {
        let card = try decode()
        #expect(InviteCardShown.side(card: card, viewerIsCoach: false) == .invited)
        let coach = try vary(allowed: "[\"cancel\"]")
        #expect(InviteCardShown.side(card: coach, viewerIsCoach: true) == .inviter)
        let bare = try vary(allowed: "[]")
        #expect(InviteCardShown.side(card: bare, viewerIsCoach: true) == .inviter)
        #expect(InviteCardShown.side(card: bare, viewerIsCoach: false) == .invited)
    }

    @Test func mayaSeesAnswerNeededWithAcceptAndDecline() throws {
        let shown = self.shown(try decode())
        #expect(shown.band == "Alex invites you" && shown.kindLabel == "Private")
        #expect(shown.title == "Private lesson")
        #expect(shown.dateLine == "Thu, Dec 3 · 7–8 PM")
        #expect(shown.place == "Fremont Tennis Center" && shown.price == "$90")
        #expect(shown.answer == "Your answer is needed" && shown.answerTone == nil)
        #expect(shown.answerSecond == "Answer by Wed, Dec 2 at 7 PM.")
        #expect(shown.buttons.map(\.label) == ["Accept", "Decline"])
    }

    @Test func alexSeesWaitingWithCancelInvite() throws {
        let card = try vary(allowed: "[\"cancel\"]")
        let shown = self.shown(card, viewerIsCoach: true, otherName: "Maya Chen")
        #expect(shown.band == "You sent an invitation")
        #expect(shown.answer == "Waiting for Maya" && shown.answerTone == "wait")
        #expect(shown.buttons.map(\.label) == ["Cancel invite"] && shown.buttons[0].style == "danger")
    }

    @Test func aCampHasOneViewInviteButton() throws {
        var text = Self.maya16
        text = text.replacingOccurrences(of: "\"kind\":\"lesson\",\"title\":\"Private lesson\"", with: "\"kind\":\"camp\",\"title\":\"Junior Camp\"")
        text = text.replacingOccurrences(of: "\"startsAt\":\"2026-12-04T03:00:00.000Z\",\"endsAt\":\"2026-12-04T04:00:00.000Z\"", with: "\"startsAt\":\"2026-12-28T17:00:00.000Z\",\"endsAt\":\"2026-12-30T20:00:00.000Z\"")
        text = text.replacingOccurrences(of: "\"forPlayer\":null", with: "\"forPlayer\":{\"playerId\":\"ply_leo\",\"name\":\"Leo Kim\"}")
        text = text.replacingOccurrences(of: "\"priceCents\":9000", with: "\"priceCents\":25500")
        text = text.replacingOccurrences(of: "\"answerBy\":\"2026-12-03T03:00:00.000Z\"", with: "\"answerBy\":\"2026-12-27T17:00:00.000Z\"")
        let card = try decode(text)
        let shown = self.shown(card)
        #expect(shown.kindLabel == "Camp" && shown.title == "Junior Camp · Leo")
        #expect(shown.dateLine == "Dec 28–30 · 9 AM–noon")
        #expect(shown.price == "$255")
        #expect(shown.buttons.map(\.label) == ["View invite"])
    }

    @Test func acceptedNamesTheBookingOnBothSides() throws {
        let card = try vary(state: "accepted", allowed: "[]")
        let shown = self.shown(card)
        #expect(shown.answer == "You accepted" && shown.answerSecond == "You’re booked." && shown.answerTone == "yes")
        #expect(shown.buttons.isEmpty)
        let coach = self.shown(card, viewerIsCoach: true, otherName: "Maya Chen")
        #expect(coach.answer == "Maya accepted" && coach.answerSecond == "Maya is booked.")
    }

    @Test func declinedSaysNothingWasBookedOnBothSides() throws {
        let card = try vary(state: "declined", allowed: "[]")
        let shown = self.shown(card)
        #expect(shown.answer == "You declined" && shown.answerSecond == "Nothing was booked or charged." && shown.answerTone == "no")
        #expect(shown.buttons.isEmpty)
        let coach = self.shown(card, viewerIsCoach: true, otherName: "Maya Chen")
        #expect(coach.answer == "Maya declined" && coach.answerSecond == "Nothing was booked or charged.")
    }

    @Test func expiredCancelledAndBlockedHaveTheirBoxes() throws {
        let expired = self.shown(try vary(state: "expired", allowed: "[]"))
        #expect(expired.answer == "No answer in time" && expired.answerTone == "off" && expired.buttons.isEmpty)
        let cancelled = self.shown(try vary(state: "cancelled", allowed: "[]"))
        #expect(cancelled.answer == "Alex cancelled this invite" && cancelled.answerTone == "off")
        let coach = self.shown(try vary(state: "cancelled", allowed: "[]"), viewerIsCoach: true, otherName: "Maya Chen")
        #expect(coach.answer == "You cancelled this invite")
        let blocked = self.shown(try vary(state: "blocked", allowed: "[]"))
        #expect(blocked.answer == "This invite is no longer available")
    }

    @Test func aCancelledCampKeepsOnlyBandTitleAndTheGreyBox() throws {
        let gone = self.shown(try vary(state: "event_cancelled", kind: "camp", allowed: "[]"))
        #expect(gone.answer == "Private lesson was cancelled." && gone.answerSecond == "No days remain." && gone.answerTone == "off" && gone.buttons.isEmpty)
        #expect(gone.dateLine.isEmpty && gone.place == nil && gone.price.isEmpty)
    }

    @Test func anInviteBlockedReadsUnavailableOnBothSides() throws {
        let text = Self.maya16.replacingOccurrences(of: "\"state\":\"waiting\"", with: "\"state\":\"expired\",\"endReason\":\"unavailable\"")
        let gone = self.shown(try decode(text))
        #expect(gone.answer == "This invite is no longer available" && gone.answerSecond == "Nothing was booked or charged." && gone.buttons.isEmpty)
        let coach = self.shown(try decode(text), viewerIsCoach: true, otherName: "Maya Chen")
        #expect(coach.answer == "This invite is no longer available" && coach.buttons.isEmpty)
    }

    @Test func declineAsksWithDetailAndToldLine() throws {
        let question = InviteCardShown.declineQuestion(card: try decode(), fallbackZone: Self.zone)
        #expect(question.title == "Decline this invite?")
        #expect(question.detail == "Private lesson · Thu, Dec 3 · 7–8 PM")
        #expect(question.told == "Alex is told. Nothing is charged.")
    }

    @Test func declineNamesTheChildAndTheClassSpot() throws {
        var text = Self.maya16
        text = text.replacingOccurrences(of: "\"forPlayer\":null", with: "\"forPlayer\":{\"playerId\":\"ply_leo\",\"name\":\"Leo Kim\"}")
        let child = InviteCardShown.declineQuestion(card: try decode(text), fallbackZone: Self.zone)
        #expect(child.title == "Decline Leo’s invite?")
        let group = try vary(kind: "group")
        let question = InviteCardShown.declineQuestion(card: group, fallbackZone: Self.zone)
        #expect(question.told == "Alex is told, and someone else can have the spot. Nothing is charged.")
    }

    @Test func cancelAsksWithDetailAndToldLine() throws {
        let question = InviteCardShown.cancelQuestion(card: try decode(), otherName: "Maya Chen", fallbackZone: Self.zone)
        #expect(question.title == "Cancel the invite to Maya?")
        #expect(question.detail == "Private lesson, Thu, Dec 3 · 7–8 PM. Maya hasn’t accepted, so nothing was paid. Maya is told.")
    }

    @Test func forAChildTheParentAnswersAndTheInviteNamesTheChild() throws {
        var text = Self.maya16
        text = text.replacingOccurrences(of: "\"forPlayer\":null", with: "\"forPlayer\":{\"playerId\":\"ply_leo\",\"name\":\"Leo Kim\"}")
        let waiting = self.shown(try decode(text.replacingOccurrences(of: "\"allowed\":[\"accept\",\"decline\"]", with: "\"allowed\":[\"cancel\"]")), viewerIsCoach: true, otherName: "Dave Kim")
        #expect(waiting.answer == "Waiting for Dave")
        let accepted = self.shown(try decode(text.replacingOccurrences(of: "\"state\":\"waiting\"", with: "\"state\":\"accepted\"").replacingOccurrences(of: "\"allowed\":[\"accept\",\"decline\"]", with: "\"allowed\":[]")), viewerIsCoach: true, otherName: "Dave Kim")
        #expect(accepted.answer == "Dave accepted" && accepted.answerSecond == "Leo is booked.")
        let question = InviteCardShown.cancelQuestion(card: try decode(text), otherName: "Dave Kim", fallbackZone: Self.zone)
        #expect(question.title == "Cancel the invite to Leo?")
        #expect(question.detail.hasSuffix("Dave hasn’t accepted, so nothing was paid. Dave is told."))
    }

    @Test func cancelRaceNamesAnAcceptance() throws {
        #expect(InviteCardShown.cancelRaceCopy(freshState: "accepted", waiter: "Maya", serverMessage: "Closed.") == "Maya just accepted. The invite wasn’t cancelled.")
        #expect(InviteCardShown.cancelRaceCopy(freshState: "cancelled", waiter: "Maya", serverMessage: "Closed.") == "Closed.")
    }

    @Test func kindLabelsAndPricesMatchTheMock() throws {
        #expect(InviteCardFormat.kindLabel(kind: "lesson") == "Private")
        #expect(InviteCardFormat.kindLabel(kind: "group") == "Group lesson")
        #expect(InviteCardFormat.kindLabel(kind: "hitting") == "Hitting")
        #expect(InviteCardFormat.kindLabel(kind: "camp") == "Camp")
        #expect(InviteCardFormat.kindLabel(kind: "tournament") == "Tournament")
        #expect(InviteCardFormat.price(cents: 9000) == "$90")
        #expect(InviteCardFormat.price(cents: 25500) == "$255")
        #expect(InviteCardFormat.price(cents: 0) == "")
    }

    @Test func acceptRefusalsRouteToBookingPageWaitlistOrNotice() throws {
        let method = APIError(code: "invalid_input", message: "Choose how you’ll pay.", status: 400, details: nil)
        #expect(InviteCardShown.acceptFail(method) == .notice)
        let required = APIError(code: "invalid_input", message: "Choose how you’ll pay.", status: 400, details: .object(["reason": .string("method_required")]))
        #expect(InviteCardShown.acceptFail(required) == .bookingPage)
        let full = APIError(code: "conflict", message: "Filled.", status: 409, details: .object(["reason": .string("session_full")]))
        #expect(InviteCardShown.acceptFail(full) == .filledSheet)
    }

    @Test func aPaidInviteAsksHowToPayBeforeItIsAccepted() {
        #expect(InviteCardShown.acceptWay(priceCents: 0, dates: 1) == .free)
        #expect(InviteCardShown.acceptWay(priceCents: 0, dates: 4) == .free)
        #expect(InviteCardShown.acceptWay(priceCents: 5500, dates: 0) == .paySheet)
        #expect(InviteCardShown.acceptWay(priceCents: 5500, dates: 1) == .paySheet)
        #expect(InviteCardShown.acceptWay(priceCents: 5500, dates: 4) == .bookingPage)
    }

    @Test func aChatMessageCarriesTheVerbatimInvite() throws {
        let wire = """
        {"id":"m1","senderName":"Alex Rivera","body":"Invite","createdAt":"2026-12-01T20:00:00.000Z","mine":false,"kind":"system",
         "update":{"kind":"invite","title":"Invite","action":null,"secondAction":null,"invite":\(Self.maya16)}}
        """
        let message = try VamoJSON.decoder().decode(ChatMessage.self, from: Data(wire.utf8))
        #expect(message.updateKind == "invite" && message.inviteCard?.inviteId == "inv_1")
        #expect(message.inviteCard?.state == "waiting" && message.moveCard == nil)
    }

    @Test func threadItemCarriesInviteBesideChange() throws {
        let wire = """
        {"id":"i1","kind":"invite","title":"Private lesson","context":"9 AM","detail":"","at":"2026-12-01T20:00:00.000Z",
         "state":"open","manual":false,"path":"/todo/i1","actions":[],"invite":\(Self.maya16)}
        """
        let item = try VamoJSON.decoder().decode(TodoThread.Item.self, from: Data(wire.utf8))
        #expect(item.invite?.inviteId == "inv_1" && item.change == nil)
    }
}
