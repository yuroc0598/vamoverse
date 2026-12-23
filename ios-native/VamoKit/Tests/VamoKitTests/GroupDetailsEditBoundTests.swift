import Foundation
import Testing
@testable import VamoKit

extension APIClientTests {
    private static let editInput = GroupDetailsEditInput(threadId: "cnv_1", time: "Sat 9 AM", placeName: "Courts", placeNote: nil, description: nil, plan: nil)

    @Test func theEditSaveGoesToItsCommandWithAllFiveFieldsAndDecodesOnlyTheChangedFlag() async throws {
        StubProtocol.reset { _ in (200, Data(#"{"changed":false}"#.utf8)) }
        let saved = try await client().run(.updateThreadDetails, Self.editInput, stillCurrent: { true })
        #expect(saved == GroupDetailsSaved(changed: false))
        let request = try #require(StubProtocol.requests.first)
        #expect(request.httpMethod == "PUT" && request.url?.path() == "/v1/threads/cnv_1/details")
        let body = try #require(request.httpBody)
        let object = try #require(try JSONSerialization.jsonObject(with: body) as? [String: Any])
        #expect(Set(object.keys) == ["time", "place", "description", "plan"] && object["description"] is NSNull && object["plan"] is NSNull)
        StubProtocol.reset { _ in (200, Data(#"{"changed":"yes"}"#.utf8)) }
        do { _ = try await client().run(.updateThreadDetails, Self.editInput, stillCurrent: { true }); Issue.record("expected a decoding failure") } catch {
            #expect(error.code == "decoding" && error.mayHaveCommitted)
        }
    }

    @Test func aSwitchedContextNeverSendsTheEditSave() async throws {
        StubProtocol.reset { _ in (200, Data(#"{"changed":true}"#.utf8)) }
        await #expect(throws: APIError.superseded) {
            _ = try await client().run(.updateThreadDetails, Self.editInput, stillCurrent: { false })
        }
        #expect(StubProtocol.requests.isEmpty)
    }
}
