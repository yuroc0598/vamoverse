import Foundation
import Testing
@testable import VamoKit

struct GroupRecordsTests {
    private static func decode<T: Decodable>(_ type: T.Type, _ object: [String: Any]) throws -> T {
        try VamoJSON.decoder().decode(type, from: JSONSerialization.data(withJSONObject: object))
    }

    private static func author(_ label: String = "Alex Rivera", coach: Bool = true) -> [String: Any] {
        ["label": label, "photoUrl": NSNull(), "coach": coach, "shownAs": "real"]
    }

    @Test func aGroupTextMessageIsAnAnnouncementOnlyWhenTheServerSaysSoAndNeverForOtherKindsOrWhenAbsent() throws {
        func message(kind: String, _ flag: Any?) throws -> ChatMessage {
            var object: [String: Any] = ["id": "msg_1", "senderName": "Alex Rivera", "body": "Rain plan.", "createdAt": "2026-12-03T10:00:00.000Z", "mine": false, "kind": kind]
            if let flag { object["isAnnouncement"] = flag }
            return try Self.decode(ChatMessage.self, object)
        }
        #expect(try message(kind: "text", true).isAnnouncement)
        #expect(try !message(kind: "text", nil).isAnnouncement)
        #expect(try !message(kind: "text", false).isAnnouncement)
        #expect(try !message(kind: "text", "yes").isAnnouncement)
        #expect(try !message(kind: "system", true).isAnnouncement)
        #expect(!ChatMessage(id: "m", senderName: "A", body: "b", createdAt: Date(timeIntervalSince1970: 1), mine: false, kind: "text").isAnnouncement)
        #expect(ChatMessage(id: "m", senderName: "A", body: "b", createdAt: Date(timeIntervalSince1970: 1), mine: false, kind: "text", isAnnouncement: true).isAnnouncement)
    }

    @Test func detailsMembersShowTheProjectedRosterWithTruthfulLabelsFacesCountAndTruncation() throws {
        func member(_ label: String, me: Bool = false, coach: Bool = false, shownAs: String = "real", photo: Any = NSNull()) -> [String: Any] {
            ["label": label, "photoUrl": photo, "me": me, "coach": coach, "shownAs": shownAs]
        }
        func details(members: [[String: Any]], count: Int, truncated: Bool) throws -> GroupDetails {
            var object = Self.details()
            object["members"] = members
            object["memberCount"] = count
            object["membersTruncated"] = truncated
            return try Self.decode(GroupDetails.self, object)
        }
        let whole = try details(members: [member("Alex Rivera", coach: true, photo: "https://cdn.example/a.jpg"), member("Maya Chen", me: true), member("Quick Fox", shownAs: "alias")], count: 2, truncated: false)
        #expect(GroupMembers.total(whole) == 3 && GroupMembers.heading(whole) == "2 players + Alex" && GroupMembers.footer(whole) == nil)
        #expect(whole.members.map(GroupMembers.rowTitle) == ["Alex Rivera · Coach", "Maya Chen · You", "Quick Fox"])
        #expect(whole.members[0].face == .photo(name: "Alex Rivera", url: "https://cdn.example/a.jpg"))
        #expect(whole.members[1].face == .generated(name: "Maya Chen") && whole.members[2].face == .generated(name: "Quick Fox"))
        let coachViewing = try details(members: [member("Alex Rivera", me: true, coach: true)], count: 0, truncated: false)
        #expect(GroupMembers.rowTitle(coachViewing.members[0]) == "Alex Rivera · You" && GroupMembers.total(coachViewing) == 1)
        let cut = try details(members: [member("Alex Rivera", coach: true), member("Maya Chen"), member("Sam Okafor")], count: 40, truncated: true)
        #expect(GroupMembers.total(cut) == 41 && GroupMembers.heading(cut) == "40 players + Alex")
        #expect(GroupMembers.footer(cut) == "Showing 3 of 41 members.")
        let onlyHosts = try details(members: [member("Alex Rivera", coach: true), member("Sam Rivera", coach: true)], count: 40, truncated: true)
        #expect(GroupMembers.total(onlyHosts) == nil && GroupMembers.heading(onlyHosts) == "Members")
        #expect(GroupMembers.footer(onlyHosts) == "Showing the first 2 members.")
    }

    @Test func theClassHeadingNamesPlayersOrFamiliesPlusTheCoach() throws {
        func member(_ label: String, coach: Bool = false) -> [String: Any] {
            ["label": label, "photoUrl": NSNull(), "me": false, "coach": coach, "shownAs": "real"]
        }
        func details(kind: String = "offering", juniors: Bool? = nil, families: Int? = nil, count: Int = 6) throws -> GroupDetails {
            var object = Self.details()
            object["kind"] = kind
            object["members"] = [member("Alex Rivera", coach: true), member("Maya Chen")]
            object["memberCount"] = count
            object["membersTruncated"] = false
            if let juniors { object["juniors"] = juniors }
            if let families { object["familyCount"] = families }
            return try Self.decode(GroupDetails.self, object)
        }
        #expect(GroupMembers.heading(try details()) == "6 players + Alex")
        #expect(GroupMembers.heading(try details(juniors: true, families: 5)) == "5 families + Alex")
        #expect(GroupMembers.heading(try details(juniors: true)) == "6 players + Alex")
        #expect(GroupMembers.heading(try details(count: 1)) == "1 player + Alex")
        #expect(GroupMembers.heading(try details(juniors: true, families: 1, count: 1)) == "1 family + Alex")
        #expect(GroupMembers.heading(try details(kind: "group")) == "Members · 7")
    }

    @Test func theOpenedPinIsLookedUpByIdInTheLatestPageSoARemovalOrAReProjectionIsSeen() throws {
        func page(_ items: [[String: Any]]) throws -> GroupRecordPage<PinRecord> {
            try Self.decode(GroupRecordPage<PinRecord>.self, ["items": items, "next": NSNull()])
        }
        func record(_ id: String, label: String = "Alex Rivera", shownAs: String = "real", photo: Any = NSNull()) -> [String: Any] {
            var object = Self.pin(id)
            object["author"] = ["label": label, "photoUrl": photo, "coach": true, "shownAs": shownAs]
            return object
        }
        let before = try page([record("gpn_2"), record("gpn_1")])
        #expect(GroupRecords.pin(withId: "gpn_1", in: before)?.author.label == "Alex Rivera")
        let removed = try page([record("gpn_2")])
        #expect(GroupRecords.pin(withId: "gpn_1", in: removed) == nil)
        #expect(GroupRecords.pin(withId: "gpn_2", in: removed) != nil)
        let reprojected = try page([record("gpn_2"), record("gpn_1", label: "Quick Fox", shownAs: "alias")])
        #expect(GroupRecords.pin(withId: "gpn_1", in: reprojected)?.author.label == "Quick Fox")
        #expect(GroupRecords.pin(withId: "gpn_1", in: reprojected)?.author.face == .generated(name: "Quick Fox"))
        #expect(GroupRecords.pin(withId: "gpn_1", in: before) != GroupRecords.pin(withId: "gpn_1", in: reprojected))
    }

    @Test func aRecordAuthorShowsAPhotoOnlyWhenItIsTheRealAuthorizedOneAndOtherwiseTheGeneratedFace() throws {
        func author(_ shownAs: String, _ photo: Any, label: String = " Alex Rivera ") throws -> GroupRecordAuthor {
            try Self.decode(GroupRecordAuthor.self, ["label": label, "photoUrl": photo, "coach": false, "shownAs": shownAs])
        }
        #expect(try author("real", "https://cdn.example/a.jpg").face == .photo(name: "Alex Rivera", url: "https://cdn.example/a.jpg"))
        #expect(try author("real", NSNull()).face == .generated(name: "Alex Rivera"))
        #expect(try author("real", "   ").face == .generated(name: "Alex Rivera"))
        #expect(try author("alias", "https://cdn.example/a.jpg", label: "Quick Fox").face == .generated(name: "Quick Fox"))
        #expect(try author("alias", NSNull(), label: "Deleted account").face == .generated(name: "Deleted account"))
    }

    private static func pin(_ id: String, kind: String = "announcement", jump: String? = "msg_1") -> [String: Any] {
        ["id": id, "kind": kind, "label": kind == "announcement" ? "Announcement" : "Pinned message", "text": "Court 3 moves to 5:30.",
         "sentAt": "2026-12-03T10:00:00.000Z", "author": author(), "jump": jump.map { ["messageId": $0] } as Any? ?? NSNull()]
    }

    private static func announcement(_ id: String, pinned: Bool = true, jump: String? = "msg_1") -> [String: Any] {
        ["id": id, "label": "Announcement", "text": "Court 3 moves to 5:30.", "sentAt": "2026-12-03T10:00:00.000Z", "author": author(),
         "pinned": pinned, "jump": jump.map { ["messageId": $0] } as Any? ?? NSNull()]
    }

    private static func details(can: [String: Bool] = ["edit": false, "announce": true, "pin": true], ended: Bool = false) -> [String: Any] {
        ["threadId": "cnv_1", "kind": "offering", "title": "Tuesday clinic", "ended": ended, "time": "Tuesdays 5:00 PM",
         "place": ["name": "Courts at Fremont", "note": NSNull()], "description": "Bring water.", "plan": NSNull(),
         "pins": ["items": [pin("gpn_2"), pin("gpn_1", kind: "message", jump: nil)], "next": NSNull()],
         "announcements": ["items": [announcement("gan_1")], "next": "2026-12-03T10:00:00.000000Z~gan_1"],
         "members": [["label": "Alex Rivera", "photoUrl": NSNull(), "me": false, "coach": true, "shownAs": "real", "profile": ["type": "provider", "slug": "alex-rivera"]]],
         "memberCount": 6, "membersTruncated": false, "can": can, "unavailable": ["photos"]]
    }

    @Test func groupDetailsDecodeWithRecordsServerLabelsAndTheCoachCan() throws {
        let value = try Self.decode(GroupDetails.self, Self.details())
        #expect(value.title == "Tuesday clinic" && value.ended == false && value.time == "Tuesdays 5:00 PM")
        #expect(value.place == GroupDetailsPlace(name: "Courts at Fremont", note: nil) && value.description == "Bring water." && value.plan == nil)
        #expect(value.pins.items.map(\.id) == ["gpn_2", "gpn_1"] && value.pins.items.map(\.label) == ["Announcement", "Pinned message"])
        #expect(value.pins.items[0].jump?.messageId == "msg_1" && value.pins.items[1].jump == nil)
        #expect(value.announcements.items.count == 1 && value.announcements.items[0].pinned && value.announcements.next == "2026-12-03T10:00:00.000000Z~gan_1")
        #expect(value.members.count == 1 && value.memberCount == 6 && value.membersTruncated == false)
        #expect(value.can == GroupDetailsCan(edit: false, announce: true, pin: true))
        #expect(GroupRecords.canAnnounce(value) && GroupRecords.canPin(value))
    }

    @Test func aNonCoachOrEndedGroupOffersNoAnnounceOrPinFromTheServerCanAlone() throws {
        let viewer = try Self.decode(GroupDetails.self, Self.details(can: ["edit": false, "announce": false, "pin": false]))
        #expect(!GroupRecords.canAnnounce(viewer) && !GroupRecords.canPin(viewer))
        let ended = try Self.decode(GroupDetails.self, Self.details(can: ["edit": false, "announce": false, "pin": false], ended: true))
        #expect(ended.ended && !GroupRecords.canAnnounce(ended) && !GroupRecords.canPin(ended))
        let coachEndedClaim = try Self.decode(GroupDetails.self, Self.details(can: ["edit": false, "announce": true, "pin": true], ended: true))
        #expect(GroupRecords.canAnnounce(coachEndedClaim), "the client trusts the server flag and does not derive its own rule from ended")
    }

    @Test func announceAndPinAreSeparateServerFlagsAndNeitherImpliesTheOther() throws {
        let pinOnly = try Self.decode(GroupDetails.self, Self.details(can: ["edit": false, "announce": false, "pin": true]))
        #expect(GroupRecords.canPin(pinOnly) && !GroupRecords.canAnnounce(pinOnly))
        let announceOnly = try Self.decode(GroupDetails.self, Self.details(can: ["edit": false, "announce": true, "pin": false]))
        #expect(GroupRecords.canAnnounce(announceOnly) && !GroupRecords.canPin(announceOnly))
    }

    @Test func missingOptionalSourcesAreNilAndNeverFailTheDecode() throws {
        var object = Self.details()
        object["time"] = NSNull(); object["place"] = NSNull(); object["description"] = NSNull(); object["plan"] = NSNull()
        let value = try Self.decode(GroupDetails.self, object)
        #expect(value.time == nil && value.place == nil && value.description == nil && value.plan == nil)
    }

    @Test func aPinChangeDecodesAnAppliedAndAnUnchangedResultWithTheFirstPageOfPins() throws {
        let applied = try Self.decode(PinChange.self, ["unchanged": false, "pinId": "gpn_9", "announcementId": "gan_9", "messageId": "msg_9",
                                                       "pins": ["items": [Self.pin("gpn_9")], "next": NSNull()]])
        #expect(!applied.unchanged && applied.pinId == "gpn_9" && applied.announcementId == "gan_9" && applied.messageId == "msg_9" && applied.pins.items.map(\.id) == ["gpn_9"])
        let noop = try Self.decode(PinChange.self, ["unchanged": true, "pinId": NSNull(), "announcementId": NSNull(), "messageId": NSNull(), "pins": ["items": [], "next": NSNull()]])
        #expect(noop.unchanged && noop.pinId == nil && noop.messageId == nil && noop.pins.items.isEmpty && GroupRecords.pinBar(noop.pins) == nil)
    }

    @Test func anAnchoredWindowDecodesTheRecordedGroupMessageAndFindsItsAnchorIndex() throws {
        let fixture = try #require(FixtureTests.fixtures.first { $0.file == "messages.read.coach.group.json" })
        let data = try #require(try JSONSerialization.jsonObject(with: fixture.data) as? [String: Any])
        let messages = try #require(data["messages"] as? [[String: Any]])
        let id = try #require(messages[0]["id"] as? String)
        let window = try Self.decode(AnchoredWindow.self, ["anchorId": id, "messages": messages, "hasOlder": true, "hasNewer": false])
        #expect(window.messages.count == messages.count && window.anchorIndex == 0 && window.hasOlder && !window.hasNewer)
        let missing = try Self.decode(AnchoredWindow.self, ["anchorId": "msg_unknown", "messages": messages, "hasOlder": false, "hasNewer": false])
        #expect(missing.anchorIndex == nil)
    }

    private static func encoded<T: Encodable>(_ value: T) throws -> [String: Any] {
        try #require(try JSONSerialization.jsonObject(with: JSONEncoder().encode(value)) as? [String: Any])
    }

    @Test func theRequestBodiesCarryExactlyTheContractedKeysAndOmitAbsentOptionals() throws {
        #expect(Set(try Self.encoded(AnnounceInput(threadId: "t", body: "b")).keys) == ["threadId", "body"])
        #expect(Set(try Self.encoded(PinInput(threadId: "t", messageId: "m")).keys) == ["threadId", "messageId"])
        #expect(Set(try Self.encoded(UnpinInput(threadId: "t", pinId: "p")).keys) == ["threadId", "pinId"])
        let pins = try Self.encoded(GroupPinsInput(threadId: "t"))
        #expect(Set(pins.keys) == ["threadId", "which"] && pins["which"] as? String == "pins")
        let more = try Self.encoded(GroupPinsInput(threadId: "t", after: "cursor", limit: 20))
        #expect(Set(more.keys) == ["threadId", "which", "after", "limit"])
        let announcements = try Self.encoded(GroupAnnouncementsInput(threadId: "t"))
        #expect(announcements["which"] as? String == "announcements" && Set(announcements.keys) == ["threadId", "which"])
        #expect(Set(try Self.encoded(ReadAroundInput(threadId: "t", messageId: "m")).keys) == ["threadId", "messageId"])
        #expect(Set(try Self.encoded(ReadAroundInput(threadId: "t", messageId: "m", before: 10, after: 10)).keys) == ["threadId", "messageId", "before", "after"])
        for body in [try Self.encoded(AnnounceInput(threadId: "t", body: "b")), pins, announcements] { #expect(body["chatBoundary"] == nil) }
    }

    @Test func theCommandsUseTheContractedNames() {
        #expect(Call<ThreadIdInput, GroupDetails>.getThreadDetails.operation.name == "getThreadDetails")
        #expect(Call<AnnounceInput, PinChange>.announce.operation.name == "announce")
        #expect(Call<PinInput, PinChange>.pinMessage.operation.name == "pinMessage")
        #expect(Call<UnpinInput, PinChange>.unpinMessage.operation.name == "unpinMessage")
        #expect(Call<GroupPinsInput, GroupRecordPage<PinRecord>>.listThreadRecords.operation.name == "listThreadRecords")
        #expect(Call<GroupAnnouncementsInput, GroupRecordPage<AnnouncementRecord>>.listThreadRecords.operation.name == "listThreadRecords")
        #expect(Call<ReadAroundInput, AnchoredWindow>.listMessagesAround.operation.name == "listMessagesAround")
    }

    @Test func aJumpExistsOnlyWhenTheServerReturnedANonBlankMessageId() {
        #expect(GroupRecords.jumpTarget(GroupJump(messageIdForTest: "msg_1")) == "msg_1")
        #expect(GroupRecords.jumpTarget(nil) == nil)
        #expect(GroupRecords.jumpTarget(GroupJump(messageIdForTest: "")) == nil)
        #expect(GroupRecords.jumpTarget(GroupJump(messageIdForTest: "   ")) == nil)
    }

    @Test func thePinBarShowsTheNewestPinAndSaysWhetherThereAreMore() throws {
        let one = try Self.decode(GroupRecordPage<PinRecord>.self, ["items": [Self.pin("gpn_1")], "next": NSNull()])
        let two = try Self.decode(GroupRecordPage<PinRecord>.self, ["items": [Self.pin("gpn_2"), Self.pin("gpn_1")], "next": NSNull()])
        let paged = try Self.decode(GroupRecordPage<PinRecord>.self, ["items": [Self.pin("gpn_1")], "next": "cursor"])
        let none = try Self.decode(GroupRecordPage<PinRecord>.self, ["items": [], "next": NSNull()])
        #expect(GroupRecords.pinBar(none) == nil)
        #expect(GroupRecords.pinBar(one)?.pin.id == "gpn_1" && GroupRecords.pinBar(one)?.more == false)
        #expect(GroupRecords.pinBar(two)?.pin.id == "gpn_2" && GroupRecords.pinBar(two)?.more == true)
        #expect(GroupRecords.pinBar(paged)?.more == true)
    }

    @Test func morePagesAppendWithoutDuplicatesAndTakeTheNewCursor() throws {
        let first = try Self.decode(GroupRecordPage<PinRecord>.self, ["items": [Self.pin("gpn_3"), Self.pin("gpn_2")], "next": "c1"])
        let second = try Self.decode(GroupRecordPage<PinRecord>.self, ["items": [Self.pin("gpn_2"), Self.pin("gpn_1")], "next": NSNull()])
        let merged = first.appending(second)
        #expect(merged.items.map(\.id) == ["gpn_3", "gpn_2", "gpn_1"] && merged.next == nil)
    }

    @Test func theAnnounceDraftIsTrimmedAndRefusedWhenEmptyOrOverTheServerLimit() {
        #expect(GroupRecords.announceBody("  Court 3 moves.  ") == "Court 3 moves.")
        #expect(GroupRecords.announceBody("") == nil && GroupRecords.announceBody("   \n ") == nil)
        #expect(GroupRecords.announceBody(String(repeating: "a", count: 4000)) != nil)
        #expect(GroupRecords.announceBody(String(repeating: "a", count: 4001)) == nil)
    }

    @Test func theApprovedAnnounceCopyOmitsEveryoneIsNotifiedAndNothingElseIsInvented() {
        #expect(GroupAnnounceCopy.helper == "Posts and pins the announcement in Chat.")
        #expect(GroupAnnounceCopy.success == "Announced and pinned.")
        #expect(!GroupAnnounceCopy.helper.contains("Everyone is notified") && !GroupAnnounceCopy.success.contains("Everyone is notified"))
    }
}

extension GroupJump {
    init(messageIdForTest id: String) {
        self = try! JSONDecoder().decode(GroupJump.self, from: Data("{\"messageId\":\"\(id)\"}".utf8))
    }
}
