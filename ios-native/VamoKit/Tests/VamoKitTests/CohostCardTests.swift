import Foundation
import Testing
@testable import VamoKit

struct CohostCardTests {
    private static let zone = TimeZone(identifier: "America/Los_Angeles")!

    private func card(_ extra: String = "", state: String = "open", canAnswer: Bool = true, side: String? = nil, kind: String = "match") throws -> CohostCard {
        let sidePair = side.map { #","side":"\#($0)""# } ?? ""
        return try VamoJSON.decoder().decode(CohostCard.self, from: Data("""
        {"hostId":"host_1","eventId":"evt_1","title":"Winter Doubles Clinic","kind":"\(kind)",
        "days":[{"startsAt":"2026-12-20T09:00:00-08:00","endsAt":"2026-12-20T12:00:00-08:00"}],
        "timezone":"America/Los_Angeles","place":"Mission Hills Park",
        "inviter":{"userId":"usr_maria","name":"Maria Lopez","photoUrl":null},
        "invitee":{"userId":"usr_alex","name":"Alex Rivera","photoUrl":null},
        "powersText":"As a co-host you can see entries.","powersShort":"See sign-ups, take attendance and message everyone",
        "state":"\(state)","canAnswer":\(canAnswer ? "true" : "false")\(sidePair),"path":"/hosts/invites/host_1"\(extra)}
        """.utf8))
    }

    private func shown(_ card: CohostCard, reader: String?) -> CohostCardShown.Shown {
        CohostCardShown.shown(card: card, readerUserId: reader, fallbackZone: Self.zone)
    }

    @Test func theCardDecodesWithItsPeopleAndDays() throws {
        let card = try card()
        #expect(card.inviter.userId == "usr_maria" && card.invitee.userId == "usr_alex")
        #expect(card.days.count == 1 && card.powersShort != nil && card.path == "/hosts/invites/host_1")
        let bare = try VamoJSON.decoder().decode(CohostCard.self, from: Data("{}".utf8))
        #expect(bare.state == "" && bare.days.isEmpty && bare.powersShort == nil)
    }

    @Test func theOpenCardNeedsAnAnswerOnTheLeftAndWaitsOnTheRight() throws {
        let invitee = shown(try card(), reader: "usr_alex")
        #expect(invitee.band == "Maria invites you" && invitee.answer == "Your answer is needed")
        #expect(invitee.buttons == [CohostCardShown.Button(id: "view", label: "View invite", style: "primary")])
        #expect(invitee.title == "Co-host Winter Doubles Clinic" && invitee.kindLabel == "Tournament")
        #expect(invitee.dateLine == "Sun, Dec 20 · 9 AM–noon" && invitee.cohost == "See sign-ups, take attendance and message everyone")
        let inviter = shown(try card(), reader: "usr_maria")
        #expect(inviter.band == "You sent an invitation" && inviter.answer == "Waiting for Alex")
        #expect(inviter.buttons.count == 1 && inviter.buttons[0].id == "view")
    }

    @Test func everyStateReadsBothSides() throws {
        let waitingInvitee = shown(try card(state: "waiting"), reader: "usr_alex")
        #expect(waitingInvitee.answer == "You accepted" && waitingInvitee.answerSecond == "Maria has to approve before you can help run it.")
        #expect(waitingInvitee.buttons.isEmpty)
        let waitingInviter = shown(try card(state: "waiting"), reader: "usr_maria")
        #expect(waitingInviter.answer == "Alex accepted" && waitingInviter.answerSecond == "Tap Allow to give access.")
        #expect(waitingInviter.buttons == [CohostCardShown.Button(id: "viewRequest", label: "View request", style: "primary")])
        let acceptedInvitee = shown(try card(state: "accepted"), reader: "usr_alex")
        #expect(acceptedInvitee.answer == "You accepted" && acceptedInvitee.answerSecond == "You’re a co-host." && acceptedInvitee.answerTone == "yes")
        #expect(acceptedInvitee.buttons == [CohostCardShown.Button(id: "manage", label: "Manage", style: "primary")])
        let acceptedInviter = shown(try card(state: "accepted"), reader: "usr_maria")
        #expect(acceptedInviter.answer == "Alex accepted" && acceptedInviter.answerSecond == "Alex is a co-host.")
        #expect(acceptedInviter.buttons.count == 1 && acceptedInviter.buttons[0].id == "manage")
        let declinedInvitee = shown(try card(state: "declined", canAnswer: false), reader: "usr_alex")
        #expect(declinedInvitee.answer == "You declined" && declinedInvitee.buttons.isEmpty)
        let declinedInviter = shown(try card(state: "declined", canAnswer: false), reader: "usr_maria")
        #expect(declinedInviter.answer == "Alex declined")
        let backInvitee = shown(try card(state: "withdrawn", canAnswer: false), reader: "usr_alex")
        #expect(backInvitee.answer == "Maria took back this invitation")
        let backInviter = shown(try card(state: "withdrawn", canAnswer: false), reader: "usr_maria")
        #expect(backInviter.answer == "You took back this invitation")
        let deniedInvitee = shown(try card(state: "denied", canAnswer: false), reader: "usr_alex")
        #expect(deniedInvitee.answer == "Maria didn’t approve this" && deniedInvitee.buttons.isEmpty)
        let deniedInviter = shown(try card(state: "denied", canAnswer: false), reader: "usr_maria")
        #expect(deniedInviter.answer == "You didn’t approve this")
        let offInvitee = shown(try card(state: "taken_off", canAnswer: false), reader: "usr_alex")
        #expect(offInvitee.answer == "Maria took you off as co-host" && offInvitee.buttons.isEmpty)
        let offInviter = shown(try card(state: "taken_off", canAnswer: false), reader: "usr_maria")
        #expect(offInviter.answer == "You took Alex off as co-host")
        let ended = shown(try card(state: "ended", canAnswer: false), reader: "usr_alex")
        #expect(ended.answer == "This invite is no longer available" && ended.buttons.isEmpty)
        let cancelled = shown(try card(state: "event_cancelled", canAnswer: false), reader: "usr_alex")
        #expect(cancelled.answer == "Winter Doubles Clinic was cancelled" && cancelled.dateLine == "" && cancelled.place == nil)
    }

    @Test func unknownStatesStayReadableWithoutButtons() throws {
        let unknown = shown(try card(state: "someday", canAnswer: false), reader: "usr_alex")
        #expect(unknown.answer == "This invite is no longer available" && unknown.buttons.isEmpty)
        #expect(CohostCardShown.side(card: try card(), readerUserId: nil) == .invited)
        #expect(CohostCardShown.side(card: try card(canAnswer: false), readerUserId: nil) == .inviter)
        #expect(CohostCardShown.side(card: try card(side: "sent"), readerUserId: "usr_alex") == .inviter)
        #expect(CohostCardShown.side(card: try card(side: "received"), readerUserId: "usr_maria") == .invited)
    }

    @Test func matchReadsTournamentAndCampReadsCamp() throws {
        #expect(shown(try card(kind: "match"), reader: "usr_alex").kindLabel == "Tournament")
        #expect(shown(try card(kind: "camp"), reader: "usr_alex").kindLabel == "Camp")
        #expect(shown(try card(kind: "camp"), reader: "usr_alex").title == "Co-host Winter Doubles Clinic")
    }

    private struct ServerAnswers: Decodable {
        struct Cohost: Decodable { let received: JSONValue; let sent: JSONValue }
        struct Lesson: Decodable { let coach: JSONValue; let family: JSONValue }
        let cohostCamp: Cohost
        let cohostTournament: Cohost
        let lessonRequest: Lesson
    }

    private func answers() throws -> ServerAnswers {
        let file = try #require(FixtureTests.fixtures.first { $0.file == "chat.updateCards.json" })
        return try FixtureTests.decode(file.data, as: ServerAnswers.self)
    }

    private func message(_ update: JSONValue) throws -> ChatMessage {
        let row = JSONValue.object([
            "id": .string("msg_1"), "senderName": .string(""), "body": .string("An update"), "createdAt": .string("2026-12-01T18:00:00Z"),
            "mine": .bool(false), "kind": .string("system"), "update": update,
        ])
        return try VamoJSON.decoder().decode(ChatMessage.self, from: JSONEncoder().encode(row))
    }

    @Test func theServersOwnAnswersDrawTheCardForATournamentAndACamp() throws {
        let all = try answers()
        for (answer, chip) in [(all.cohostTournament, "Tournament"), (all.cohostCamp, "Camp")] {
            let invited = shown(try #require(try message(answer.received).cohostInvite), reader: nil)
            #expect(invited.kindLabel == chip && invited.band == "Maria invites you" && invited.answer == "Your answer is needed")
            #expect(invited.dateLine == "Sun, Dec 20 · 9 AM–noon" && invited.cohost == "See sign-ups, take attendance and message everyone")
            let inviter = shown(try #require(try message(answer.sent).cohostInvite), reader: nil)
            #expect(inviter.kindLabel == chip && inviter.band == "You sent an invitation" && inviter.answer == "Waiting for Alex")
        }
    }

    @Test func theServersOwnAnswerForALessonRequestReachesTheChat() throws {
        let all = try answers()
        for update in [all.lessonRequest.coach, all.lessonRequest.family] {
            #expect(try message(update).lessonRequestCard?.requestId == "lrq_1")
        }
    }

    @Test func anEndedInvitationHasItsOwnWords() {
        #expect(CohostCardFormat.pageTitle == "Event invitation")
        #expect(CohostCardFormat.closed == "This invitation isn’t open any more.")
    }
}
