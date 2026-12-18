import Foundation
import Testing
import VamoKit

struct ThreadDatesTests {
    private func decode<T: Decodable>(_ type: T.Type, _ text: String) throws -> T {
        try VamoJSON.decoder().decode(type, from: Data(text.utf8))
    }

    @Test func theThreadDateDecodesEveryShapeFieldAndToleratesTheMinimalRow() throws {
        let full = try decode(ThreadDate.self, #"{"date":"2026-12-05","sessionId":"ses_1","dayId":"day_2","threadId":"thr_3"}"#)
        #expect(full.date == "2026-12-05" && full.sessionId == "ses_1" && full.dayId == "day_2" && full.threadId == "thr_3")
        #expect(full.id == "2026-12-05")
        let minimal = try decode(ThreadDate.self, #"{"date":"2026-12-06","sessionId":null,"dayId":null,"threadId":null}"#)
        #expect(minimal.sessionId == nil && minimal.dayId == nil && minimal.threadId == nil, "null per-date thread on rows without a thread yet")
    }

    @Test func theThreadPinDecodesOriginAndAJumpTarget() throws {
        let pin = try decode(ThreadPin.self, #"{"id":"gpn_1","messageId":"msg_9","originAt":"2026-12-01T10:00:00Z"}"#)
        #expect(pin.id == "gpn_1" && pin.messageId == "msg_9")
        let bare = try decode(ThreadPin.self, #"{"id":"gpn_2","messageId":null,"originAt":"2026-12-02T10:00:00Z"}"#)
        #expect(bare.messageId == nil, "records jump stays messageId-shaped: null stays null")
    }

    @Test func theThreadViewDecodesDatesAndPinsAndOlderPayloadsStillDecode() throws {
        let thread = try decode(Conversation.Thread.self, #"{"id":"t","title":"G","kind":"offering","dates":[{"date":"2026-12-05","sessionId":"ses_1","dayId":null,"threadId":"thr_5"}],"pins":[{"id":"gpn_1","messageId":"msg_9","originAt":"2026-12-01T10:00:00Z"}]}"#)
        #expect(thread.dates.count == 1 && thread.dates[0].date == "2026-12-05")
        #expect(thread.pins.count == 1 && thread.pins[0].id == "gpn_1")
        let legacy = try decode(Conversation.Thread.self, #"{"id":"t","title":"G","kind":"offering"}"#)
        #expect(legacy.dates.isEmpty && legacy.pins.isEmpty, "older payloads without the keys still decode")
    }

    @Test func theThreadKeepsKnownDatesAcrossRefreshesMissingThem() {
        let known = Conversation.Thread(id: "t", title: "G", kind: "offering", dates: [ThreadDate(date: "2026-12-05", threadId: "thr_5")], pins: [ThreadPin(id: "gpn_1", originAt: Date(timeIntervalSince1970: 0))])
        let fresh = Conversation.Thread(id: "t", title: "G", kind: "offering")
        let kept = fresh.keepingCapabilities(of: known)
        #expect(kept.dates.count == 1 && kept.pins.count == 1, "a refresh without the keys keeps the known rows")
        let replaced = Conversation.Thread(id: "t", title: "G", kind: "offering", dates: [ThreadDate(date: "2026-12-06")])
        #expect(replaced.keepingCapabilities(of: known).dates.map(\.date) == ["2026-12-06"], "a refresh carrying rows replaces them")
    }

    @Test func theViewedRowIsTheOpenPerDateThreadAndTheRootKeepsEveryRow() {
        let rows = [ThreadDate(date: "2026-12-05", threadId: "thr_5"), ThreadDate(date: "2026-12-06", threadId: nil), ThreadDate(date: "2026-12-07", threadId: "thr_7")]
        #expect(ThreadDates.viewed(in: rows, threadId: "thr_5")?.date == "2026-12-05")
        #expect(ThreadDates.viewed(in: rows, threadId: "thr_root") == nil, "the series root renders rows, not the banner")
        #expect(ThreadDates.rows(rows, threadId: "thr_5").map(\.date) == ["2026-12-06", "2026-12-07"], "the open date drops out of the rows")
        #expect(ThreadDates.rows(rows, threadId: "thr_root").count == 3)
    }

    @Test func theShortLabelReadsLikeTheCalendar() {
        #expect(ThreadDates.shortLabel("2026-12-05") == "Dec 5")
        #expect(ThreadDates.shortLabel("tomorrow") == nil, "malformed dates never reach the UI")
    }

    @Test func theRemoveCopyMatchesTheMock() {
        #expect(ThreadDateCopy.allDates == "All dates" && ThreadDateCopy.removeItem == "Remove this chat…")
        #expect(ThreadDateCopy.removeTitle(date: "Dec 5") == "Remove chat for Dec 5?")
        #expect(ThreadDateCopy.removedToast(date: "Dec 5") == "Chat removed for Dec 5.")
        #expect(!ThreadDateCopy.removeMessage.isEmpty && ThreadDateCopy.noThreadYet == "No chat yet")
    }

    @Test func theHideRestoreAndDatesResponsesTolerateEmptyPayloads() throws {
        #expect(try decode(HideThreadDateResult.self, #"{"hidden":true}"#).hidden)
        #expect(try decode(HideThreadDateResult.self, #"{}"#).hidden == false)
        #expect(try decode(RestoreThreadDateResult.self, #"{"restored":true}"#).restored)
        #expect(try decode(ThreadDatesResult.self, #"{"dates":[]}"#).dates.isEmpty)
        #expect(ThreadDateInput(threadId: "t", date: "2026-12-05").date == "2026-12-05")
    }

    @Test func theNewCommandsHitTheFrozenRoutes() {
        #expect(Command<ThreadIdInput, ThreadDatesResult>.messagesThreadDates.name == "messages.threadDates")
        #expect(Command<ThreadDateInput, HideThreadDateResult>.messagesHideThreadDate.name == "messages.hideThreadDate")
        #expect(Command<ThreadDateInput, RestoreThreadDateResult>.messagesRestoreThreadDate.name == "messages.restoreThreadDate")
    }

    @Test func thePinStepperStopsAtBothEnds() {
        #expect(GroupRecords.clampedIndex(-1, count: 3) == 0 && GroupRecords.clampedIndex(3, count: 3) == 2)
        #expect(GroupDetailsCopy.prevPinLabel == "Previous pin" && GroupDetailsCopy.nextPinLabel == "Next pin")
        #expect(GroupDetailsCopy.pinPosition(index: 0, count: 2) == "1 of 2")
    }
}
