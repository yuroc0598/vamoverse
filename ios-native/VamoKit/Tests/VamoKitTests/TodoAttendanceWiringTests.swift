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

    private static func source(_ name: String) throws -> String {
        let root = try #require(appSources)
        return try String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)
    }

    private static func count(of needle: String, in text: String) -> Int { text.components(separatedBy: needle).count - 1 }

    @Test(.enabled(if: TodoAttendanceWiringTests.appSources != nil)) func theDetailRoutesAttendanceKindToTheTakeScreen() throws {
        let detail = try Self.source("TodoDetailScreen.swift")
        #expect(detail.contains("if let item = visible, item.kind == \"attendance\", let sessionId = TodoAttendanceCopy.sessionId(for: item) {"))
        #expect(detail.contains("TodoAttendanceScreen(sessionId: sessionId, item: item)"))
        #expect(detail.contains("EPPageScreen(title: nil, header: {") && detail.contains("EPPageHeader(title: TodoThreadCopy.detailsTitle"), "the detail wears the swept F15 header")
    }

    @Test(.enabled(if: TodoAttendanceWiringTests.appSources != nil)) func theTakeScreenReadsSessionRosterAndFocusAndWritesOnlyExistingCommands() throws {
        let screen = try Self.source("TodoAttendanceScreen.swift")
        #expect(screen.contains("try await session.api.run(Call<SessionIdInput, SessionView>.getCoachSession, SessionIdInput(sessionId: sessionId))"))
        #expect(screen.contains("try await session.api.allPages(.getRoster, SessionIdInput(sessionId: sessionId))"))
        #expect(screen.contains("try? await session.api.run(.getLesson, LessonPastInput(sessionId: sessionId, playerId: playerId))"))
        #expect(screen.contains("try await session.api.run(.setAttendance, AttendanceInput(bookingId: write.bookingId, outcome: write.outcome))"))
        #expect(screen.contains("try await session.api.run(.setLessonSkills, LessonSetWorkedOnInput(sessionId: sessionId, playerId: focus.participant.playerId, skills: skills))"))
        #expect(!screen.contains("Call<JSONValue, JSONValue>") && screen.contains("try await session.api.runAction(request.method, request.path, request.body, as: JSONValue.self)"))
        #expect(!screen.contains("Timer") && screen.contains("try? await Task.sleep(for: .milliseconds(LessonDetail.autosaveDelayMilliseconds))") && screen.contains("guard !Task.isCancelled else { return }"), "the notes box debounces like the approved lesson autosave; nothing replays a write")
        #expect(Self.count(of: "session.api.run(", in: screen) == 6, "session, focus, attendance, worked-on, note, note-now")
    }

    @Test(.enabled(if: TodoAttendanceWiringTests.appSources != nil)) func theTakeScreenKeepsTheFrameStructureAndIdentifiers() throws {
        let screen = try Self.source("TodoAttendanceScreen.swift")
        let detail = try Self.source("TodoDetailScreen.swift")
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

    @Test(.enabled(if: TodoAttendanceWiringTests.appSources != nil)) func theNotesBoxWritesOnlyAttendedPlayersAndNeverOverwritesAnIndividualNote() throws {
        let screen = try Self.source("TodoAttendanceScreen.swift")
        #expect(screen.contains("TodoAttendanceCopy.notePlaceholder") && screen.contains("\"Add a note about this lesson\""))
        #expect(screen.contains("TodoAttendanceCopy.noteHelper") && screen.contains("\"Shared with everyone who came and their parents or guardians.\""))
        #expect(Self.count(of: "LessonNotePlan.recipients(roster:", in: screen) == 2, "both writers take their recipients from the shared plan")
        #expect(screen.contains("try await session.api.run(.setLessonNote, LessonSaveNoteInput(sessionId: sessionId, playerId: playerId, note: text))"))
        #expect(screen.contains(".task(id: draft) { await autosaveNotes(data) }") && screen.contains("LessonDetail.noteIsSavable(text, original: lastSaved)"))
    }

    @Test func groupNotesReachOnlyAttendedPlayersWithoutAnIndividualNote() throws {
        func entry(_ booking: String, _ player: String?) throws -> RosterEntry {
            let json = "{\"bookingId\": \"\(booking)\", \"playerId\": \(player.map { "\"\($0)\"" } ?? "null"), \"playerName\": \"Ann\", \"junior\": false, \"status\": \"confirmed\", \"paymentStatus\": \"unpaid\", \"priceCents\": 5000}"
            return try VamoJSON.decoder().decode(RosterEntry.self, from: Data(json.utf8))
        }
        let roster = [try entry("b1", "p1"), try entry("b2", "p2"), try entry("b3", nil)]
        #expect(LessonNotePlan.recipients(roster: roster, present: ["b1", "b3"], notes: ["p1": "", "p2": ""], text: "new", lastSaved: "") == ["p1"], "absent players and players without an id get nothing")
        #expect(LessonNotePlan.recipients(roster: roster, present: ["b1", "b2"], notes: ["p1": "mine", "p2": ""], text: "new", lastSaved: "old") == ["p2"], "an individual note is never overwritten")
        #expect(LessonNotePlan.recipients(roster: roster, present: ["b1"], notes: ["p1": "old"], text: "new", lastSaved: "old") == ["p1"], "the previous group text is rewritten")
    }
}

extension TodoAttendanceWiringTests {
    @Test(.enabled(if: TodoAttendanceWiringTests.appSources != nil)) func attendance116SingleHeaderPlain44Rows() throws {
        let screen = try Self.source("TodoAttendanceScreen.swift")
        #expect(screen.contains(".toolbar(.hidden, for: .navigationBar)") && !screen.contains("ToolbarItem(placement: .principal)"), "116 draws one header from the page bar")
        #expect(screen.contains(".listStyle(.plain)"), "116 rows keep 44 pitch without grouped padding")
        #expect(screen.contains(".environment(\\.defaultMinListRowHeight, 44)"), "the 116 list floor stays at the 44 content height")
        #expect(screen.contains("HStack(spacing: 8)") && screen.components(separatedBy: ".frame(maxWidth: .infinity)").count - 1 == 2 && screen.contains(".frame(minHeight: 48)"), "Save/Everyone pin equal halves explicitly at 48 tall")
        #expect(screen.contains(".listRowInsets(EdgeInsets(top: 0, leading: 17, bottom: 0, trailing: 17))"), "halves keep 17 pt edge margins")
    }
}

extension TodoAttendanceWiringTests {
    @Test(.enabled(if: TodoAttendanceWiringTests.appSources != nil)) func playersRowsCarryParentChevronAndHairlines() throws {
        let screen = try Self.source("TodoAttendanceScreen.swift")
        #expect(screen.contains("EPChevron()"), "140 rows end with the shared chevron")
        #expect(screen.contains("parentLine(entry) ?? playerLine(entry)"), "a gray parent line sits under each name")
        #expect(screen.contains(".frame(maxWidth: .infinity, minHeight: 58, alignment: .leading)"), "140 rows pitch 59")
        #expect(screen.contains("Rectangle().fill(EP.line).frame(height: 1)"), "full-width hairlines separate the rows")
    }
}
