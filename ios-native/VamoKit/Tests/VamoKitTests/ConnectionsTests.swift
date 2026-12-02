import Foundation
import Testing
@testable import VamoKit

struct ConnectionsTests {
    private func fixture<T: Decodable>(_ file: String, as type: T.Type) throws -> T {
        try FixtureTests.decode(try #require(FixtureTests.fixtures.first { $0.file == file }, "missing \(file)").data, as: type)
    }

    private func keys(_ value: some Encodable) throws -> [String: Any] {
        try JSONSerialization.jsonObject(with: VamoJSON.encoder().encode(value)) as? [String: Any] ?? [:]
    }

    @Test func pendingRequestFixturesDecodeWithNotesAndRoleLabels() throws {
        let player = try fixture("connections.requests.player.pending.json", as: ConnectionRequests.self)
        #expect(player.incoming.count == 3 && player.outgoing.isEmpty)
        #expect(player.incoming.contains { $0.note == "Hi from Ken" } && player.incoming.contains { $0.note == nil })
        #expect(player.incoming.allSatisfy { !$0.requestId.isEmpty && !$0.person.name.isEmpty && !$0.person.username.isEmpty })
        let hitter = try fixture("connections.requests.hitter.pending.json", as: ConnectionRequests.self)
        #expect(hitter.incoming.count == 1 && hitter.incoming[0].note == "Rally this weekend?" && hitter.incoming[0].person.roleLabel == "Player")
        let sent = try fixture("connections.requests.parent.sent.json", as: ConnectionRequests.self)
        #expect(sent.incoming.isEmpty && sent.outgoing.count == 1 && sent.outgoing[0].person.roleLabel == "Paid hitting")
        let after = try fixture("connections.requests.player.after.json", as: ConnectionRequests.self)
        #expect(after.incoming.isEmpty && after.outgoing.isEmpty)
    }

    @Test func actionAnswersDecode() throws {
        #expect(try fixture("connections.accept.player.json", as: ConnectionAccepted.self).threadId.hasPrefix("cnv_"))
        #expect(try fixture("connections.decline.player.json", as: ConnectionDeclined.self).declined)
        #expect(try fixture("connections.block.player.json", as: ConnectionBlocked.self).blocked)
        let report = try fixture("connections.report.coach.json", as: ConnectionReported.self)
        #expect(report.reported && report.blocked)
    }

    @Test func errorAnswersBecomeUsableAPIErrors() throws {
        let missing = try #require(FixtureTests.apiError("connections.accept.player.error-not-found.json"))
        #expect(missing.status == 404 || missing.code == "not_found")
        let connected = try #require(FixtureTests.apiError("connections.request.parent.error-connected.json"))
        #expect(connected.reason == "connected" && !connected.message.isEmpty)
    }

    @Test func inputsEncodeExactlyWhatTheServerExpects() throws {
        #expect(Set(try keys(ConnectionRequestInput(requestId: "crq_1")).keys) == ["requestId"])
        let withReason = try keys(ConnectionReportInput(requestId: "crq_1", reason: "  Spam  "))
        #expect(Set(withReason.keys) == ["requestId", "reason"] && withReason["reason"] as? String == "Spam")
        #expect(Set(try keys(ConnectionReportInput(requestId: "crq_1", reason: "   ")).keys) == ["requestId"])
        #expect(Set(try keys(ConnectionReportInput(requestId: "crq_1")).keys) == ["requestId"])
        #expect((try keys(ConnectionReportInput(requestId: "crq_1", reason: String(repeating: "x", count: 900)))["reason"] as? String)?.count == 500)
    }

    @Test func listHelpersCountRemoveAndDescribe() throws {
        let player = try fixture("connections.requests.player.pending.json", as: ConnectionRequests.self)
        #expect(RequestsList.incomingCount(player) == 3 && RequestsList.incomingCount(nil) == 0)
        let first = player.incoming[0].requestId
        let rest = RequestsList.removing(first, from: player)
        #expect(rest.incoming.count == 2 && !rest.incoming.contains { $0.requestId == first } && rest.outgoing == player.outgoing)
        #expect(RequestsList.removing("crq_missing", from: player).incoming.count == 3)
        #expect(RequestsList.detail(player.incoming[0].person) == [player.incoming[0].person.roleLabel, player.incoming[0].person.city].compactMap { $0 }.joined(separator: " · "))
    }
}
