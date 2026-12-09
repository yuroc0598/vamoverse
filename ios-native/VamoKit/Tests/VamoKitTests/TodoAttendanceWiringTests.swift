import Foundation
import Testing
@testable import VamoKit

struct TodoAttendanceWiringTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("TodoAttendanceScreen.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func count(of needle: String, in text: String) -> Int { text.components(separatedBy: needle).count - 1 }

    @Test(.enabled(if: TodoAttendanceWiringTests.appSources != nil)) func theDetailRoutesAttendanceKindToTheTakeScreen() {
        let detail = Self.source("TodoDetailScreen.swift")
        #expect(detail.contains("if let item = visible, item.kind == \"attendance\", let sessionId = TodoAttendanceCopy.sessionId(for: item) {"))
        #expect(detail.contains("TodoAttendanceScreen(sessionId: sessionId, item: item)"))
        #expect(detail.contains("EPScreen(title: TodoThreadCopy.detailsTitle)"))
    }

    @Test(.enabled(if: TodoAttendanceWiringTests.appSources != nil)) func theTakeScreenReadsSessionRosterAndFocusAndWritesOnlyExistingCommands() {
        let screen = Self.source("TodoAttendanceScreen.swift")
        #expect(screen.contains("try await session.api.run(.sessionsGet, SessionIdInput(sessionId: sessionId))"))
        #expect(screen.contains("try await session.api.run(.sessionsRoster, SessionIdInput(sessionId: sessionId))"))
        #expect(screen.contains("try? await session.api.run(.lessonsPast, LessonPastInput(sessionId: sessionId, playerId: playerId))"))
        #expect(screen.contains("try await session.api.run(.bookingsAttendance, AttendanceInput(bookingId: write.bookingId, outcome: write.outcome))"))
        #expect(screen.contains("try await session.api.run(.lessonsSetWorkedOn, LessonSetWorkedOnInput(sessionId: sessionId, playerId: focus.participant.playerId, skills: skills))"))
        #expect(screen.contains("try await session.api.run(Command<JSONValue, JSONValue>(name), input)"))
        #expect(!screen.contains("Timer") && screen.contains("try? await Task.sleep(for: .milliseconds(LessonDetail.autosaveDelayMilliseconds))") && screen.contains("guard !Task.isCancelled else { return }"), "the notes box debounces like the approved lesson autosave; nothing replays a write")
        #expect(Self.count(of: "session.api.run(", in: screen) == 7, "session, roster, focus, attendance, worked-on, note, everyone")
    }

    @Test(.enabled(if: TodoAttendanceWiringTests.appSources != nil)) func theTakeScreenKeepsTheFrameStructureAndIdentifiers() {
        let screen = Self.source("TodoAttendanceScreen.swift")
        let detail = Self.source("TodoDetailScreen.swift")
        #expect(detail.contains("TodoAttendanceScreen(sessionId: sessionId, item: item)"), "the detail routes the attendance kind")
        for token in ["todo.attendance.save", "todo.attendance.everyone", "todo.attendance.place", "todo.attendance.player."] {
            #expect(screen.contains(token), "\(token)")
        }
        #expect(screen.contains("if case .manageSession(let id) = AppLink.parse(item.path) { return id }"))
        #expect(screen.contains("EPScreen(title: data.session.title)"))
    }

    @Test(.enabled(if: TodoAttendanceWiringTests.appSources != nil)) func theNotesBoxWritesOnlyAttendedPlayersAndNeverOverwritesAnIndividualNote() {
        let screen = Self.source("TodoAttendanceScreen.swift")
        #expect(screen.contains("TodoAttendanceCopy.notePlaceholder") && screen.contains("\"Add a note about this lesson\""))
        #expect(screen.contains("TodoAttendanceCopy.noteHelper") && screen.contains("\"Shared with everyone who came and their parents or guardians.\""))
        #expect(screen.contains("guard let playerId = entry.playerId, present.contains(entry.bookingId) else { continue }"), "absent players get nothing")
        #expect(screen.contains("guard let current = notes[playerId], current.isEmpty || current == lastSaved, current != text else { continue }"), "only an empty note or the previous group text is written")
        #expect(screen.contains("try await session.api.run(.lessonsSaveNote, LessonSaveNoteInput(sessionId: sessionId, playerId: playerId, note: text))"))
        #expect(screen.contains(".task(id: draft) { await autosaveNotes(data) }") && screen.contains("LessonDetail.noteIsSavable(text, original: lastSaved)"))
    }
}
