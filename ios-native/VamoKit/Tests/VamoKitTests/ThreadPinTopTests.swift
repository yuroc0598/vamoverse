import Foundation
import Testing
import VamoKit

struct ThreadPinTopTests {
    private func decode<T: Decodable>(_ type: T.Type, _ text: String) throws -> T {
        try VamoJSON.decoder().decode(type, from: Data(text.utf8))
    }

    @Test func thePinResultsCarryTheFlag() throws {
        #expect(try decode(PinThreadResult.self, #"{"pinned":true}"#).pinned)
        #expect(!(try decode(UnpinThreadResult.self, #"{"pinned":false}"#).pinned))
        #expect(PinThreadInput(threadId: "thr_1").threadId == "thr_1")
    }

    @Test func theReadEnvelopeToleratesOlderPayloads() throws {
        #expect(try decode(ThreadPinnedEnvelope.self, #"{"thread":{"pinned":true}}"#).thread.pinned)
        #expect(!(try decode(ThreadPinnedEnvelope.self, #"{"thread":{}}"#).thread.pinned))
        #expect(!(try decode(ThreadPinnedEnvelope.self, #"{}"#).thread.pinned), "pre-contract reads default unpinned")
    }

    @Test func theCopyMatchesTheMock() {
        #expect(ThreadPinTopCopy.pin == "Pin chat to top" && ThreadPinTopCopy.unpin == "Unpin")
        #expect(ThreadPinTopCopy.chatTop == "Pin chat to top")
        #expect(ThreadPinTop.label(pinned: true) == "Unpin" && ThreadPinTop.label(pinned: false) == "Pin chat to top")
        #expect(ThreadPinTop.label(pinned: nil) == "Pin chat to top")
    }

    @Test func theNewCommandsHitTheFrozenRoutes() {
        #expect(Call<PinThreadInput, Ignored>.pinThread.operation.name == "pinThread")
        #expect(Call<PinThreadInput, Ignored>.unpinThread.operation.name == "unpinThread")
        #expect(Call<MoveThreadPinInput, MoveThreadPinResult>.moveThreadPin.operation.name == "moveThreadPin")
    }
}