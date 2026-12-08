import Foundation
import Testing
@testable import VamoKit

struct GroupReportFixtureTests {
    static func fixture(_ file: String) throws -> Data {
        try #require(FixtureTests.fixtures.first { $0.file == file }, "missing fixture \(file)").data
    }

    private static func membership(_ file: String) throws -> GroupMembership {
        try FixtureTests.decode(try fixture(file), as: GroupMembership.self)
    }

    @Test func theRecordedMembersPayloadsDriveTheReportRowFromTheCallerFlagOnly() throws {
        let cases: [(String, Bool?, Bool)] = [
            ("messages.members.player.group-reportable.json", true, true),
            ("messages.members.player.adult-group-reportable.json", true, true),
            ("messages.members.player.adult-group-owner.json", false, false),
            ("messages.members.coach.group-not-reportable.json", false, false),
            ("messages.members.player.direct-not-reportable.json", false, false),
        ]
        for (file, flag, shown) in cases {
            let loaded = try Self.membership(file)
            #expect(loaded.canReportGroup == flag, "\(file)")
            #expect(GroupReport.canReport(loaded) == shown, "\(file)")
        }
    }

    @Test func theLegacyPayloadsWithoutTheFieldHideTheRowAndTheFlagIsNeverOnARosterEntry() throws {
        for file in ["messages.members.player.group.json", "messages.members.coach.group.json", "messages.members.parent.group.json", "messages.members.player.created-group.json", "messages.members.hitter.group.json"] {
            let data = try Self.fixture(file)
            #expect(!String(decoding: data, as: UTF8.self).contains("canReportGroup"), "\(file) is an unchanged legacy fixture")
            let loaded = try FixtureTests.decode(data, as: GroupMembership.self)
            #expect(loaded.canReportGroup == nil && !GroupReport.canReport(loaded), "\(file)")
        }
        for file in ["messages.members.player.group-reportable.json", "messages.members.player.adult-group-reportable.json", "messages.members.player.adult-group-owner.json", "messages.members.coach.group-not-reportable.json", "messages.members.player.direct-not-reportable.json"] {
            let envelope = try JSONDecoder().decode([String: JSONValue].self, from: try Self.fixture(file))
            guard case .object(let data)? = envelope["data"], case .array(let members)? = data["members"] else { Issue.record("shape \(file)"); continue }
            #expect(data["canReportGroup"] != nil, "\(file) carries the caller flag at the top level")
            for member in members { if case .object(let entry) = member { #expect(entry["canReportGroup"] == nil, "\(file) roster entry") } }
        }
    }

    @Test func theRecordedThreadViewsStillDecodeWithTheCallerFlag() throws {
        for file in ["messages.read.player.group-reportable.json", "messages.read.player.adult-group-reportable.json", "messages.read.player.adult-group-owner.json", "messages.read.coach.group-not-reportable.json", "messages.read.player.direct-not-reportable.json"] {
            _ = try FixtureTests.decode(try Self.fixture(file), as: Conversation.self)
        }
    }
}

extension APIClientTests {
    private static func serveFixture(_ file: String, status: Int) throws {
        let body = try GroupReportFixtureTests.fixture(file)
        StubProtocol.reset { _ in (status, body) }
    }

    private func submitRecorded() async -> GroupReportSubmission {
        await GroupReport.submit(client(), threadId: "thr_1", reason: .spam, stillCurrent: { true })
    }

    @Test func theRecordedSuccessAndDuplicateBothSaveThroughOneRealShapedPost() async throws {
        for file in ["messages.reportGroup.player.json", "messages.reportGroup.player.already-reported.json"] {
            try Self.serveFixture(file, status: 200)
            let result = await submitRecorded()
            #expect(result.outcome == .saved && result.error == nil && StubProtocol.requests.count == 1, "\(file)")
        }
    }

    @Test func theRecordedRefusalsAreDefiniteAndKeepTheirServerReasons() async throws {
        let cases: [(String, Int, String?)] = [
            ("messages.reportGroup.coach.error-forbidden.json", 403, "group_admin"),
            ("messages.reportGroup.player.error-not-found.json", 404, nil),
            ("messages.reportGroup.player.error-bad-request.json", 400, "not_group"),
        ]
        for (file, status, reason) in cases {
            try Self.serveFixture(file, status: status)
            let result = await submitRecorded()
            #expect(result.outcome == .definite && result.error?.status == status && result.error?.reason == reason && StubProtocol.requests.count == 1, "\(file)")
            #expect(GroupReport.failure(result.outcome)?.message == GroupReportCopy.definite)
        }
    }

    @Test func theSyntheticTransportCasesAreNotServerOutput() async throws {
        StubProtocol.reset { _ in (429, Data(#"{"error":{"code":"rate_limited","message":"Slow down."}}"#.utf8)) }
        let limited = await submitRecorded()
        #expect(limited.outcome == .retryable && StubProtocol.requests.count == 1)
        StubProtocol.reset { _ in (503, Data("<html>unavailable</html>".utf8)) }
        let down = await submitRecorded()
        #expect(down.outcome == .unknown && StubProtocol.requests.count == 1)
        StubProtocol.reset { _ in (200, Data(#"{"data":{"unexpected":true}}"#.utf8)) }
        let malformed = await submitRecorded()
        #expect(malformed.outcome == .unknown && StubProtocol.requests.count == 1)
    }
}
