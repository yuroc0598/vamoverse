import Foundation
import Testing
import VamoKit

struct ThreadPinOrderTests {
    private func decode<T: Decodable>(_ type: T.Type, _ text: String) throws -> T {
        try VamoJSON.decoder().decode(type, from: Data(text.utf8))
    }

    @Test func theMoveInputEncodesAnExplicitNullForBottom() throws {
        let data = try VamoJSON.encoder().encode(MoveThreadPinInput(threadId: "thr_1", beforeThreadId: nil))
        let text = String(data: data, encoding: .utf8) ?? ""
        #expect(text.contains("\"beforeThreadId\":null"), "the server requires the key: null means bottom, omission rejects")
        #expect(try decode(MoveThreadPinResult.self, #"{"moved":true}"#).moved)
        #expect(ThreadPinOrder.pinnedIds([ThreadPinRow(id: "a", pinned: true), ThreadPinRow(id: "b", pinned: false), ThreadPinRow(id: "", pinned: true)]) == ["a"])
    }

    @Test func theStepMathMatchesTheServerRanks() {
        let pins = ["a", "b", "c"]
        #expect(ThreadPinOrder.up("b", in: pins) == .above("a"))
        #expect(ThreadPinOrder.up("a", in: pins) == .noop, "first never moves up")
        #expect(ThreadPinOrder.up("z", in: pins) == .noop)
    }

    @Test func theDownStepLandsAboveTheNextNextOrBottom() {
        #expect(ThreadPinOrder.down("a", in: ["a", "b", "c"]) == .above("c"))
        #expect(ThreadPinOrder.down("b", in: ["a", "b", "c"]) == .bottom)
        #expect(ThreadPinOrder.down("c", in: ["a", "b", "c"]) == .noop, "last never moves down")
        #expect(ThreadPinOrder.down("a", in: ["a", "b"]) == .bottom)
    }

    @Test func theDropLandsAboveTheTarget() {
        #expect(ThreadPinOrder.drop("c", above: "a", in: ["a", "b", "c"]) == .above("a"))
        #expect(ThreadPinOrder.drop("a", above: "a", in: ["a", "b", "c"]) == .noop)
        #expect(ThreadPinOrder.drop("z", above: "a", in: ["a", "b", "c"]) == .noop, "unpinned drags never dispatch")
        #expect(ThreadPinOrder.drop("a", above: "z", in: ["a", "b", "c"]) == .noop)
    }

    @Test func theCopyMatchesTheMock() {
        #expect(ThreadPinOrderCopy.moveUp == "Move up" && ThreadPinOrderCopy.moveDown == "Move down")
        #expect(ThreadPinOrderCopy.handle == "Reorder")
        #expect(Command<NoInput, [ThreadPinRow]>.messagesThreadsPinned.name == "messages.threads")
        #expect(Command<MoveThreadPinInput, MoveThreadPinResult>.messagesMoveThreadPin.name == "messages.moveThreadPin")
    }
}