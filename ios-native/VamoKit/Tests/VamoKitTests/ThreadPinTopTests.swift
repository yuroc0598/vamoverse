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
        #expect(ThreadPinTopCopy.pin == "Pin to top" && ThreadPinTopCopy.unpin == "Unpin")
        #expect(ThreadPinTop.label(pinned: true) == "Unpin" && ThreadPinTop.label(pinned: false) == "Pin to top")
        #expect(ThreadPinTop.label(pinned: nil) == "Pin to top")
    }

    @Test func theNewCommandsHitTheFrozenRoutes() {
        #expect(Command<PinThreadInput, PinThreadResult>.messagesPinThread.name == "messages.pinThread")
        #expect(Command<PinThreadInput, UnpinThreadResult>.messagesUnpinThread.name == "messages.unpinThread")
        #expect(Command<ThreadIdInput, ThreadPinnedEnvelope>.messagesReadPinned.name == "messages.read")
    }
}