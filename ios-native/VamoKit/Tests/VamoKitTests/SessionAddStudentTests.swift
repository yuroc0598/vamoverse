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

    @Test(.enabled(if: !SessionAddStudentTests.source("ManageSessionScreen.swift").isEmpty)) func tappingARowAddsImmediatelyWithNoStagedPick() {
        let manage = Self.source("ManageSessionScreen.swift")
        #expect(manage.contains("onPick: { pick in\n                add(pick)\n            }"))
        #expect(manage.contains("guard let pid = pick.playerId, clients.contains(where: { $0.playerId == pid }), addingId.isEmpty else { return }"))
        #expect(manage.contains(".bookingsAddPlayer, input)"))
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
        for token in ["struct SessionAttendanceScreen: View {", ".bookingsAttendance, AttendanceInput(bookingId: write.bookingId, outcome: write.outcome)", ".accessibilityIdentifier(\"session.attendance.save\")"] {
            #expect(sheet.contains(token), "\(token)")
        }
        let events = Self.source("EventScreens.swift")
        for token in ["AppLink.eventAttendance(eventId: e.id, dayId: day.id)", ".accessibilityIdentifier(\"event.checkin\")", ".accessibilityIdentifier(\"event.checkinLocked\")"] {
            #expect(events.contains(token), "\(token)")
        }
    }
}
