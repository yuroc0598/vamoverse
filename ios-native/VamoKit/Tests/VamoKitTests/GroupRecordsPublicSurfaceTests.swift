import Foundation
import Testing
import VamoKit

struct GroupRecordsPublicSurfaceTests {
    @Test func theAppCanConstructEveryRequestAndResultItBuildsThroughPublicInitializersOnly() {
        let empty = GroupRecordPage<PinRecord>(items: [], next: nil)
        let change = PinChange(unchanged: true, pinId: nil, announcementId: nil, messageId: nil, pins: empty)
        #expect(change.unchanged && change.pins.items.isEmpty && change.pinId == nil && change.announcementId == nil && change.messageId == nil)
        let applied = PinChange(unchanged: false, pinId: "gpn_1", announcementId: "gan_1", messageId: "msg_1", pins: empty)
        #expect(!applied.unchanged && applied.pinId == "gpn_1")
        #expect(AnnounceInput(threadId: "t", body: "b").body == "b")
        #expect(PinInput(threadId: "t", messageId: "m").messageId == "m")
        #expect(UnpinInput(threadId: "t", pinId: "p").pinId == "p")
        #expect(GroupPinsInput(threadId: "t").which == "pins" && GroupPinsInput(threadId: "t", after: "c", limit: 5).limit == 5)
        #expect(GroupAnnouncementsInput(threadId: "t", after: "c").which == "announcements")
        #expect(ReadAroundInput(threadId: "t", messageId: "m").messageId == "m" && ReadAroundInput(threadId: "t", messageId: "m", before: 1, after: 2).after == 2)
        let page = GroupRecordPage<PinRecord>(items: [], next: "c")
        #expect(page.appending(empty).next == nil)
    }

    @Test func theAppCanCallEveryHelperAndReadEveryCopyConstantItUsesWithoutTestableAccess() {
        let empty = GroupRecordPage<PinRecord>(items: [], next: nil)
        #expect(GroupRecords.announceBody(" x ") == "x" && GroupRecords.announceBody("") == nil)
        #expect(GroupRecords.pinnable(kind: nil, body: "x") && !GroupRecords.pinnable(kind: "system", body: "x"))
        #expect(GroupRecords.pinId(for: "m", in: empty) == nil)
        #expect(GroupRecords.nextIndex(after: 0, count: 2) == 1 && GroupRecords.clampedIndex(5, count: 2) == 1)
        #expect(GroupRecords.jumpTarget(nil) == nil && GroupRecords.pinBar(empty) == nil)
        #expect(!GroupRecords.outcomeUnknown(APIError(code: "validation", message: "no", status: 400)))
        #expect(GroupAnnounceCopy.helper == "Posts and pins the announcement in Chat." && GroupAnnounceCopy.success == "Announced and pinned.")
        let copy = [GroupDetailsCopy.details, GroupDetailsCopy.eventDetails, GroupDetailsCopy.lessonDetails, GroupDetailsCopy.time, GroupDetailsCopy.place, GroupDetailsCopy.plan, GroupDetailsCopy.description, GroupDetailsCopy.noDescription,
                    GroupDetailsCopy.announcements, GroupDetailsCopy.noAnnouncements, GroupDetailsCopy.announce, GroupDetailsCopy.announcementPlaceholder, GroupDetailsCopy.messageLabel,
                    GroupDetailsCopy.writeFirst, GroupDetailsCopy.pinnedMessage, GroupDetailsCopy.backToChat, GroupDetailsCopy.pin, GroupDetailsCopy.unpin, GroupDetailsCopy.pinned,
                    GroupDetailsCopy.unpinned, GroupDetailsCopy.pinIcon, GroupDetailsCopy.announcementLabel, GroupDetailsCopy.pinCounter(index: 0, count: 2), GroupDetailsCopy.announcementLine(when: "now", pinned: true)]
        #expect(copy.allSatisfy { !$0.isEmpty })
        #expect(Call<ThreadIdInput, GroupDetails>.getThreadDetails.operation.name == "getThreadDetails")
        #expect(Call<AnnounceInput, PinChange>.announce.operation.name == "announce" && Call<PinInput, PinChange>.pinMessage.operation.name == "pinMessage")
        #expect(Call<UnpinInput, PinChange>.unpinMessage.operation.name == "unpinMessage" && Call<ReadAroundInput, AnchoredWindow>.listMessagesAround.operation.name == "listMessagesAround")
    }
}
