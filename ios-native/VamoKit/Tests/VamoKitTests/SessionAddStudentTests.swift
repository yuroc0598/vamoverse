import Foundation
import Testing
@testable import VamoKit

struct SessionAddStudentTests {
    private static let root: URL = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        return directory.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String {
        (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test func addedSummaryCountsLessonsAndSkips() {
        #expect(SessionAddStudent.addedSummary(added: 1, skipped: 0) == "Added to 1 lesson.")
        #expect(SessionAddStudent.addedSummary(added: 3, skipped: 0) == "Added to 3 lessons.")
        #expect(SessionAddStudent.addedSummary(added: 2, skipped: 1) == "Added to 2 lessons. 1 skipped (full or not eligible).")
    }

    private static func results(_ json: String) -> [PlayersAdded.Result] {
        try! VamoJSON.decoder().decode(PlayersAdded.self, from: Data(json.utf8)).results
    }

    @Test func addedDetailNamesLessonsSkippedAndInvited() {
        let all = Self.results(#"{"added":3,"results":[{"sessionId":"s1","status":"booked"},{"sessionId":"s2","status":"booked"},{"sessionId":"s3","status":"booked"}],"message":null}"#)
        #expect(SessionAddStudent.addedDetail(name: "Sarah Patel", added: 3, results: all) == "Added Sarah Patel to 3 lessons.")
        let some = Self.results(#"{"added":2,"results":[{"sessionId":"s1","status":"booked"},{"sessionId":"s2","status":"booked"},{"sessionId":"s3","status":"skipped","reason":"full","message":"Leo Kim wasn’t added to Tue, Dec 8: that lesson is full."}],"message":null}"#)
        #expect(SessionAddStudent.addedDetail(name: "Leo Kim", added: 2, results: some) == "Added Leo Kim to 2 lessons. Leo Kim wasn’t added to Tue, Dec 8: that lesson is full.")
        let held = Self.results(#"{"added":1,"results":[{"sessionId":"s1","status":"invited"}],"message":null}"#)
        #expect(SessionAddStudent.addedDetail(name: "Leo Kim", added: 1, results: held) == "Added Leo Kim. Leo needs to confirm.")
        let none = Self.results(#"{"added":0,"results":[{"sessionId":"s1","status":"skipped","reason":"full","message":"Leo Kim wasn’t added to Tue, Dec 8: that lesson is full."}],"message":null}"#)
        #expect(SessionAddStudent.addedDetail(name: "Leo Kim", added: 0, results: none) == "Leo Kim wasn’t added to Tue, Dec 8: that lesson is full.")
    }

    @Test(.enabled(if: !SessionAddStudentTests.source("ManageSessionScreen.swift").isEmpty)) func tappingARowAddsImmediatelyWithNoStagedPick() {
        let manage = Self.source("ManageSessionScreen.swift")
        #expect(manage.contains("onPick: { pick in\n                add(pick)\n            }"))
        #expect(manage.contains("guard let pid = pick.playerId, clients.contains(where: { $0.playerId == pid }), addingId.isEmpty else { return }"))
        #expect(manage.contains(".addPlayerToSession, input)"))
        #expect(manage.contains("SessionAddStudent.addedSummary(added: result.added, skipped: skipped)"))
        #expect(!manage.contains("manage.addPlayer.picked"))
        #expect(!manage.contains("manage.addPlayer.add"))
        #expect(manage.contains("manage.addPlayer.weekly"))
    }

    @Test(.enabled(if: !SessionAddStudentTests.source("ManageSessionScreen.swift").isEmpty)) func groupSessionsAndCampPagesAlwaysShowACheckInAction() {
        let manage = Self.source("ManageSessionScreen.swift")
        for token in ["Section(header: SageHeader(\"Attendance\"))", ".accessibilityIdentifier(\"manage.checkin\")", ".accessibilityIdentifier(\"manage.checkinLocked\")", ".sheet(isPresented: $checkingIn) { SessionAttendanceScreen(sessionId: s.id) }"] {
            #expect(manage.contains(token), "\(token)")
        }
        let sheet = Self.source("SessionAttendanceScreen.swift")
        for token in ["struct SessionAttendanceScreen: View {", ".setAttendance, AttendanceInput(bookingId: write.bookingId, outcome: write.outcome)", ".accessibilityIdentifier(\"session.attendance.save\")"] {
            #expect(sheet.contains(token), "\(token)")
        }
        let events = Self.source("EventScreens.swift")
        for token in ["AppLink.eventAttendance(eventId: e.id, dayId: day.id)", ".accessibilityIdentifier(\"event.checkin\")", ".accessibilityIdentifier(\"event.checkinLocked\")"] {
            #expect(events.contains(token), "\(token)")
        }
    }
}
