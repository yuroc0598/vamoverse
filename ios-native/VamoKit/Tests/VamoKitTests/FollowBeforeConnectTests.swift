import Foundation
import Testing
@testable import VamoKit

struct FollowBeforeConnectTests {
    private func thread(follow: DirectFollowState? = nil, comingBooking: Bool? = nil, messagesLeft: Int? = nil,
                        kind: String = "direct", title: String = "Priya Shah", username: String? = "priyashah",
                        peerUserId: String? = "u_priya", showUsername: Bool? = nil) -> Conversation.Thread {
        Conversation.Thread(id: "t1", title: title, kind: kind, peer: ChatPeer(label: title, userId: peerUserId), username: username,
                            follow: follow, comingBooking: comingBooking, messagesLeft: messagesLeft, showUsername: showUsername)
    }

    private func decodeThread(_ json: String) throws -> Conversation.Thread {
        let data = try #require(json.data(using: .utf8))
        return try FixtureTests.decode(data, as: Conversation.Thread.self)
    }

    @Test func threadDecodesFollowComingBookingAndMessagesLeft() throws {
        let loaded = try decodeThread(#"{"id":"t1","title":"Priya Shah","kind":"direct","follow":{"following":true,"followedBy":false,"connected":false},"comingBooking":false,"messagesLeft":2}"#)
        #expect(loaded.follow == DirectFollowState(following: true, followedBy: false, connected: false))
        #expect(loaded.comingBooking == false)
        #expect(loaded.messagesLeft == 2)
    }

    @Test func threadDecodesWithoutFollowFields() throws {
        let loaded = try decodeThread(#"{"id":"t1","title":"Dave Kim","kind":"direct"}"#)
        #expect(loaded.follow == nil && loaded.comingBooking == nil && loaded.messagesLeft == nil)
        #expect(FollowGate.banner(loaded) == nil && FollowGate.countdown(loaded) == nil)
    }

    @Test func peerDecodesUserId() throws {
        let loaded = try decodeThread(#"{"id":"t1","title":"Priya Shah","kind":"direct","peer":{"label":"Priya Shah","userId":"u_priya"}}"#)
        #expect(loaded.peer?.userId == "u_priya")
    }

    @Test func bannerTableMatchesTheApprovedCopy() {
        let stranger = thread(follow: DirectFollowState(following: false, followedBy: false, connected: false))
        #expect(FollowGate.banner(stranger)?.title == "You\u{2019}re not connected yet")
        #expect(FollowGate.banner(stranger)?.subtitle == "Follow each other to connect. Until then, each of you can send 3 messages.")
        #expect(FollowGate.banner(stranger)?.button == .follow)
        let following = thread(follow: DirectFollowState(following: true, followedBy: false, connected: false))
        #expect(FollowGate.banner(following)?.title == "You follow Priya")
        #expect(FollowGate.banner(following)?.subtitle == "You\u{2019}re connected when Priya follows you back. Until then, each of you can send 3 messages.")
        #expect(FollowGate.banner(following)?.button == nil)
        let followedBy = thread(follow: DirectFollowState(following: false, followedBy: true, connected: false), title: "Maya Chen")
        #expect(FollowGate.banner(followedBy)?.title == "Maya follows you")
        #expect(FollowGate.banner(followedBy)?.subtitle == "Follow back to connect. Until then, each of you can send 3 messages.")
        #expect(FollowGate.banner(followedBy)?.button == .followBack)
    }

    @Test func bannerHiddenWhenConnectedOrBookedOrGrouped() {
        #expect(FollowGate.banner(thread(follow: DirectFollowState(following: true, followedBy: true, connected: true))) == nil)
        #expect(FollowGate.banner(thread(follow: DirectFollowState(following: false, followedBy: false, connected: false), comingBooking: true)) == nil)
        #expect(FollowGate.banner(thread(follow: DirectFollowState(following: false, followedBy: false, connected: false), kind: "offering")) == nil)
    }

    @Test func countdownAndExhaustedCopy() {
        let two = thread(follow: DirectFollowState(following: true, followedBy: false, connected: false), messagesLeft: 2)
        #expect(FollowGate.countdown(two) == "2 of 3 messages left until you\u{2019}re connected")
        #expect(FollowGate.exhaustedNotice(two) == nil)
        #expect(FollowGate.showsPlus(two) == false)
        let zero = thread(follow: DirectFollowState(following: true, followedBy: false, connected: false), messagesLeft: 0)
        #expect(FollowGate.countdown(zero) == nil)
        #expect(FollowGate.exhaustedNotice(zero) == "You sent 3 messages. You can write more once you and Priya follow each other.")
        let connected = thread(follow: DirectFollowState(following: true, followedBy: true, connected: true), messagesLeft: 0)
        #expect(FollowGate.exhaustedNotice(connected) == nil)
        #expect(FollowGate.showsPlus(connected) == true)
    }

    @Test func sendFailuresMapToTheApprovedCopy() {
        let zero = thread(follow: DirectFollowState(following: false, followedBy: false, connected: false), messagesLeft: 0)
        let reached = APIError(code: "forbidden", message: "x", status: 403, details: .object(["reason": .string("limit_reached")]))
        #expect(FollowGate.sendFailure(reached, thread: zero) == "You sent 3 messages. You can write more once you and Priya follow each other. Nothing was sent.")
        let blocked = APIError(code: "forbidden", message: "x", status: 403, details: .object(["reason": .string("blocked_pair")]))
        #expect(FollowGate.sendFailure(blocked, thread: zero) == "You can\u{2019}t message Priya any more. Nothing was sent.")
        let other = APIError(code: "unavailable", message: "x", status: 503)
        #expect(FollowGate.sendFailure(other, thread: zero) == nil)
    }

    @Test func newMessageShowsFamilyRowsAndHidesSelf() throws {
        let contacts = try FixtureTests.decode(try #require(#"{"coaches":[],"students":[{"label":"Dave Kim · Leo Kim","username":"davekim","target":{"playerId":"p1"},"junior":true}],"others":[{"label":"Alex Rivera","username":"alex","target":{"userId":"u_alex"},"junior":false}]}"#.data(using: .utf8)), as: ChatContacts.self)
        let rows = FollowGate.newMessageRows(contacts, selfUsername: "alex")
        #expect(rows.map(\.username) == ["davekim"])
        #expect(NewMessage.noMatchText == "No one by that name.")
    }

    @Test func subtitleHidesParentAndAddsHandleWhenAsked() {
        #expect(FollowGate.subtitle(label: "Dave Kim", area: "Milpitas", ntrp: 4.0, roleLabel: "Parent", username: "davekim", showUsername: false) == "NTRP 4 · Milpitas")
        #expect(FollowGate.subtitle(label: "Dave Kim · Noah Kim, Leo Kim", area: "Fremont", ntrp: nil, roleLabel: "Student", username: "davekim", showUsername: false) == "Noah and Leo · Fremont")
        #expect(FollowGate.subtitle(label: "Maya Chen", area: "Fremont", ntrp: 3.5, roleLabel: "Player", username: "mayachen", showUsername: false) == "Player · NTRP 3.5 · Fremont")
        #expect(FollowGate.kidNames(from: "Dave Kim · Noah Kim, Leo Kim") == "Noah and Leo")
        #expect(FollowGate.kidNames(from: "Dave Kim") == nil)
        #expect(FollowGate.subtitle(label: "Sam Lee", area: nil, ntrp: nil, roleLabel: nil, username: "samlee2", showUsername: true) == "@samlee2")
        #expect(FollowGate.subtitle(label: "Sam Lee", area: "Fremont", ntrp: nil, roleLabel: "Player", username: "samlee2", showUsername: true) == "Player · Fremont · @samlee2")
        #expect(FollowGate.rowHandle(username: "samlee2", showUsername: true) == "@samlee2")
        #expect(FollowGate.rowHandle(username: "samlee2", showUsername: false) == nil)
    }

    @Test func queryMatchesNameAndHandleWithOrWithoutAt() throws {
        let contact = try FixtureTests.decode(try #require(#"{"label":"Dave Kim","username":"davekim","target":{"playerId":"p1"}}"#.data(using: .utf8)), as: ChatContact.self)
        #expect(FollowGate.matches(contact, query: "Dave"))
        #expect(FollowGate.matches(contact, query: "davekim"))
        #expect(FollowGate.matches(contact, query: "@davekim"))
        #expect(!FollowGate.matches(contact, query: "Maya"))
    }

    @Test func followOperationsHitTheContractPaths() {
        #expect(Operation.followPerson.path == "/v1/follows" && Operation.followPerson.idempotent)
        #expect(Operation.unfollowPerson.path == "/v1/follows/{userId}")
        let input = FollowPersonInput(userId: "u_priya", requestId: "0123456789abcdef")
        #expect(input.userId == "u_priya" && input.requestId == "0123456789abcdef")
    }
}
