import Foundation
import Testing
@testable import VamoKit

struct GroupDetailsEditTests {
    private static func details(threadId: String = "cnv_1", time: Any = "Tuesdays 5:00 PM", place: Any = ["name": "Courts at Fremont", "note": "Court 4"], description: Any = "Bring water.", plan: Any = "Serves, then points", edit: Bool = true, ended: Bool = false) throws -> GroupDetails {
        let object: [String: Any] = ["threadId": threadId, "kind": "offering", "title": "Tuesday clinic", "ended": ended, "time": time, "place": place,
                                     "description": description, "plan": plan, "pins": ["items": [], "next": NSNull()], "announcements": ["items": [], "next": NSNull()],
                                     "members": [], "memberCount": 0, "membersTruncated": false, "can": ["edit": edit, "announce": true, "pin": true], "unavailable": ["photos"]]
        return try VamoJSON.decoder().decode(GroupDetails.self, from: JSONSerialization.data(withJSONObject: object))
    }

    private static func draft(time: String = "Sat 9 AM", place: String = "Courts", description: String = "", plan: String = "", note: String? = nil) -> GroupDetailsEditDraft {
        GroupDetailsEditDraft(time: time, place: place, description: description, plan: plan, placeNote: note)
    }

    private static func decodeSaved(_ json: String, status: Int = 200) -> Result<GroupDetailsSaved, APIError> {
        do { return .success(try APIClient.decode(Data(json.utf8), status: status, label: "messages.updateGroupDetails")) } catch { return .failure(error) }
    }

    private actor Calls {
        private var log: [String] = []
        func add(_ name: String) { log.append(name) }
        func all() -> [String] { log }
    }

    @Test func theFormPrefillsFromTheCurrentDetailsAndCarriesTheExistingNoteWithoutEditingIt() throws {
        let value = GroupDetailsEditDraft(details: try Self.details())
        #expect(value.time == "Tuesdays 5:00 PM" && value.place == "Courts at Fremont" && value.description == "Bring water." && value.plan == "Serves, then points")
        #expect(value.placeNote == "Court 4" && value.normalizedNote == "Court 4")
        let empty = GroupDetailsEditDraft(details: try Self.details(time: NSNull(), place: NSNull(), description: NSNull(), plan: NSNull()))
        #expect(empty == GroupDetailsEditDraft(time: "", place: "", description: "", plan: "", placeNote: nil))
        let noNote = GroupDetailsEditDraft(details: try Self.details(place: ["name": "Courts at Fremont", "note": NSNull()]))
        #expect(noNote.placeNote == nil && noNote.normalizedNote == nil)
    }

    @Test func timeAndPlaceAreRequiredAfterTrimmingAndEveryFieldHasItsLimit() {
        for blank in ["", " ", "\n", " \t\n "] {
            #expect(Self.draft(time: blank).problem(.time) == .blank && !Self.draft(time: blank).isValid, "time \(blank.debugDescription)")
            #expect(Self.draft(place: blank).problem(.place) == .blank && !Self.draft(place: blank).isValid, "place \(blank.debugDescription)")
        }
        #expect(Self.draft(time: String(repeating: "a", count: 120)).problem(.time) == nil)
        #expect(Self.draft(time: String(repeating: "a", count: 121)).problem(.time) == .tooLong(120))
        #expect(Self.draft(place: String(repeating: "a", count: 120)).problem(.place) == nil)
        #expect(Self.draft(place: String(repeating: "a", count: 121)).problem(.place) == .tooLong(120))
        #expect(Self.draft(description: String(repeating: "a", count: 4000)).problem(.description) == nil)
        #expect(Self.draft(description: String(repeating: "a", count: 4001)).problem(.description) == .tooLong(4000))
        #expect(Self.draft(plan: String(repeating: "a", count: 2000)).problem(.plan) == nil)
        #expect(Self.draft(plan: String(repeating: "a", count: 2001)).problem(.plan) == .tooLong(2000))
        #expect(Self.draft(description: "", plan: "").problem(.description) == nil && Self.draft(description: "  ", plan: "\n").problem(.plan) == nil)
        #expect(Self.draft(note: String(repeating: "n", count: 501)).isValid == false && Self.draft(note: String(repeating: "n", count: 500)).isValid)
        #expect(Self.draft().isValid)
    }

    @Test func theInputTrimsSendsNullForBlankDescriptionPlanAndAbsentNoteAndRefusesAnInvalidDraft() {
        let full = Self.draft(time: "  Sat 9 AM ", place: " Courts ", description: " Drills ", plan: "\nServe\n", note: " Court 4 ").input(threadId: "cnv_1")
        #expect(full == GroupDetailsEditInput(threadId: "cnv_1", time: "Sat 9 AM", placeName: "Courts", placeNote: "Court 4", description: "Drills", plan: "Serve"))
        let cleared = Self.draft(description: "  ", plan: "", note: "   ").input(threadId: "cnv_1")
        #expect(cleared == GroupDetailsEditInput(threadId: "cnv_1", time: "Sat 9 AM", placeName: "Courts", placeNote: nil, description: nil, plan: nil))
        #expect(Self.draft(time: " ").input(threadId: "cnv_1") == nil && Self.draft(place: "").input(threadId: "cnv_1") == nil)
        #expect(Self.draft(plan: String(repeating: "a", count: 2001)).input(threadId: "cnv_1") == nil)
        #expect(Self.draft(description: String(repeating: "a", count: 4001)).input(threadId: "cnv_1") == nil)
        #expect(Self.draft(note: String(repeating: "n", count: 501)).input(threadId: "cnv_1") == nil)
    }

    @Test func theLimitsAreTheServersExactOnesAndTheirTypedMessageNamesTheLimit() {
        #expect(GroupDetailsEditDraft.timeLimit == 120 && GroupDetailsEditDraft.placeLimit == 120 && GroupDetailsEditDraft.noteLimit == 500)
        #expect(GroupDetailsEditDraft.descriptionLimit == 4000 && GroupDetailsEditDraft.planLimit == 2000)
        #expect(GroupDetailsEditCopy.tooLong(4000) == "Use 4000 characters or fewer.")
    }

    @Test func aMaxLengthInheritedNoteAndPublishedDescriptionPrefillAndStayEncodableWhenOnlyTheTimeChanges() throws {
        let note = String(repeating: "n", count: 500)
        let description = String(repeating: "d", count: 4000)
        let loaded = try Self.details(place: ["name": "Courts at Fremont", "note": note], description: description, plan: NSNull())
        var draft = GroupDetailsEditDraft(details: loaded)
        #expect(draft.placeNote == note && draft.description == description && draft.isValid)
        draft.time = "Sat 9:00-10:30 AM"
        #expect(draft.isValid && draft.problem(.description) == nil && draft.problem(.place) == nil)
        let input = try #require(draft.input(threadId: "cnv_1"))
        #expect(input == GroupDetailsEditInput(threadId: "cnv_1", time: "Sat 9:00-10:30 AM", placeName: "Courts at Fremont", placeNote: note, description: description, plan: nil))
        let body = try JSONEncoder().encode(input)
        let object = try #require(try JSONSerialization.jsonObject(with: body) as? [String: Any])
        let place = try #require(object["place"] as? [String: Any])
        #expect((place["note"] as? String)?.count == 500 && (object["description"] as? String)?.count == 4000 && object["plan"] is NSNull)
        #expect(place["note"] as? String == note && object["description"] as? String == description)
    }

    @Test func theNoteIsNeverTruncatedOrEditedAndOnlyAnOverlongOneBlocksTheForm() throws {
        let tooLong = String(repeating: "n", count: 501)
        let draft = GroupDetailsEditDraft(details: try Self.details(place: ["name": "Courts", "note": tooLong]))
        #expect(draft.placeNote == tooLong && draft.normalizedNote == tooLong && !draft.isValid && draft.input(threadId: "cnv_1") == nil)
        let padded = GroupDetailsEditDraft(time: "t", place: "p", description: "", plan: "", placeNote: "  " + String(repeating: "n", count: 500) + "  ")
        #expect(padded.isValid && padded.normalizedNote?.count == 500)
    }

    @Test func aMaxLengthSaveStillNeverReSavesAndNeverReadsAfterASwitch() async throws {
        let note = String(repeating: "n", count: 500)
        var draft = GroupDetailsEditDraft(details: try Self.details(place: ["name": "Courts", "note": note], description: String(repeating: "d", count: 4000)))
        draft.time = "Sat 9 AM"
        let input = try #require(draft.input(threadId: "cnv_1"))
        let calls = Calls()
        let gate = Gate()
        let outcome = await GroupDetailsEdit.run(threadId: "cnv_1",
                                                 save: Self.bound(gate, calls, "save") { await gate.close(); _ = input; return GroupDetailsSaved(changed: true) },
                                                 read: Self.bound(gate, calls, "read") { try Self.details() })
        #expect(outcome == .savedButRefreshFailed(changed: true))
        #expect(await calls.all() == ["save"])
        let blocked = Gate()
        await blocked.close()
        let before = Calls()
        let none = await GroupDetailsEdit.run(threadId: "cnv_1", save: Self.bound(blocked, before, "save") { GroupDetailsSaved(changed: true) }, read: Self.bound(blocked, before, "read") { try Self.details() })
        let sentWhileBlocked = await before.all()
        #expect(none == .notSent && sentWhileBlocked.isEmpty)
    }

    @Test func theWireCarriesAllFiveFieldsWithExplicitNullsAndNothingElse() throws {
        let value = GroupDetailsEditInput(threadId: "cnv_1", time: "Sat 9 AM", placeName: "Courts", placeNote: nil, description: nil, plan: nil)
        let object = try #require(try JSONSerialization.jsonObject(with: JSONEncoder().encode(value)) as? [String: Any])
        #expect(Set(object.keys) == ["threadId", "time", "place", "description", "plan"])
        #expect(object["threadId"] as? String == "cnv_1" && object["time"] as? String == "Sat 9 AM")
        #expect(object["description"] is NSNull && object["plan"] is NSNull)
        let place = try #require(object["place"] as? [String: Any])
        #expect(Set(place.keys) == ["name", "note"] && place["name"] as? String == "Courts" && place["note"] is NSNull)
        let filled = GroupDetailsEditInput(threadId: "cnv_1", time: "t", placeName: "p", placeNote: "n", description: "d", plan: "x")
        let sent = try #require(try JSONSerialization.jsonObject(with: JSONEncoder().encode(filled)) as? [String: Any])
        #expect(sent["description"] as? String == "d" && sent["plan"] as? String == "x" && (sent["place"] as? [String: Any])?["note"] as? String == "n")
        #expect(Command<GroupDetailsEditInput, GroupDetailsSaved>.messagesUpdateGroupDetails.name == "messages.updateGroupDetails")
    }

    @Test func onlyAWellFormedChangedFlagConfirmsASaveAndEverythingElseIsAFailureOfTheResponse() {
        #expect(Self.decodeSaved(#"{"data":{"changed":true}}"#) == .success(GroupDetailsSaved(changed: true)))
        #expect(Self.decodeSaved(#"{"data":{"changed":false}}"#) == .success(GroupDetailsSaved(changed: false)))
        for bad in [#"{"data":{}}"#, #"{"data":{"changed":"yes"}}"#, #"{"data":{"changed":1}}"#, #"{"data":null}"#, #"{"data":[]}"#, #"{"data":true}"#, #"{}"#, "nope", ""] {
            guard case .failure(let error) = Self.decodeSaved(bad) else { Issue.record("decoded \(bad)"); continue }
            #expect(error.code == "decoding" && error.mayHaveCommitted, "\(bad)")
        }
        guard case .failure(let refused) = Self.decodeSaved(#"{"error":{"code":"forbidden","message":"Only the owner can edit.","details":{"reason":"group_ended"}}}"#, status: 403) else { Issue.record("expected a refusal"); return }
        #expect(refused.code == "forbidden" && refused.status == 403 && refused.reason == "group_ended" && !refused.mayHaveCommitted)
    }

    @Test func editIsOfferedOnlyForTheServersEditCapabilityOnAnUnendedGroup() throws {
        #expect(GroupDetailsEdit.canEdit(try Self.details(edit: true)))
        #expect(!GroupDetailsEdit.canEdit(try Self.details(edit: false)))
        #expect(!GroupDetailsEdit.canEdit(try Self.details(edit: true, ended: true)))
        #expect(!GroupDetailsEdit.canEdit(try Self.details(edit: false, ended: true)))
    }

    private actor Gate {
        private var open = true
        func close() { open = false }
        func isOpen() -> Bool { open }
    }

    private static func bound<T: Sendable>(_ gate: Gate, _ calls: Calls, _ name: String, _ result: @escaping @Sendable () async throws -> T) -> @Sendable () async throws -> T {
        {
            guard await gate.isOpen() else { throw APIError.superseded }
            await calls.add(name)
            return try await result()
        }
    }

    @Test func theEditEntryIsOfferedOnlyForTheLoadedContextThatStillMatchesTheCurrentViewerThreadAndGeneration() throws {
        let opened = GroupContext(userId: "u1", threadId: "cnv_1", signInGeneration: 3)
        let owner = try Self.details(edit: true)
        #expect(GroupDetailsEdit.offered(owner, loaded: opened, current: GroupContext(userId: "u1", threadId: "cnv_1", signInGeneration: 3)))
        for current in [GroupContext(userId: "u2", threadId: "cnv_1", signInGeneration: 3), GroupContext(userId: "u1", threadId: "cnv_2", signInGeneration: 3),
                        GroupContext(userId: "u1", threadId: "cnv_1", signInGeneration: 4), GroupContext(userId: nil, threadId: "cnv_1", signInGeneration: 3)] {
            #expect(!GroupDetailsEdit.offered(owner, loaded: opened, current: current), "\(current)")
        }
        #expect(!GroupDetailsEdit.offered(try Self.details(edit: false), loaded: opened, current: opened))
        #expect(!GroupDetailsEdit.offered(try Self.details(edit: true, ended: true), loaded: opened, current: opened))
        #expect(!GroupDetailsEdit.offered(try Self.details(threadId: "cnv_other", edit: true), loaded: opened, current: opened))
    }

    @Test func aSwitchBeforeDispatchSendsNothingAndReadsNothing() async throws {
        let calls = Calls()
        let gate = Gate()
        await gate.close()
        let outcome = await GroupDetailsEdit.run(threadId: "cnv_1",
                                                 save: Self.bound(gate, calls, "save") { GroupDetailsSaved(changed: true) },
                                                 read: Self.bound(gate, calls, "read") { try Self.details() })
        #expect(outcome == .notSent)
        #expect(await calls.all().isEmpty)
    }

    @Test func aSwitchBetweenTheSaveAndTheReadNeverReadsForTheNewViewerAndNeverReSaves() async throws {
        let calls = Calls()
        let gate = Gate()
        let outcome = await GroupDetailsEdit.run(threadId: "cnv_1",
                                                 save: Self.bound(gate, calls, "save") { await gate.close(); return GroupDetailsSaved(changed: true) },
                                                 read: Self.bound(gate, calls, "read") { try Self.details() })
        #expect(outcome == .savedButRefreshFailed(changed: true))
        #expect(await calls.all() == ["save"])
    }

    @Test func aSwitchAfterALostSaveResponseSkipsTheReconcileReadAndNeverReSaves() async throws {
        let calls = Calls()
        let gate = Gate()
        let outcome = await GroupDetailsEdit.run(threadId: "cnv_1",
                                                 save: Self.bound(gate, calls, "save") { await gate.close(); throw APIError(code: "network", message: "Offline.", status: 0) },
                                                 read: Self.bound(gate, calls, "read") { try Self.details() })
        #expect(outcome == .unconfirmed(reconciled: nil))
        #expect(await calls.all() == ["save"])
    }

    @Test func aReadForAnotherThreadIsNeverAdoptedAfterASaveOrAfterALostResponse() async throws {
        let other = try Self.details(threadId: "cnv_other", plan: "Someone else")
        let acknowledged = Calls()
        let first = await GroupDetailsEdit.run(threadId: "cnv_1", save: { await acknowledged.add("save"); return GroupDetailsSaved(changed: true) }, read: { await acknowledged.add("read"); return other })
        #expect(first == .savedButRefreshFailed(changed: true))
        #expect(await acknowledged.all() == ["save", "read"])
        let lost = Calls()
        let second = await GroupDetailsEdit.run(threadId: "cnv_1", save: { await lost.add("save"); throw APIError(code: "decoding", message: "Bad.", status: 200) }, read: { await lost.add("read"); return other })
        #expect(second == .unconfirmed(reconciled: nil))
        #expect(await lost.all() == ["save", "read"])
        #expect(GroupDetailsEdit.verified(other, threadId: "cnv_1") == nil && GroupDetailsEdit.verified(other, threadId: "cnv_other") == other)
    }

    @Test func anAcknowledgedSaveIsFollowedByOneSeparateReadAndTheScreenTakesTheReadNotTheDraft() async throws {
        let calls = Calls()
        let fresh = try Self.details(time: "Sat 9:00-10:30 AM", plan: "From the server")
        for changed in [true, false] {
            let outcome = await GroupDetailsEdit.run(threadId: "cnv_1", save: { await calls.add("save"); return GroupDetailsSaved(changed: changed) }, read: { await calls.add("read"); return fresh })
            #expect(outcome == .saved(fresh, changed: changed))
        }
        #expect(await calls.all() == ["save", "read", "save", "read"])
    }

    @Test func aTypedRefusalKeepsTheDraftReadsNothingAndNeverRetries() async throws {
        for status in [400, 401, 403, 404, 409] {
            let calls = Calls()
            let error = APIError(code: "refused", message: "No.", status: status, details: .object(["reason": .string("invalid_input")]))
            let outcome = await GroupDetailsEdit.run(threadId: "cnv_1", save: { await calls.add("save"); throw error }, read: { await calls.add("read"); return try Self.details() })
            #expect(outcome == .rejected(error), "\(status)")
            #expect(await calls.all() == ["save"], "\(status)")
        }
    }

    @Test func anAcknowledgedSaveWithAFailedReadIsSavedButReadFailedAndNeverReSavesOrReadsTwice() async throws {
        let calls = Calls()
        let outcome = await GroupDetailsEdit.run(threadId: "cnv_1", save: { await calls.add("save"); return GroupDetailsSaved(changed: true) },
                                                 read: { await calls.add("read"); throw APIError(code: "network", message: "Offline.", status: 0) })
        #expect(outcome == .savedButRefreshFailed(changed: true))
        #expect(await calls.all() == ["save", "read"])
    }

    @Test func aLostOrMalformedSaveResponseIsUnconfirmedAndIsReconciledByOneReadWithoutAReSave() async throws {
        let fresh = try Self.details(plan: "Landed")
        let lost: [any Error] = [APIError(code: "network", message: "Offline.", status: 0), APIError(code: "internal", message: "Server error.", status: 502),
                                 APIError(code: "decoding", message: "Bad response.", status: 200), URLError(.timedOut)]
        for failure in lost {
            let calls = Calls()
            let reconciled = await GroupDetailsEdit.run(threadId: "cnv_1", save: { await calls.add("save"); throw failure }, read: { await calls.add("read"); return fresh })
            #expect(reconciled == .unconfirmed(reconciled: fresh))
            #expect(await calls.all() == ["save", "read"])
            let unread = Calls()
            let unknown = await GroupDetailsEdit.run(threadId: "cnv_1", save: { await unread.add("save"); throw failure }, read: { await unread.add("read"); throw APIError(code: "network", message: "Offline.", status: 0) })
            #expect(unknown == .unconfirmed(reconciled: nil))
            #expect(await unread.all() == ["save", "read"])
        }
    }
}
