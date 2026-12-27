import Foundation
import Testing
@testable import VamoKit

struct CardSideTests {
    private func join(_ text: String) throws -> JoinCard {
        try VamoJSON.decoder().decode(JoinCard.self, from: Data(text.utf8))
    }

    private func lesson(_ text: String) throws -> LessonCard {
        try VamoJSON.decoder().decode(LessonCard.self, from: Data(text.utf8))
    }

    private func move(_ text: String) throws -> MoveCard {
        try VamoJSON.decoder().decode(MoveCard.self, from: Data(text.utf8))
    }

    private func invite(_ text: String) throws -> InviteCard {
        try VamoJSON.decoder().decode(InviteCard.self, from: Data(text.utf8))
    }

    @Test func alexAskingInSamsClassReadsTheFamilySide() throws {
        let text = JoinCardTests.maya21
            .replacingOccurrences(of: "\"playerId\":\"ply_maya\",\"name\":\"Maya Chen\"", with: "\"playerId\":\"ply_alex\",\"name\":\"Alex Rivera\"")
            .replacingOccurrences(of: "\"coachName\":\"Alex Rivera\"", with: "\"coachName\":\"Sam Lee\"")
            .replacingOccurrences(of: "[\"accept\",\"add_to_waitlist\",\"decline\"]", with: "[\"take_back\"]")
        let card = try join(text)
        let asker = CardSide.chatAskerName(coachName: card.coachName, readerName: "Alex Rivera", peerLabel: "Sam Lee", peerFirstName: "Sam")
        #expect(asker == "Alex Rivera")
        #expect(CardSide.joinViewerIsCoach(card: card, readerName: "Alex Rivera", askerName: asker, fallbackIsProvider: true) == false)
        let answered = try join(text.replacingOccurrences(of: "[\"take_back\"]", with: "[]"))
        #expect(CardSide.joinViewerIsCoach(card: answered, readerName: "Alex Rivera", askerName: asker, fallbackIsProvider: true) == false)
    }

    @Test func theCoachReadingAnAskReadsTheCoachSide() throws {
        let card = try join(JoinCardTests.maya21)
        #expect(CardSide.joinViewerIsCoach(card: card, readerName: "Alex Rivera", askerName: "Maya", fallbackIsProvider: true) == true)
        #expect(CardSide.joinViewerIsCoach(card: card, readerName: "Maya Chen", askerName: "Maya Chen", fallbackIsProvider: false) == false)
        let answered = try join(JoinCardTests.maya21.replacingOccurrences(of: "[\"accept\",\"add_to_waitlist\",\"decline\"]", with: "[]"))
        #expect(CardSide.joinViewerIsCoach(card: answered, readerName: "Alex Rivera", askerName: "Maya", fallbackIsProvider: true) == true)
    }

    @Test func chatNamesTheReaderTheAskerOnlyWhenThePeerIsTheCoach() {
        #expect(CardSide.chatAskerName(coachName: "Sam Lee", readerName: "Alex Rivera", peerLabel: "Sam Lee", peerFirstName: "Sam") == "Alex Rivera")
        #expect(CardSide.chatAskerName(coachName: "Alex Rivera", readerName: "Alex Rivera", peerLabel: "Maya Chen", peerFirstName: "Maya") == "Maya")
        #expect(CardSide.chatAskerName(coachName: "Alex Rivera", readerName: "Alex Rivera", peerLabel: nil, peerFirstName: nil) == nil)
        #expect(CardSide.chatAskerName(coachName: "", readerName: "Alex Rivera", peerLabel: "", peerFirstName: "Sam") == "Sam")
    }

    @Test func lessonSideComesFromTheProviderIds() throws {
        let card = try lesson(LessonCardTests.maya291)
        #expect(CardSide.lessonViewerIsCoach(card: card, readerProviderId: "prv_alex", fallbackIsProvider: true) == true)
        #expect(CardSide.lessonViewerIsCoach(card: card, readerProviderId: "prv_sam", fallbackIsProvider: true) == false)
        let family = try lesson(LessonCardTests.maya291.replacingOccurrences(of: "[\"pick_time\",\"add_to_waitlist\",\"decline\"]", with: "[\"take_back\"]"))
        #expect(CardSide.lessonViewerIsCoach(card: family, readerProviderId: nil, fallbackIsProvider: false) == false)
        #expect(CardSide.lessonViewerIsCoach(card: card, readerProviderId: nil, fallbackIsProvider: false) == true)
    }

    @Test func moveSideComesFromTheFamily() throws {
        let text = MoveCardShownTests.dave271.replacingOccurrences(of: "\"family\":null", with: "\"family\":{\"userId\":\"usr_dave\",\"name\":\"Dave Kim\"}")
        let card = try move(text)
        #expect(CardSide.moveViewerIsCoach(card: card, readerUserId: "usr_dave", fallbackIsProvider: false) == false)
        #expect(CardSide.moveViewerIsCoach(card: card, readerUserId: "usr_alex", fallbackIsProvider: true) == true)
        let noFamily = try move(MoveCardShownTests.dave271)
        #expect(CardSide.moveViewerIsCoach(card: noFamily, readerUserId: "usr_dave", fallbackIsProvider: false) == false)
    }

    @Test func inviteSideComesFromThePlayerThenTheInviter() throws {
        let text = InviteCardTests.maya16.replacingOccurrences(of: "\"forPlayer\":null", with: "\"forPlayer\":{\"playerId\":\"ply_maya\",\"name\":\"Maya Chen\"}")
        let card = try invite(text)
        #expect(CardSide.inviteViewerIsCoach(card: card, readerPlayerId: "ply_maya", readerName: "Maya Chen", fallbackIsProvider: false) == false)
        let sent = try invite(InviteCardTests.maya16)
        #expect(CardSide.inviteViewerIsCoach(card: sent, readerPlayerId: "ply_alex", readerName: "Alex Rivera", fallbackIsProvider: true) == true)
        #expect(CardSide.inviteViewerIsCoach(card: sent, readerPlayerId: "ply_sam", readerName: "Sam Lee", fallbackIsProvider: true) == false)
    }
}
