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
        #expect(detail.contains("EPPageScreen(title: nil, header: {") && detail.contains("EPPageHeader(title: TodoThreadCopy.detailsTitle"), "the detail wears the swept F15 header")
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
        #expect(screen.contains("attendanceRow(entry)\n                            .listRowSeparator(.hidden)"), "the 14 attendance rows have no separators")
        #expect(screen.contains("Text(TodoAttendanceCopy.save).padding(.horizontal, 8).padding(.vertical, 2)") && screen.contains("Text(action.label).padding(.horizontal, 8).padding(.vertical, 2)"), "Save and Everyone halves render 173/176 by 47")
        #expect(screen.contains("if case .manageSession(let id) = AppLink.parse(item.path) { return id }"))
        #expect(screen.contains("EPPageScreen(title: nil, header: {") && screen.contains("EPPageHeader(title: data.session.title, back: { dismiss() }, subtitle: TodoAttendanceCopy.subtitle(data.session), bandHeight: 61, backSize: 41, backLeading: 11, titleSize: 20, titleWeight: .semibold, gap: 12)"), "the take screen wears the swept F15 header with the 14/116 session subtitle at the shared form size")
        #expect(screen.contains(".accessibilityIdentifier(\"todo.attendance.heading\")") && screen.contains("Text(item.title)"), "116 carries the Record heading")
        #expect(screen.contains(".font(.system(size: 17))") && screen.contains("Circle().fill(EP.tintMint)"), "116 rows use a 17 checkbox and a 32 tint avatar")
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

extension TodoAttendanceWiringTests {
    @Test(.enabled(if: TodoAttendanceWiringTests.appSources != nil)) func attendance116SingleHeaderPlain44Rows() {
        let screen = Self.source("TodoAttendanceScreen.swift")
        #expect(screen.contains(".toolbar(.hidden, for: .navigationBar)") && !screen.contains("ToolbarItem(placement: .principal)"), "116 draws one header from the page bar")
        #expect(screen.contains(".listStyle(.plain)"), "116 rows keep 44 pitch without grouped padding")
        #expect(screen.contains(".environment(\\.defaultMinListRowHeight, 44)"), "the 116 list floor stays at the 44 content height")
        #expect(screen.contains("HStack(spacing: 8)") && screen.contains("GeometryReader { geo in") && screen.components(separatedBy: ".frame(width: (geo.size.width - 8) / 2)").count - 1 == 2 && screen.contains(".frame(minHeight: 47)"), "Save/Everyone pin equal halves explicitly (frame 14: 174+8+174 on 390, 186 halves on 414)")
        #expect(screen.contains(".listRowInsets(EdgeInsets(top: 0, leading: 17, bottom: 0, trailing: 17))"), "halves keep 17 pt edge margins")
    }
}

extension TodoAttendanceWiringTests {
    @Test(.enabled(if: TodoAttendanceWiringTests.appSources != nil)) func playersRowsCarryParentChevronAndHairlines() {
        let screen = Self.source("TodoAttendanceScreen.swift")
        #expect(screen.contains("EPChevron()"), "140 rows end with the shared chevron")
        #expect(screen.contains("parentLine(entry) ?? playerLine(entry)"), "a gray parent line sits under each name")
        #expect(screen.contains(".frame(maxWidth: .infinity, minHeight: 58, alignment: .leading)"), "140 rows pitch 59")
        #expect(screen.contains("Rectangle().fill(EP.line).frame(height: 1)"), "full-width hairlines separate the rows")
    }
}
