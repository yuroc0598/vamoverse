import Foundation
import Testing
@testable import VamoKit

struct RequestChatTests {
    private func action(_ body: String, key: String = "message") throws -> TodoList.Action {
        let json = """
        {"key":"\(key)","label":"Message","style":"secondary","command":null,"input":null,"request":{"method":"POST","path":"/v1/threads","body":\(body)},"path":null,"confirm":null}
        """
        return try JSONDecoder().decode(TodoList.Action.self, from: Data(json.utf8))
    }

    @Test func exactRequestEncodesOnlyBookingIdAndUsesExistingThreadResult() throws {
        let action = try action(#"{"bookingId":"bkg_exact"}"#)
        let input = try #require(RequestChatInput(action: action, rowID: "request:bkg_exact"))
        let payload = try JSONSerialization.jsonObject(with: JSONEncoder().encode(input)) as? [String: String]
        #expect(payload == ["bookingId": "bkg_exact"])
        #expect(Call<RequestChatInput, ThreadStarted>.startThreadForBooking.operation.name == "startThread")
        let result = try JSONDecoder().decode(ThreadStarted.self, from: Data(#"{"threadId":"cnv_existing"}"#.utf8))
        #expect(AppLink.conversation(id: result.threadId).path == "/messages/cnv_existing")
    }

    @Test func mismatchedRowsAndUnexpectedTargetsCannotBecomeRequests() throws {
        let exact = try action(#"{"bookingId":"bkg_exact"}"#)
        #expect(RequestChatInput(action: exact, rowID: "request:bkg_other") == nil)
        #expect(RequestChatInput(action: exact, rowID: "invite:bkg_exact") == nil)
        let generic = try action(#"{"bookingId":"bkg_exact"}"#, key: "approve")
        #expect(RequestChatInput(action: generic, rowID: "request:bkg_exact") == nil)
        let injected = try action(#"{"bookingId":"bkg_exact","userId":"usr_other"}"#)
        #expect(RequestChatInput(action: injected, rowID: "request:bkg_exact") == nil)
    }
}
