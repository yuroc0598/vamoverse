import Foundation
import Testing
@testable import VamoKit

struct LessonCardTests {
    static let maya291 = """
    {"requestId":"lr_1","version":"v_l1","requestedAt":"2026-11-30T23:10:00.000Z",
     "state":"open","endReason":null,"answeredBy":null,"answeredRef":null,
     "coach":{"providerId":"prv_alex","name":"Alex Rivera"},
     "askedBy":{"userId":"usr_maya","name":"Maya Chen"},
     "player":{"playerId":"ply_maya","name":"Maya Chen","level":"NTRP 3.5","photoUrl":null,"forChild":null},
     "kind":"private","lengthMinutes":60,"priceCents":9000,
     "position":null,"invite":null,"answeredBooking":null,
     "allowed":["pick_time","add_to_waitlist","decline"]}
    """

    static let zone = TimeZone(identifier: "America/Los_Angeles")!

    private func decode(_ text: String = maya291) throws -> LessonCard {
        try VamoJSON.decoder().decode(LessonCard.self, from: Data(text.utf8))
    }

    private func shown(_ card: LessonCard, viewerIsCoach: Bool) -> LessonCardShown.Shown {
        LessonCardShown.shown(card: card, viewerIsCoach: viewerIsCoach, timeZone: Self.zone)
    }

    @Test func removeAsksAndNamesTheToldLine() throws {
        let text = Self.maya291
            .replacingOccurrences(of: "\"askedBy\":{\"userId\":\"usr_maya\",\"name\":\"Maya Chen\"}", with: "\"askedBy\":{\"userId\":\"usr_dave\",\"name\":\"Dave Kim\"}")
            .replacingOccurrences(of: "\"forChild\":null", with: "\"forChild\":\"Noah Kim\"")
        let question = LessonCardShown.removeQuestion(card: try decode(text))
        #expect(question.title == "Remove Noah from the waitlist?")
        #expect(question.detail == "Dave is told. Nothing is booked or charged.")
        #expect(question.options.map(\.label) == ["Remove", "Back"])
    }

    @Test func the291CardDecodesEveryField() throws {
        let card = try decode()
        #expect(card.requestId == "lr_1" && card.version == "v_l1" && card.state == "open")
        #expect(card.coach.name == "Alex Rivera" && card.askedBy?.name == "Maya Chen")
        #expect(card.player.level == "NTRP 3.5" && card.player.forChild == nil)
        #expect(card.kind == "private" && card.lengthMinutes == 60 && card.priceCents == 9000)
        #expect(card.allowed == ["pick_time", "add_to_waitlist", "decline"])
    }

    @Test func missingOptionalsFallBackToEmpty() throws {
        let text = Self.maya291
            .replacingOccurrences(of: "\"askedBy\":{\"userId\":\"usr_maya\",\"name\":\"Maya Chen\"},", with: "")
            .replacingOccurrences(of: ",\"position\":null", with: "")
            .replacingOccurrences(of: "\"allowed\":[\"pick_time\",\"add_to_waitlist\",\"decline\"]", with: "\"allowed\":null")
        let card = try decode(text)
        #expect(card.askedBy == nil && card.position == nil && card.allowed == [])
    }

    @Test func aCardWithoutAPriceDecodesToZero() throws {
        let text = Self.maya291.replacingOccurrences(of: ",\"priceCents\":9000", with: "")
        #expect(try decode(text).priceCents == 0)
    }

    @Test func bookedReadsAsAcceptedOrInvitedByAnsweredBy() throws {
        let booking = Self.maya291
            .replacingOccurrences(of: "\"state\":\"open\"", with: "\"state\":\"booked\"")
            .replacingOccurrences(of: "\"answeredBy\":null", with: "\"answeredBy\":\"booking\"")
            .replacingOccurrences(of: "\"answeredBooking\":null", with: "\"answeredBooking\":{\"bookingId\":\"b_1\",\"startsAt\":\"2026-12-10T02:00:00.000Z\",\"endsAt\":\"2026-12-10T03:00:00.000Z\",\"timezone\":\"America/New_York\"}")
            .replacingOccurrences(of: "\"allowed\":[\"pick_time\",\"add_to_waitlist\",\"decline\"]", with: "\"allowed\":[]")
        let booked = try shown(decode(booking), viewerIsCoach: false)
        #expect(booked.answer == "You’re booked for Wed, Dec 9 · 9–10 PM")
        let invite = Self.maya291
            .replacingOccurrences(of: "\"state\":\"open\"", with: "\"state\":\"booked\"")
            .replacingOccurrences(of: "\"answeredBy\":null", with: "\"answeredBy\":\"invite\"")
            .replacingOccurrences(of: "\"invite\":null", with: "\"invite\":{\"bookingId\":\"b_2\",\"startsAt\":\"2026-12-10T02:00:00.000Z\",\"endsAt\":\"2026-12-10T03:00:00.000Z\",\"timezone\":\"America/New_York\"}")
            .replacingOccurrences(of: "\"allowed\":[\"pick_time\",\"add_to_waitlist\",\"decline\"]", with: "\"allowed\":[]")
        let sent = try shown(decode(invite), viewerIsCoach: false)
        #expect(sent.answer == "Alex sent you an invite for Wed, Dec 9 · 9–10 PM")
    }

    @Test func theCoachReadsTheAskWithThreeButtons() throws {
        let shown = try shown(decode(), viewerIsCoach: true)
        #expect(shown.band == "Maya asks for a private lesson")
        #expect(shown.title == "Private lesson")
        #expect(shown.length == "60 min · you pick the time")
        #expect(shown.level == "NTRP 3.5")
        #expect(shown.price == "$90")
        #expect(shown.buttons.map(\.label) == ["Pick a time", "Add to waitlist", "Decline"])
    }

    @Test func theCoachReadsTheWaitlistPlaceWithPickAndRemove() throws {
        let text = Self.maya291
            .replacingOccurrences(of: "\"state\":\"open\"", with: "\"state\":\"waitlisted\"")
            .replacingOccurrences(of: "\"position\":null", with: "\"position\":1")
            .replacingOccurrences(of: "[\"pick_time\",\"add_to_waitlist\",\"decline\"]", with: "[\"pick_time\",\"remove\"]")
        let shown = try shown(decode(text), viewerIsCoach: true)
        #expect(shown.note == "Maya is #1 on your waitlist.")
        #expect(shown.buttons.map(\.label) == ["Pick a time", "Remove from waitlist"])
    }

    @Test func theCoachReadsTheInviteWithItsDay() throws {
        let text = Self.maya291
            .replacingOccurrences(of: "\"state\":\"open\"", with: "\"state\":\"answered\"")
            .replacingOccurrences(of: "\"invite\":null", with: "\"invite\":{\"bookingId\":\"bkg_1\",\"startsAt\":\"2026-12-11T04:00:00.000Z\",\"endsAt\":\"2026-12-11T05:00:00.000Z\",\"place\":\"Fremont Tennis Center\"}")
            .replacingOccurrences(of: "[\"pick_time\",\"add_to_waitlist\",\"decline\"]", with: "[]")
        let shown = try shown(decode(text), viewerIsCoach: true)
        #expect(shown.answer == "You sent Maya an invite for Thu, Dec 10 · 8–9 PM.")
        #expect(shown.answerSecond == nil)
        #expect(shown.buttons.isEmpty)
    }

    @Test func theCoachEndsStayOnOneLine() throws {
        let declined = try shown(decode(Self.maya291.replacingOccurrences(of: "\"state\":\"open\"", with: "\"state\":\"declined\"")), viewerIsCoach: true)
        #expect(declined.answer == "You declined. Maya was told.")
        let removed = try shown(decode(Self.maya291.replacingOccurrences(of: "\"state\":\"open\"", with: "\"state\":\"removed\"")), viewerIsCoach: true)
        #expect(removed.answer == "You took Maya off the waitlist. Maya was told.")
        let gone = try shown(decode(Self.maya291.replacingOccurrences(of: "\"state\":\"open\"", with: "\"state\":\"withdrawn\"")), viewerIsCoach: true)
        #expect(gone.answer == "Maya took this request back.")
    }

    @Test func theFamilyWaitsWithTakeItBack() throws {
        let text = Self.maya291.replacingOccurrences(of: "[\"pick_time\",\"add_to_waitlist\",\"decline\"]", with: "[\"take_back\"]")
        let shown = try shown(decode(text), viewerIsCoach: false)
        #expect(shown.band == "You asked for a private lesson")
        #expect(shown.length == "60 min · Alex picks the time")
        #expect(shown.answer == "Waiting for Alex")
        #expect(shown.answerSecond == "Nothing is booked or charged.")
        #expect(shown.buttons.map(\.id) == ["take_back"])
    }

    @Test func theFamilyReadsWaitlistInviteDeclineAndOff() throws {
        var text = Self.maya291
            .replacingOccurrences(of: "\"state\":\"open\"", with: "\"state\":\"waitlisted\"")
            .replacingOccurrences(of: "\"position\":null", with: "\"position\":1")
        var view = try shown(decode(text), viewerIsCoach: false)
        #expect(view.answer == "You’re #1 on Alex’s waitlist")
        text = Self.maya291
            .replacingOccurrences(of: "\"state\":\"open\"", with: "\"state\":\"answered\"")
            .replacingOccurrences(of: "\"invite\":null", with: "\"invite\":{\"bookingId\":\"bkg_1\",\"startsAt\":\"2026-12-11T04:00:00.000Z\",\"endsAt\":\"2026-12-11T05:00:00.000Z\",\"place\":\"Fremont Tennis Center\"}")
        view = try shown(decode(text), viewerIsCoach: false)
        #expect(view.answer == "Alex sent you an invite for Thu, Dec 10 · 8–9 PM")
        text = Self.maya291.replacingOccurrences(of: "\"state\":\"open\"", with: "\"state\":\"declined\"")
        view = try shown(decode(text), viewerIsCoach: false)
        #expect(view.answer == "Alex declined" && view.answerSecond == "Nothing was charged.")
        text = Self.maya291.replacingOccurrences(of: "\"state\":\"open\"", with: "\"state\":\"removed\"")
        view = try shown(decode(text), viewerIsCoach: false)
        #expect(view.answer == "Alex took you off the waitlist")
    }

    @Test func aChildIsNamedOnBothSides() throws {
        let text = Self.maya291
            .replacingOccurrences(of: "\"askedBy\":{\"userId\":\"usr_maya\",\"name\":\"Maya Chen\"}", with: "\"askedBy\":{\"userId\":\"usr_dave\",\"name\":\"Dave Kim\"}")
            .replacingOccurrences(of: "\"player\":{\"playerId\":\"ply_maya\",\"name\":\"Maya Chen\",\"level\":\"NTRP 3.5\",\"photoUrl\":null,\"forChild\":null}", with: "\"player\":{\"playerId\":\"ply_noah\",\"name\":\"Noah Kim\",\"level\":\"UTR 4.5\",\"photoUrl\":null,\"forChild\":\"Noah Kim\"}")
        let card = try decode(text)
        let coach = shown(card, viewerIsCoach: true)
        #expect(coach.band == "Dave asks for a private lesson")
        #expect(coach.level == "Noah · UTR 4.5")
        #expect(LessonCardFormat.todoLine(card: card) == "Noah · 60 min")
        #expect(LessonCardShown.waitlistToast(card: card) == "Noah is on your waitlist. Dave was told. Pick a time when you have one.")
    }

    @Test func hittingAsksToHit() throws {
        let text = Self.maya291
            .replacingOccurrences(of: "\"kind\":\"private\"", with: "\"kind\":\"hitting\"")
            .replacingOccurrences(of: "\"lengthMinutes\":60", with: "\"lengthMinutes\":90")
            .replacingOccurrences(of: "\"priceCents\":9000", with: "\"priceCents\":6000")
        let card = try decode(text)
        let coach = shown(card, viewerIsCoach: true)
        #expect(coach.band == "Maya asks to hit" && coach.title == "Paid hitting")
        #expect(coach.length == "90 min · you pick the time" && coach.price == "$60")
        let family = shown(card, viewerIsCoach: false)
        #expect(family.band == "You asked to hit")
    }

    @Test func theDeclineQuestionOffersTheWaitlist() throws {
        let question = try LessonCardShown.declineQuestion(card: decode())
        #expect(question.title == "Decline Maya’s request?")
        #expect(question.detail.hasPrefix("Maya is told. Nothing is booked or charged."))
        #expect(question.options.map(\.label) == ["Decline", "Add to waitlist", "Back"])
    }

    @Test func theWaitlistToastTellsAndPrompts() throws {
        let toast = try LessonCardShown.waitlistToast(card: decode())
        #expect(toast == "Maya is on your waitlist and was told. Pick a time when you have one.")
    }

    @Test func moneyAndDayReadAsInTheMock() throws {
        #expect(JoinCardFormat.money(cents: 9000) == "$90")
        let day = LessonCardFormat.inviteDay(
            startsAt: Date(timeIntervalSince1970: 1796961600),
            endsAt: Date(timeIntervalSince1970: 1796965200),
            timeZone: Self.zone)
        #expect(day == "Thu, Dec 10 · 8–9 PM")
    }

    @Test func aChatMessageCarriesTheLessonCard() throws {
        let wire = """
        {"id":"m1","senderName":"Maya Chen","body":"Ask","createdAt":"2026-12-01T20:00:00.000Z","mine":false,"kind":"system",
         "update":{"kind":"lesson_request","title":"Lesson","action":null,"secondAction":null,"lessonRequest":\(Self.maya291)}}
        """
        let message = try VamoJSON.decoder().decode(ChatMessage.self, from: Data(wire.utf8))
        #expect(message.lessonRequestCard?.requestId == "lr_1")
    }

    @Test func aTodoItemCarriesTheLessonCardAndDropsABadOne() throws {
        let base = "{\"id\":\"t1\",\"kind\":\"answer\",\"title\":\"Maya Chen wants a private lesson\",\"context\":\"c\",\"detail\":\"d\",\"at\":\"2026-12-01T20:00:00.000Z\",\"state\":\"open\",\"manual\":false,\"path\":\"/todo/t1\",\"actions\":[]"
        let item = try VamoJSON.decoder().decode(TodoThread.Item.self, from: Data((base + ",\"lessonRequest\":\(Self.maya291.replacingOccurrences(of: "\n", with: " "))}").utf8))
        #expect(item.lessonRequest?.requestId == "lr_1")
        let bad = try VamoJSON.decoder().decode(TodoThread.Item.self, from: Data((base + ",\"lessonRequest\":{\"requestId\":\"lr_x\"}}").utf8))
        #expect(bad.lessonRequest == nil)
    }

    @Test func theCoachReadsExpiredAndBlockedOnOneLine() throws {
        let expired = try shown(decode(Self.maya291.replacingOccurrences(of: "\"state\":\"open\"", with: "\"state\":\"expired\"")), viewerIsCoach: true)
        #expect(expired.answer == "This request expired. Nothing was booked or charged.")
        #expect(expired.answerSecond == nil)
        let blocked = try shown(decode(Self.maya291.replacingOccurrences(of: "\"endReason\":null", with: "\"endReason\":\"blocked\"").replacingOccurrences(of: "\"state\":\"open\"", with: "\"state\":\"ended\"")), viewerIsCoach: true)
        #expect(blocked.answer == "This request is closed. Nothing was booked.")
    }

    @Test func theFamilyReadsUnknownEndsAsClosed() throws {
        let expired = try shown(decode(Self.maya291.replacingOccurrences(of: "\"state\":\"open\"", with: "\"state\":\"expired\"")), viewerIsCoach: false)
        #expect(expired.answer == "This request is closed")
        #expect(expired.answerSecond == "Nothing was charged.")
        let blocked = try shown(decode(Self.maya291.replacingOccurrences(of: "\"endReason\":null", with: "\"endReason\":\"blocked\"").replacingOccurrences(of: "\"state\":\"open\"", with: "\"state\":\"ended\"")), viewerIsCoach: false)
        #expect(blocked.answer == "This request is closed")
        #expect(blocked.answerSecond == "Nothing was charged.")
    }

    @Test func theChildInviteUsesAColonAndTheParentGetsIt() throws {
        let text = Self.maya291
            .replacingOccurrences(of: "\"askedBy\":{\"userId\":\"usr_maya\",\"name\":\"Maya Chen\"}", with: "\"askedBy\":{\"userId\":\"usr_dave\",\"name\":\"Dave Kim\"}")
            .replacingOccurrences(of: "\"player\":{\"playerId\":\"ply_maya\",\"name\":\"Maya Chen\",\"level\":\"NTRP 3.5\",\"photoUrl\":null,\"forChild\":null}", with: "\"player\":{\"playerId\":\"ply_noah\",\"name\":\"Noah Kim\",\"level\":\"UTR 4.5\",\"photoUrl\":null,\"forChild\":\"Noah Kim\"}")
            .replacingOccurrences(of: "\"state\":\"open\"", with: "\"state\":\"answered\"")
            .replacingOccurrences(of: "\"invite\":null", with: "\"invite\":{\"bookingId\":\"bkg_1\",\"startsAt\":\"2026-12-11T04:00:00.000Z\",\"endsAt\":\"2026-12-11T05:00:00.000Z\",\"place\":\"Fremont Tennis Center\"}")
        let coach = try shown(decode(text), viewerIsCoach: true)
        #expect(coach.answer == "You sent Dave an invite for Noah: Thu, Dec 10 · 8–9 PM.")
        #expect(coach.answerSecond == nil)
        let waiting = Self.maya291
            .replacingOccurrences(of: "\"player\":{\"playerId\":\"ply_maya\",\"name\":\"Maya Chen\",\"level\":\"NTRP 3.5\",\"photoUrl\":null,\"forChild\":null}", with: "\"player\":{\"playerId\":\"ply_noah\",\"name\":\"Noah Kim\",\"level\":\"UTR 4.5\",\"photoUrl\":null,\"forChild\":\"Noah Kim\"}")
            .replacingOccurrences(of: "\"state\":\"open\"", with: "\"state\":\"waitlisted\"")
            .replacingOccurrences(of: "\"position\":null", with: "\"position\":1")
        let family = try shown(decode(waiting), viewerIsCoach: false)
        #expect(family.answer == "Noah is #1 on Alex’s waitlist")
        #expect(family.answerSecond == "When Alex picks a time, you get an invite.")
    }
}
