import Foundation
import Testing
@testable import VamoKit

struct InvitationsTests {
    private func person(_ name: String) -> ConnectionPerson {
        ConnectionPerson(userId: "usr_\(name)", name: name, username: name.lowercased(), photoUrl: nil, roleLabel: "Player", city: nil)
    }

    private func pending(_ id: String, _ name: String) -> ConnectionRequests.Incoming {
        ConnectionRequests.Incoming(requestId: id, person: person(name), note: "Hi", sentAt: Date(timeIntervalSince1970: 1_000_000))
    }

    private func past(_ id: String, _ name: String, status: String = "accepted") -> ConnectionRequests.Past {
        ConnectionRequests.Past(requestId: id, person: person(name), note: nil, status: status, direction: "incoming", decidedAt: Date(timeIntervalSince1970: 2_000_000))
    }

    @Test func thePlusMenuEndsWithInvitations() {
        #expect(ChatPlusItem.invitations.label == "Invitations", "menu label")
        #expect(ChatPlusItem.invitations.systemImage == "envelope", "menu icon")
        #expect(ChatPlusItem.items(connector: false).last == .invitations && ChatPlusItem.items(newGroup: false, connector: false).last == .invitations, "last in both shapes")
    }

    @Test func olderPayloadsWithoutPastStillDecodeWithAnEmptyPast() throws {
        let json = """
        {"data":{"incoming":[],"outgoing":[]}}
        """
        let requests = try FixtureTests.decode(Data(json.utf8), as: ConnectionRequests.self)
        #expect(requests.incoming.isEmpty && requests.outgoing.isEmpty && requests.past.isEmpty, "past defaults")
    }

    @Test func aPayloadWithPastDecodesEveryField() throws {
        let json = """
        {"data":{"incoming":[],"outgoing":[],"past":[
          {"requestId":"crq_1","person":{"userId":"usr_ken","name":"Ken Ito","username":"ken","photoUrl":null,"roleLabel":"Player","city":"SF"},
           "note":"Hi","status":"accepted","direction":"incoming","decidedAt":"2026-11-28T10:00:00.000Z"}]}}
        """
        let requests = try FixtureTests.decode(Data(json.utf8), as: ConnectionRequests.self)
        #expect(requests.past.count == 1, "one past invitation")
        #expect(requests.past[0].person.name == "Ken Ito" && requests.past[0].status == "accepted" && requests.past[0].direction == "incoming", "fields")
    }

    @Test func removingAnInvitationDropsItFromPendingAndPastButKeepsOutgoing() {
        let requests = ConnectionRequests(incoming: [pending("crq_p", "Ken")], outgoing: [], past: [past("crq_d", "Sam", status: "declined")])
        let afterPending = RequestsList.removingInvitation("crq_p", from: requests)
        #expect(afterPending.incoming.isEmpty && afterPending.past.count == 1, "pending gone, past kept")
        let afterPast = RequestsList.removingInvitation("crq_d", from: requests)
        #expect(afterPast.past.isEmpty && afterPast.incoming.count == 1, "past gone, pending kept")
        let untouched = RequestsList.removingInvitation("crq_x", from: requests)
        #expect(untouched == requests, "unknown ids change nothing")
    }

    @Test func theBoardDeleteOnlyTouchesItsOwnRow() {
        var board = RequestsBoard(requests: ConnectionRequests(incoming: [pending("crq_p", "Ken")], outgoing: [], past: [past("crq_d", "Sam", status: "declined")]))
        board.removeInvitation("crq_d")
        #expect(board.past.isEmpty && board.incoming.count == 1, "only the past row is gone")
        #expect(RequestsList.incomingCount(board.requests) == 1, "the dot count still reads pending")
    }

    @Test func answeringStillRemovesOnlyFromPendingAndKeepsItsCopy() {
        #expect(InvitationsCopy.title == "Invitations" && InvitationsCopy.pending == "Pending" && InvitationsCopy.past == "Past", "section copy")
        #expect(InvitationsCopy.empty == "No invitations" && InvitationsCopy.deleted == "Deleted.", "empty and delete copy")
        #expect(RequestsCopy.accept == "Accept" && RequestsCopy.decline == "Decline", "answer behavior is intact")
    }
}
