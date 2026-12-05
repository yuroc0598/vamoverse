import Foundation
import Testing
@testable import VamoKit

extension APIClientTests {
    private static let editInput = GroupDetailsEditInput(threadId: "cnv_1", time: "Sat 9 AM", placeName: "Courts", placeNote: nil, description: nil, plan: nil)

    @Test func theEditSaveGoesToItsCommandWithAllFiveFieldsAndDecodesOnlyTheChangedFlag() async throws {
        StubProtocol.reset { _ in (200, Data(#"{"data":{"changed":false}}"#.utf8)) }
        let saved = try await client().runBound(.messagesUpdateGroupDetails, Self.editInput) { true }
        #expect(saved == GroupDetailsSaved(changed: false))
        let request = try #require(StubProtocol.requests.first)
        #expect(request.httpMethod == "POST" && request.url?.path() == "/api/commands/messages.updateGroupDetails")
        let body = try #require(request.httpBody)
        let object = try #require(try JSONSerialization.jsonObject(with: body) as? [String: Any])
        #expect(Set(object.keys) == ["threadId", "time", "place", "description", "plan"] && object["description"] is NSNull && object["plan"] is NSNull)
        StubProtocol.reset { _ in (200, Data(#"{"data":{"changed":"yes"}}"#.utf8)) }
        do { _ = try await client().runBound(.messagesUpdateGroupDetails, Self.editInput) { true }; Issue.record("expected a decoding failure") } catch {
            #expect(error.code == "decoding" && error.mayHaveCommitted)
        }
    }

    @Test func aSwitchedContextNeverSendsTheEditSave() async throws {
        StubProtocol.reset { _ in (200, Data(#"{"data":{"changed":true}}"#.utf8)) }
        await #expect(throws: APIError.superseded) {
            _ = try await client().runBound(.messagesUpdateGroupDetails, Self.editInput) { false }
        }
        #expect(StubProtocol.requests.isEmpty)
    }
}
