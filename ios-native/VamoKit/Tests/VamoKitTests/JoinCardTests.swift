import Foundation
import Testing
@testable import VamoKit

struct JoinCardTests {
    static let zone = TimeZone(identifier: "America/Los_Angeles") ?? .current

    static let maya21 = """
    {"requestId":"bkg_maya_nov30","version":"v_r1","requestedAt":"2026-11-30T23:10:00.000Z",
     "state":"open","endReason":null,"supersededBy":null,
     "player":{"playerId":"ply_maya","name":"Maya Chen","level":"NTRP 3.5","levelNote":"below this group's range","photoUrl":null},
     "coachName":"Alex Rivera",
     "klass":{"sessionId":"ses_nov30","title":"Adult Advanced Group","startsAt":"2026-12-01T03:00:00.000Z","endsAt":"2026-12-01T04:30:00.000Z","place":"Fremont Tennis Center","priceCents":4500,"spotsLeft":1,"capacity":8,"booked":7,"offeredHeld":0},
     "position":null,"waitingCount":0,
     "seen":{"startsAt":"2026-12-01T03:00:00.000Z","place":"Fremont Tennis Center","priceCents":4500,"cancelWindowHours":24},
     "changed":null,"changedNote":null,"acceptAllowed":true,"overLimitWouldMake":null,
     "allowed":["accept","add_to_waitlist","decline"]}
    """

    private func decode(_ text: String = maya21) throws -> JoinCard {
        try VamoJSON.decoder().decode(JoinCard.self, from: Data(text.utf8))
    }

    private func vary(state: String? = nil, endReason: String? = nil, allowed: String? = nil, spots: String? = nil, changed: String? = nil, changedNote: String? = "keep", position: String? = nil, base: String = maya21) throws -> JoinCard {
        var text = base
        if let state { text = text.replacingOccurrences(of: "\"state\":\"open\"", with: "\"state\":\"\(state)\"") }
        if let endReason { text = text.replacingOccurrences(of: "\"endReason\":null", with: "\"endReason\":\"\(endReason)\"") }
        if let allowed { text = text.replacingOccurrences(of: "\"allowed\":[\"accept\",\"add_to_waitlist\",\"decline\"]", with: "\"allowed\":\(allowed)") }
        if let spots { text = text.replacingOccurrences(of: "\"spotsLeft\":1,\"capacity\":8,\"booked\":7", with: spots) }
        if let changed { text = text.replacingOccurrences(of: "\"changed\":null", with: "\"changed\":\(changed)") }
        if let changedNote, changedNote != "keep" {
            text = text.replacingOccurrences(of: "\"changedNote\":null", with: "\"changedNote\":\"\(changedNote)\"")
        }
        if let position { text = text.replacingOccurrences(of: "\"position\":null", with: "\"position\":\(position)") }
        return try decode(text)
    }

    private func shown(_ card: JoinCard, viewerIsCoach: Bool, otherName: String? = nil, viewerPlayerId: String? = nil) -> JoinCardShown.Shown {
        JoinCardShown.shown(card: card, viewerIsCoach: viewerIsCoach, fallbackZone: Self.zone, otherName: otherName, viewerPlayerId: viewerPlayerId)
    }

    private func childCard() throws -> JoinCard {
        let text = Self.maya21
            .replacingOccurrences(of: "\"playerId\":\"ply_maya\",\"name\":\"Maya Chen\"", with: "\"playerId\":\"ply_noah\",\"name\":\"Noah Kim\"")
        return try decode(text)
    }

    @Test func the21CardDecodesEveryJoinField() throws {
        let card = try decode()
        #expect(card.requestId == "bkg_maya_nov30" && card.version == "v_r1" && card.state == "open")
        #expect(card.player.name == "Maya Chen" && card.player.level == "NTRP 3.5")
        #expect(card.coachName == "Alex Rivera" && card.klass.title == "Adult Advanced Group")
        #expect(card.klass.priceCents == 4500 && card.klass.spotsLeft == 1 && card.klass.capacity == 8)
        #expect(card.acceptAllowed && card.allowed == ["accept", "add_to_waitlist", "decline"])
        #expect(card.changed == nil && card.changedNote == nil && card.position == nil)
    }

    @Test func joinCardsTolerateMissingFields() throws {
        let card = try decode("{\"requestId\":\"r\",\"requestedAt\":\"2026-11-30T23:10:00.000Z\",\"player\":{\"name\":\"M\"},\"klass\":{\"sessionId\":\"s\",\"title\":\"t\",\"startsAt\":\"2026-12-01T03:00:00.000Z\",\"endsAt\":\"2026-12-01T04:30:00.000Z\",\"priceCents\":4500,\"capacity\":8,\"booked\":7}}")
        #expect(card.version == "" && card.state == "" && card.coachName == "")
        #expect(card.player.level == nil && card.klass.place == nil && card.klass.spotsLeft == nil)
        #expect(!card.acceptAllowed && card.allowed.isEmpty && card.position == nil && card.changed == nil)
    }

    @Test func coachSeesRowsAndThreeButtonsWithRoom() throws {
        let shown = self.shown(try decode(), viewerIsCoach: true)
        #expect(shown.side == .coach && shown.band == "Maya asks to join")
        #expect(shown.title == "Adult Advanced Group")
        #expect(shown.dayTime == "Mon, Nov 30 · 7–8:30 PM")
        #expect(shown.level == "NTRP 3.5 · below this group's range")
        #expect(shown.place == "Fremont Tennis Center" && shown.price == "$45")
        #expect(shown.spots == "1 of 8 spots left.")
        #expect(shown.answer == nil && shown.buttons.map(\.label) == ["Accept", "Add to waitlist", "Decline"])
        #expect(shown.buttons[0].style == "primary" && shown.buttons[1].style == "outline")
    }

    @Test func fullSwapsTheFirstTwoButtons() throws {
        let card = try vary(allowed: "[\"accept\",\"add_to_waitlist\",\"decline\"]", spots: "\"spotsLeft\":0,\"capacity\":8,\"booked\":8")
        let shown = self.shown(card, viewerIsCoach: true)
        #expect(shown.spots == "Full · 8 of 8 booked.")
        #expect(shown.buttons.map(\.label) == ["Add to waitlist", "Accept", "Decline"])
        #expect(shown.buttons[0].style == "primary" && shown.buttons[1].style == "outline")
    }

    @Test func changedShowsOldAndNewWithoutAccept() throws {
        let card = try vary(allowed: "[\"add_to_waitlist\",\"decline\"]", changed: "[{\"field\":\"price\",\"old\":4500,\"new\":6500}]", changedNote: "It now costs $65, not $45.")
        let shown = self.shown(card, viewerIsCoach: true)
        #expect(shown.changedRows == [JoinChangedRow(field: "price", old: "$45", new: "$65")])
        #expect(shown.note == "Changed after Maya asked. It now costs $65, not $45. You can accept once Maya asks again.")
        #expect(shown.spots == nil && shown.buttons.map(\.label) == ["Add to waitlist", "Decline"])
    }

    @Test func changedTimeAndPlaceRowsSkipsTerms() throws {
        let card = try vary(changed: "[{\"field\":\"time\",\"old\":\"2026-12-01T03:00:00.000Z\",\"new\":\"2026-12-02T03:00:00.000Z\"},{\"field\":\"place\",\"old\":\"Fremont\",\"new\":\"Oakland\"},{\"field\":\"terms\",\"old\":24,\"new\":48}]")
        let rows = JoinCardFormat.changedRows(card: card, timeZone: Self.zone)
        #expect(rows.count == 2)
        #expect(rows[0].field == "time" && rows[0].old == "Mon, Nov 30 · 7 PM" && rows[0].new == "Tue, Dec 1 · 7 PM")
        #expect(rows[1].field == "place" && rows[1].old == "Fremont" && rows[1].new == "Oakland")
    }

    @Test func coachEndStatesNameWhatHappened() throws {
        let accepted = self.shown(try vary(state: "accepted", allowed: "[]"), viewerIsCoach: true)
        #expect(accepted.answer == "You accepted." && accepted.answerSecond == "Maya is in and was told." && accepted.answerTone == "yes")
        let waitlisted = self.shown(try vary(state: "waitlisted", allowed: "[]", position: "1"), viewerIsCoach: true)
        #expect(waitlisted.answer == "Maya is #1 on the waitlist and was told." && waitlisted.answerSecond == nil && waitlisted.answerTone == "wait")
        let declined = self.shown(try vary(state: "declined", allowed: "[]"), viewerIsCoach: true)
        #expect(declined.answer == "You declined. Maya was told." && declined.answerSecond == nil && declined.answerTone == "no")
        let withdrawn = self.shown(try vary(state: "withdrawn", allowed: "[]"), viewerIsCoach: true)
        #expect(withdrawn.answer == "Maya took the request back." && withdrawn.answerTone == "off")
        let invited = self.shown(try vary(state: "superseded", endReason: "invite_sent", allowed: "[]"), viewerIsCoach: true)
        #expect(invited.answer == "You sent Maya an invite for this class." && invited.answerTone == "yes")
        let started = self.shown(try vary(state: "ended", endReason: "started", allowed: "[]"), viewerIsCoach: true)
        #expect(started.answer == "This class has started." && started.answerSecond == "Nothing was booked or charged.")
        let blocked = self.shown(try vary(state: "ended", endReason: "blocked", allowed: "[]"), viewerIsCoach: true)
        #expect(blocked.answer == "This request is closed." && blocked.answerSecond == "Nothing was booked.")
        let again = self.shown(try vary(state: "superseded", allowed: "[]"), viewerIsCoach: true)
        #expect(again.answer == "Maya looked at the change and asked again.")
    }

    @Test func familyWaitsWithTakeItBack() throws {
        let card = try vary(allowed: "[\"take_back\"]")
        let shown = self.shown(card, viewerIsCoach: false)
        #expect(shown.side == .family && shown.band == "You asked to join")
        #expect(shown.spots == nil)
        #expect(shown.answer == "Waiting for Alex" && shown.answerSecond == "Nothing is charged. If Alex accepts, you owe $45." && shown.answerTone == "wait")
        #expect(shown.buttons.map(\.label) == ["Take it back"] && shown.buttons[0].style == "danger")
    }

    @Test func familyChangedReviewsOrTakesBack() throws {
        let card = try vary(allowed: "[\"take_back\",\"review\"]", changed: "[{\"field\":\"price\",\"old\":4500,\"new\":6500}]", changedNote: "It now costs $65, not $45.")
        let shown = self.shown(card, viewerIsCoach: false)
        #expect(shown.answer == "Alex changed this after you asked")
        #expect(shown.answerSecond == "It now costs $65, not $45. Nothing is booked. Look at it and ask again.")
        #expect(shown.changedRows.count == 1 && shown.buttons.map(\.label) == ["Review", "Take it back"])
    }

    @Test func familyEndStatesNameWhatHappened() throws {
        let accepted = self.shown(try vary(state: "accepted", allowed: "[]"), viewerIsCoach: false)
        #expect(accepted.answer == "Alex accepted" && accepted.answerSecond == "You’re in this class." && accepted.answerTone == "yes")
        let waitlisted = self.shown(try vary(state: "waitlisted", allowed: "[]", position: "2"), viewerIsCoach: false)
        #expect(waitlisted.answer == "You’re #2 on the waitlist, at no charge." && waitlisted.answerTone == "wait")
        let declined = self.shown(try vary(state: "declined", allowed: "[]"), viewerIsCoach: false)
        #expect(declined.answer == "Alex declined" && declined.answerSecond == "Nothing was charged." && declined.answerTone == "no")
        let back = self.shown(try vary(state: "withdrawn", allowed: "[]"), viewerIsCoach: false)
        #expect(back.answer == "You took the request back." && back.answerSecond == nil)
        let invited = self.shown(try vary(state: "superseded", endReason: "invite_sent", allowed: "[]"), viewerIsCoach: false)
        #expect(invited.answer == "Alex sent you an invite for this class" && invited.answerTone == "yes")
        let again = self.shown(try vary(state: "superseded", allowed: "[]"), viewerIsCoach: false)
        #expect(again.answer == "You asked again after it changed")
        let cancelled = self.shown(try vary(state: "ended", endReason: "cancelled", allowed: "[]"), viewerIsCoach: false)
        #expect(cancelled.answer == "This class was cancelled" && cancelled.answerSecond == "Nothing was booked or charged.")
        let blocked = self.shown(try vary(state: "ended", endReason: "blocked", allowed: "[]"), viewerIsCoach: false)
        #expect(blocked.answer == "This request is closed" && blocked.answerSecond == "Nothing was charged.")
    }

    @Test func moneyFormatsWholeAndCents() {
        #expect(JoinCardFormat.money(cents: 4500) == "$45")
        #expect(JoinCardFormat.money(cents: 4151) == "$41.51")
        #expect(JoinCardFormat.money(cents: 0) == "$0")
    }

    @Test func acceptAsksBeforeGoingOverTheLimit() throws {
        let card = try vary(spots: "\"spotsLeft\":0,\"capacity\":8,\"booked\":8")
        let question = JoinCardShown.acceptQuestion(card: card, fallbackZone: Self.zone)
        #expect(question.title == "Let Maya in anyway?" && question.confirm == "Let Maya in")
        #expect(question.detail == "Adult Advanced Group on Mon, Nov 30 · 7–8:30 PM is full (8 of 8). That makes 9 players, and Maya will be asked to pay $45.")
    }

    @Test func declineAsksAndNamesTheToldLine() throws {
        let question = JoinCardShown.declineQuestion(card: try decode())
        #expect(question.title == "Decline Maya’s request?")
        #expect(question.detail == "Maya is told. Nothing is booked or charged.")
    }

    @Test func answerToastsNameThePlayerAndTheMoney() throws {
        #expect(JoinCardShown.acceptToast(card: try decode()) == "Maya is in and will be asked to pay $45.")
        #expect(JoinCardShown.waitlistToast(card: try vary(position: "1")) == "Maya is #1 on the waitlist and was told. Maya gets the next spot that opens.")
        #expect(JoinCardShown.takeBackToast == "You took the request back. Nothing was charged.")
    }

    @Test func messagesCarryJoinCardsOnSystemKindOnly() throws {
        let text = """
        {"id":"m1","senderName":"Alex Rivera","body":"Ask","createdAt":"2026-12-01T20:00:00.000Z","mine":false,"kind":"system",
         "update":{"kind":"join_request","title":"Ask","join":\(Self.maya21.replacingOccurrences(of: "\n", with: " "))}}
        """
        let message = try VamoJSON.decoder().decode(ChatMessage.self, from: Data(text.utf8))
        #expect(message.joinCard?.requestId == "bkg_maya_nov30")
        let plain = try VamoJSON.decoder().decode(ChatMessage.self, from: Data(text.replacingOccurrences(of: "\"kind\":\"system\"", with: "\"kind\":\"text\"").utf8))
        #expect(plain.joinCard == nil)
    }

    @Test func itemsCarryJoinCardsAndTolerateBadOnes() throws {
        let base = "{\"id\":\"j1\",\"kind\":\"join_request\",\"title\":\"t\",\"context\":\"c\",\"detail\":\"d\",\"at\":\"2026-12-01T20:00:00.000Z\",\"state\":\"open\",\"manual\":false,\"path\":\"/todo/j1\",\"actions\":[]"
        let item = try VamoJSON.decoder().decode(TodoThread.Item.self, from: Data((base + ",\"join\":\(Self.maya21.replacingOccurrences(of: "\n", with: " "))}").utf8))
        #expect(item.join?.requestId == "bkg_maya_nov30")
        let missing = try VamoJSON.decoder().decode(TodoThread.Item.self, from: Data((base + "}").utf8))
        #expect(missing.join == nil)
        let bad = try VamoJSON.decoder().decode(TodoThread.Item.self, from: Data((base + ",\"join\":{\"requestId\":42}}").utf8))
        #expect(bad.join == nil && bad.id == "j1")
    }

    @Test func coachNamesTheChildAndTellsTheParent() throws {
        let card = try childCard()
        let waitlisted = self.shown(card, viewerIsCoach: true, otherName: "Dave Kim")
        #expect(JoinCardShown.toldName(card: card, otherName: "Dave Kim") == "Dave")
        #expect(JoinCardShown.toldName(card: card, otherName: "Noah Kim") == nil)
        #expect(waitlisted.band == "Noah asks to join")
        let waiting = self.shown(try vary(state: "waitlisted", allowed: "[]", position: "1", base: Self.maya21.replacingOccurrences(of: "\"playerId\":\"ply_maya\",\"name\":\"Maya Chen\"", with: "\"playerId\":\"ply_noah\",\"name\":\"Noah Kim\"")), viewerIsCoach: true, otherName: "Dave Kim")
        #expect(waiting.answer == "Noah is #1 on the waitlist. Dave was told.")
        let declined = self.shown(try vary(state: "declined", allowed: "[]", base: Self.maya21.replacingOccurrences(of: "\"playerId\":\"ply_maya\",\"name\":\"Maya Chen\"", with: "\"playerId\":\"ply_noah\",\"name\":\"Noah Kim\"")), viewerIsCoach: true, otherName: "Dave Kim")
        #expect(declined.answer == "You declined. Dave was told.")
        let gone = self.shown(try vary(state: "withdrawn", allowed: "[]", base: Self.maya21.replacingOccurrences(of: "\"playerId\":\"ply_maya\",\"name\":\"Maya Chen\"", with: "\"playerId\":\"ply_noah\",\"name\":\"Noah Kim\"")), viewerIsCoach: true, otherName: "Dave Kim")
        #expect(gone.answer == "Dave took the request back.")
    }

    @Test func offTheWaitlistCoversBothWaysOut() throws {
        let coachOff = self.shown(try vary(state: "withdrawn", allowed: "[]", position: "1"), viewerIsCoach: true)
        #expect(coachOff.answer == "Maya is off the waitlist.")
        let familyOff = self.shown(try vary(state: "withdrawn", allowed: "[]", position: "1"), viewerIsCoach: false)
        #expect(familyOff.answer == "You’re off the waitlist.")
        let coachRemoved = self.shown(try vary(state: "withdrawn", endReason: "removed", allowed: "[]", position: "1"), viewerIsCoach: true)
        #expect(coachRemoved.answer == "You took Maya off the waitlist. Maya was told.")
        let familyRemoved = self.shown(try vary(state: "withdrawn", endReason: "removed", allowed: "[]", position: "1"), viewerIsCoach: false)
        #expect(familyRemoved.answer == "You’re not on the waitlist any more.")
        let base = Self.maya21.replacingOccurrences(of: "\"playerId\":\"ply_maya\",\"name\":\"Maya Chen\"", with: "\"playerId\":\"ply_mia\",\"name\":\"Mia Kim\"")
        let kidRemoved = self.shown(try vary(state: "withdrawn", endReason: "removed", allowed: "[]", position: "1", base: base), viewerIsCoach: false, viewerPlayerId: "ply_dave")
        #expect(kidRemoved.answer == "Alex took Mia off the waitlist.")
        let wasOn = self.shown(try vary(state: "ended", endReason: "expired", allowed: "[]", position: "2"), viewerIsCoach: true)
        #expect(wasOn.answer == "Maya was on the waitlist.")
    }

    @Test func familyNamesTheChildInBoxesAndLevel() throws {
        let base = Self.maya21.replacingOccurrences(of: "\"playerId\":\"ply_maya\",\"name\":\"Maya Chen\"", with: "\"playerId\":\"ply_mia\",\"name\":\"Mia Kim\"")
        #expect(JoinCardShown.childName(card: try decode(base), viewerPlayerId: "ply_dave") == "Mia")
        #expect(JoinCardShown.childName(card: try decode(base), viewerPlayerId: "ply_mia") == nil)
        let accepted = self.shown(try vary(state: "accepted", allowed: "[]", base: base), viewerIsCoach: false, viewerPlayerId: "ply_dave")
        #expect(accepted.answer == "Mia is in this class." && accepted.answerSecond == nil)
        let waitlisted = self.shown(try vary(state: "waitlisted", allowed: "[]", position: "1", base: base), viewerIsCoach: false, viewerPlayerId: "ply_dave")
        #expect(waitlisted.answer == "Mia is #1 on the waitlist, at no charge.")
        let open = self.shown(try vary(allowed: "[\"take_back\"]", base: base), viewerIsCoach: false, viewerPlayerId: "ply_dave")
        #expect(open.level == "Mia · NTRP 3.5 · below this group's range")
        let selfView = self.shown(try vary(allowed: "[\"take_back\"]", base: base), viewerIsCoach: false, viewerPlayerId: "ply_mia")
        #expect(selfView.level == "NTRP 3.5 · below this group's range")
    }

    @Test func unknownEndsFallBackPerSide() throws {
        let coachUnknown = self.shown(try vary(state: "ended", endReason: "expired", allowed: "[]"), viewerIsCoach: true)
        #expect(coachUnknown.answer == "This request ended." && coachUnknown.answerSecond == "Nothing was booked or charged.")
        let familyUnknown = self.shown(try vary(state: "ended", endReason: "expired", allowed: "[]"), viewerIsCoach: false)
        #expect(familyUnknown.answer == "This request is closed" && familyUnknown.answerSecond == "Nothing was charged.")
    }

    @Test func theSpotsLineCountsWhoWaits() throws {
        let base = Self.maya21.replacingOccurrences(of: "\"waitingCount\":0", with: "\"waitingCount\":2")
        let full = self.shown(try vary(allowed: "[\"accept\",\"add_to_waitlist\",\"decline\"]", spots: "\"spotsLeft\":0,\"capacity\":8,\"booked\":8", base: base), viewerIsCoach: true)
        #expect(full.spots == "Full · 8 of 8 booked. 2 waiting.")
    }

    @Test func declineAndToastsTellTheParentForAChild() throws {
        let card = try childCard()
        let question = JoinCardShown.declineQuestion(card: card, toldName: "Dave")
        #expect(question.title == "Decline Dave’s request?")
        #expect(question.detail == "Dave is told. Nothing is booked or charged.")
        #expect(JoinCardShown.acceptToast(card: card, toldName: "Dave") == "Noah is in and Dave will be asked to pay $45.")
        #expect(JoinCardShown.waitlistToast(card: try vary(position: "1", base: Self.maya21.replacingOccurrences(of: "\"playerId\":\"ply_maya\",\"name\":\"Maya Chen\"", with: "\"playerId\":\"ply_noah\",\"name\":\"Noah Kim\"")), toldName: "Dave") == "Noah is #1 on the waitlist. Dave was told. Noah gets the next spot that opens.")
    }

    @Test func levelNoteReadsAsNeeds() {
        #expect(JoinCardFormat.levelLine(level: "NTRP 3.5", note: "4.5–6") == "NTRP 3.5 · needs 4.5–6")
        #expect(JoinCardFormat.levelLine(level: "NTRP 3.5", note: "below this group's range") == "NTRP 3.5 · below this group's range")
        #expect(JoinCardFormat.levelLine(level: "NTRP 3.5", note: nil) == "NTRP 3.5")
        #expect(JoinCardFormat.levelLine(level: nil, note: nil) == nil)
    }
}
