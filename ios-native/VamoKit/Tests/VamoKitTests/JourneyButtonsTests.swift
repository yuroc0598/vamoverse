import Foundation
import Testing
@testable import VamoKit

struct JourneyButtonsTests {
    static func entry(_ name: String) throws -> V1DriftTests.Entry {
        try #require(V1DriftTests.manifest.operations.first { $0.name == name }, "no manifest for \(name)")
    }

    static func fields(_ input: some Encodable) throws -> [String: Any] {
        let data = try VamoJSON.encoder().encode(input)
        let dict = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
        return dict
    }

    static func action(_ json: [String: Any]) throws -> TodoList.Action {
        let data = try JSONSerialization.data(withJSONObject: json)
        return try VamoJSON.decoder().decode(TodoList.Action.self, from: data)
    }

    static func rosterEntry(_ json: [String: Any]) throws -> RosterEntry {
        let data = try JSONSerialization.data(withJSONObject: json)
        return try VamoJSON.decoder().decode(RosterEntry.self, from: data)
    }

    static func rosterJSON(bookingId: String, playerId: String? = "ply_1", status: String, attendance: Bool = true) -> [String: Any] {
        var entry: [String: Any] = [
            "bookingId": bookingId, "playerName": "Test Player", "junior": false,
            "status": status, "paymentStatus": "unpaid", "priceCents": 2000,
            "actions": ["markPaid": false, "waive": false, "remind": false, "remove": false,
                        "approve": false, "decline": false, "attendance": attendance, "refundSent": false],
        ]
        if let playerId { entry["playerId"] = playerId }
        return entry
    }

    static func bookingAction(key: String, label: String, bookingId: String, call: String, confirm: [String: String]? = nil) -> [String: Any] {
        var action: [String: Any] = [
            "key": key, "label": label, "style": "primary",
            "command": call, "input": ["bookingId": bookingId],
            "request": ["method": "POST", "path": "/v1/coach/bookings/\(bookingId)/\(key == "admit" ? "admit" : key == "approve" ? "approve" : "decline")", "body": [:]],
        ]
        if let confirm { action["confirm"] = confirm }
        return action
    }

    @Test func approveTodoActionBuildsApproveCall() throws {
        let action = try Self.action(Self.bookingAction(key: "approve", label: "Let in", bookingId: "bkg_1", call: "bookings.approve"))
        let planned = TodoActionPlan.plan(action, confirmed: true)
        guard case .run(let request) = planned else { Issue.record("approve did not plan a run"); return }
        #expect(request.method == "POST")
        #expect(request.path == "/v1/coach/bookings/bkg_1/approve")
        #expect(Operation.approveBooking.path == "/v1/coach/bookings/{bookingId}/approve")
        #expect(Operation.approveBooking.method == .post)
        let described = try Self.entry("approveBooking")
        #expect(described.fields.map(\.name).contains("bookingId"))
        #expect(request.body == .object([:]))
    }

    @Test func declineTodoActionConfirmsThenBuildsDeclineCall() throws {
        let action = try Self.action(Self.bookingAction(key: "decline", label: "Decline", bookingId: "bkg_2", call: "bookings.decline",
            confirm: ["text": "Turn down Sam?", "confirmLabel": "Decline"]))
        guard case .confirm(let shown) = TodoActionPlan.plan(action, confirmed: false) else { Issue.record("decline skipped confirm"); return }
        #expect(shown.confirmLabel == "Decline")
        let planned = TodoActionPlan.plan(action, confirmed: true)
        guard case .run(let request) = planned else { Issue.record("decline did not plan a run"); return }
        #expect(request.method == "POST")
        #expect(Operation.declineBooking.path == "/v1/coach/bookings/{bookingId}/decline")
        let described = try Self.entry("declineBooking")
        #expect(described.fields.map(\.name).contains("bookingId"))
    }

    @Test func admitTodoActionConfirmsThenBuildsAdmitCall() throws {
        let action = try Self.action(Self.bookingAction(key: "admit", label: "Let in", bookingId: "bkg_3", call: "bookings.admit",
            confirm: ["text": "Admit Robin anyway?", "confirmLabel": "Let in"]))
        guard case .confirm = TodoActionPlan.plan(action, confirmed: false) else { Issue.record("admit skipped confirm"); return }
        let planned = TodoActionPlan.plan(action, confirmed: true)
        guard case .run(let request) = planned else { Issue.record("admit did not plan a run"); return }
        #expect(request.method == "POST")
        #expect(Operation.admitBooking.path == "/v1/coach/bookings/{bookingId}/admit")
        let described = try Self.entry("admitBooking")
        #expect(described.fields.map(\.name).contains("bookingId"))
    }

    @Test func attendanceSaveWritesChangedOnly() throws {
        let roster = try [
            Self.rosterEntry(Self.rosterJSON(bookingId: "b1", status: "confirmed")),
            Self.rosterEntry(Self.rosterJSON(bookingId: "b2", status: "attended")),
            Self.rosterEntry(Self.rosterJSON(bookingId: "b3", status: "confirmed", attendance: false)),
        ]
        let writes = SessionAttendancePlan.writes(roster: roster, present: ["b1", "b2"])
        #expect(writes.map(\.bookingId) == ["b1"])
        #expect(writes.first?.outcome == "attended")
        let absent = SessionAttendancePlan.writes(roster: roster, present: [])
        #expect(absent.map(\.bookingId) == ["b1", "b2"])
        #expect(absent.allSatisfy { $0.outcome == "no_show" })
        let input = AttendanceInput(bookingId: "b1", outcome: "attended")
        let sent = try Self.fields(input)
        let described = try Self.entry("setAttendance")
        for field in described.fields where field.required {
            #expect(sent.keys.contains(field.name), "setAttendance misses \(field.name)")
        }
        #expect(Operation.setAttendance.method == .put)
        #expect(Operation.setAttendance.pathFields.contains("bookingId"))
    }

    @Test func attendanceUngatedCountsSeatedOnly() throws {
        let roster = try [
            Self.rosterEntry(Self.rosterJSON(bookingId: "b1", status: "confirmed")),
            Self.rosterEntry(Self.rosterJSON(bookingId: "b2", status: "attended")),
            Self.rosterEntry(Self.rosterJSON(bookingId: "b3", status: "confirmed", attendance: false)),
            Self.rosterEntry(Self.rosterJSON(bookingId: "b4", status: "invited")),
        ]
        #expect(SessionAttendancePlan.seated(roster).map(\.bookingId) == ["b1", "b2", "b3"])
        #expect(SessionAttendancePlan.recorded(roster) == false)
        #expect(SessionAttendancePlan.came(roster) == 1)
        let writes = SessionAttendancePlan.writesUngated(roster: SessionAttendancePlan.seated(roster), present: ["b1", "b2", "b3"])
        #expect(writes.map(\.bookingId) == ["b1", "b3"])
        let done = try [
            Self.rosterEntry(Self.rosterJSON(bookingId: "b1", status: "attended")),
            Self.rosterEntry(Self.rosterJSON(bookingId: "b2", status: "no_show")),
        ]
        #expect(SessionAttendancePlan.recorded(done) == true)
        #expect(SessionAttendancePlan.came(done) == 1)
    }

    @Test func lessonNoteSavesToPresentChangedOnly() throws {
        let roster = try [
            Self.rosterEntry(Self.rosterJSON(bookingId: "b1", playerId: "ply_1", status: "attended")),
            Self.rosterEntry(Self.rosterJSON(bookingId: "b2", playerId: "ply_2", status: "attended")),
            Self.rosterEntry(Self.rosterJSON(bookingId: "b3", playerId: nil, status: "attended")),
        ]
        let fresh = LessonNotePlan.recipients(roster: roster, present: ["b1", "b2", "b3"], notes: ["ply_1": "", "ply_2": ""], text: "Cover toss", lastSaved: "")
        #expect(fresh == ["ply_1", "ply_2"])
        let repeatSave = LessonNotePlan.recipients(roster: roster, present: ["b1", "b2"], notes: ["ply_1": "Cover toss", "ply_2": ""], text: "Cover toss", lastSaved: "Cover toss")
        #expect(repeatSave == ["ply_2"])
        let input = LessonSaveNoteInput(sessionId: "ses_1", playerId: "ply_1", note: "Cover toss")
        let sent = try Self.fields(input)
        let described = try Self.entry("setLessonNote")
        for field in described.fields where field.required {
            #expect(sent.keys.contains(field.name), "setLessonNote misses \(field.name)")
        }
        #expect(Operation.setLessonNote.method == .put)
        #expect(Set(Operation.setLessonNote.pathFields) == ["sessionId", "playerId"])
    }

    @Test func hoursAddBuildsDescribedInput() throws {
        let input = AvailabilityAddInput(date: "2026-12-30", startsAt: Date(timeIntervalSince1970: 1_797_000_000),
            endsAt: Date(timeIntervalSince1970: 1_797_003_600), recurrence: .weekly,
            court: .defaultCourt, revision: 7, role: nil)
        let sent = try Self.fields(input)
        let described = try Self.entry("addAvailability")
        for field in described.fields where field.required {
            #expect(sent.keys.contains(field.name), "addAvailability misses \(field.name)")
        }
        #expect(Operation.addAvailability.method == .post)
        #expect(Operation.addAvailability.path == "/v1/coach/availability")
    }

    @Test func studentByPhoneBuildsDescribedInput() throws {
        let input = SessionInvitePhoneInput(sessionId: "ses_1", phone: "+14155550202")
        let sent = try Self.fields(input)
        let described = try Self.entry("invitePhoneToSession")
        for field in described.fields where field.required {
            #expect(sent.keys.contains(field.name), "invitePhoneToSession misses \(field.name)")
        }
        #expect(Operation.invitePhoneToSession.method == .post)
        #expect(Operation.invitePhoneToSession.pathFields.contains("sessionId"))
    }
}
