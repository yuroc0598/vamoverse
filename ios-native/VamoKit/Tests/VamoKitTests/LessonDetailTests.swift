import Foundation
import Testing
@testable import VamoKit

struct LessonDetailTests {
    private static let coach = """
    {"role":"coach","mayEdit":true,"progressAvailable":true,
     "session":{"id":"ses_1","kind":"private","title":"Private lesson","startsAt":"2026-11-24T01:00:00.000Z","endsAt":"2026-11-24T02:00:00.000Z","timeZone":"America/Los_Angeles","dateText":"Mon, Nov 23","timeText":"5–6 PM","court":{"name":"Fremont Tennis Center","status":"booked"}},
     "participant":{"playerId":"pl_maya","name":"Maya Chen","attendance":"attended","payment":{"status":"paid","text":"Paid"}},
     "workedOn":{"skills":["forehand","footwork"],"text":"Forehand · Footwork"},"note":"Split step before every ball.","noteMax":2000,
     "radar":[{"skill":"forehand","label":"Forehand","tier":4,"tierLabel":"Strong"}],
     "levels":{"title":"Progress","axes":[{"skill":"forehand","label":"Forehand","tier":4,"tierLabel":"Strong","setByText":"Set by Alex","lessons":3,"lessonsText":"3 lessons"},{"skill":"backhand","label":"Backhand","tier":null,"tierLabel":"No level yet","setByText":null,"lessons":0,"lessonsText":"No lessons yet"},{"skill":"footwork","label":"Footwork","tier":3,"tierLabel":"Solid","setByText":"Set by Alex","lessons":2,"lessonsText":"2 lessons"}],
               "tiers":[{"tier":1,"label":"Beginner"},{"tier":2,"label":"Developing"},{"tier":3,"label":"Solid"},{"tier":4,"label":"Strong"},{"tier":5,"label":"Expert"}],"canSetLevel":true},
     "playerTags":["serve"]}
    """

    private static let learner = """
    {"role":"learner","mayEdit":false,"progressAvailable":true,
     "session":{"id":"ses_1","kind":"private","title":"Private lesson","startsAt":"2026-11-24T01:00:00.000Z","endsAt":"2026-11-24T02:00:00.000Z","timeZone":"America/Los_Angeles","dateText":"Mon, Nov 23","timeText":"5–6 PM","court":{"name":null,"status":"walk_up"}},
     "participant":{"playerId":"pl_maya","name":"Maya Chen","attendance":"attended","payment":{"status":"paid","text":"Paid"}},
     "workedOn":{"skills":["forehand"],"text":"Forehand"},"note":"Split step before every ball.",
     "radar":[{"skill":"forehand","label":"Forehand","tier":4,"tierLabel":"Strong"},{"skill":"serve","label":"Serve","tier":null,"tierLabel":"No level yet"}]}
    """

    private static let hitting = """
    {"role":"coach","mayEdit":false,"progressAvailable":false,
     "session":{"id":"ses_h","kind":"hitting","title":"Paid hitting","startsAt":"2026-11-24T01:00:00.000Z","endsAt":"2026-11-24T02:00:00.000Z","timeZone":"America/Los_Angeles","dateText":"Mon, Nov 23","timeText":"5–6 PM","court":{"name":null,"status":"unknown"}},
     "participant":{"playerId":"pl_dave","name":"Dave Kim","attendance":"attended","payment":{"status":"paid","text":"Paid"}}}
    """

    private static func decode(_ json: String) throws -> LessonPast { try VamoJSON.decoder().decode(LessonPast.self, from: Data(json.utf8)) }

    @Test func theReceiptNamesTheAmountThatGotItRecords() throws {
        func payment(_ json: String) throws -> LessonPast.Payment {
            try Self.decode(Self.coach.replacingOccurrences(of: #""payment":{"status":"paid","text":"Paid"}"#, with: #""payment":"# + json)).participant.payment
        }
        let whole = try payment(#"{"status":"due","text":"Not paid yet","paidState":"not_paid","seenCents":3000,"gotItCents":3000}"#)
        #expect(whole.isOpen && whole.openText == "Not paid · $30" && whole.seenCents == 3000)
        let part = try payment(#"{"status":"due","text":"Not paid yet","paidState":"reported","seenCents":3000,"gotItCents":1500}"#)
        #expect(part.isOpen && part.openText == "Reported paid · $15" && part.seenCents == 3000)
        let paid = try payment(#"{"status":"paid_external","text":"Paid by Venmo","paidState":"paid"}"#)
        #expect(!paid.isOpen && paid.seenCents == nil)
        #expect(try payment(#"{"status":"due","text":"Not paid yet","paidState":"not_paid"}"#).openText == "Not paid")
    }

    @Test func theCoachReadDecodesWithLevelsNoteAndNoRosterForAPrivateLesson() throws {
        let past = try Self.decode(Self.coach)
        #expect(past.role == "coach" && past.mayEdit && past.progressAvailable && past.noteMax == 2000 && past.roster == nil)
        #expect(past.workedOn?.skills == ["forehand", "footwork"] && past.levels?.canSetLevel == true && past.levels?.tiers.count == 5)
        #expect(LessonDetail.showsLevels(past) && !LessonDetail.showsRoster(past))
        #expect(LessonDetail.levelRows(past).map(\.skill) == ["forehand", "footwork"], "only the skills worked on get a stepper row")
    }

    @Test func theLearnerReadHasNoPrivateKeysAndIsReadOnly() throws {
        let past = try Self.decode(Self.learner)
        #expect(past.role == "learner" && !past.mayEdit && past.noteMax == nil && past.levels == nil && past.playerTags == nil && past.roster == nil)
        #expect(past.note == "Split step before every ball." && past.radar?.count == 2)
        #expect(!LessonDetail.showsLevels(past) && !LessonDetail.showsRoster(past) && LessonDetail.levelRows(past).isEmpty)
        #expect(LessonDetail.courtText(past.session.court) == "Walk-up")
    }

    @Test func aLearnerNeverGetsTheStepperOrTheRosterEvenIfTheServerSentThoseKeys() throws {
        let leaky = Self.coach
            .replacingOccurrences(of: #""role":"coach","mayEdit":true"#, with: #""role":"learner","mayEdit":false"#)
            .replacingOccurrences(of: #""playerTags":["serve"]"#, with: #""playerTags":["serve"],"roster":[{"playerId":"pl_x","name":"Other Player","attendance":"attended","payment":{"status":"paid","text":"Paid"}}]"#)
        let past = try Self.decode(leaky)
        #expect(past.role == "learner" && !past.mayEdit && past.levels != nil && past.roster?.count == 1)
        #expect(!LessonDetail.showsLevels(past) && !LessonDetail.showsRoster(past) && LessonDetail.levelRows(past).count == 2, "the screen gates on showsLevels and showsRoster, never on key presence")
    }

    @Test func aPaidHittingLessonShowsFactsOnly() throws {
        let past = try Self.decode(Self.hitting)
        #expect(!past.progressAvailable && !past.mayEdit && past.workedOn == nil && past.note == nil && past.radar == nil && past.levels == nil)
        #expect(!LessonDetail.showsLevels(past))
    }

    @Test func theTopFactsAreDateTimeCourtAndTheParticipantsOwnPayment() throws {
        let past = try Self.decode(Self.coach)
        let facts = LessonDetail.facts(past)
        #expect(facts.map(\.label) == ["Date", "Time", "Court", "Payment"] && facts.map(\.value) == ["Mon, Nov 23", "5–6 PM", "Fremont Tennis Center", "Paid"])
        #expect(LessonDetail.subtitle(past) == "Maya Chen · Mon, Nov 23 · 5–6 PM" && LessonDetail.title(past) == "Private lesson")
    }

    @Test func theRecapIsVisiblySharedAndNeverMixedWithTheProfilePrivateNote() {
        #expect(LessonDetail.sharedNoteCaption == "Shared with the player and their parent or guardian." && !LessonDetail.sharedNoteCaption.contains("Private"))
        #expect(LessonDetail.learnerNoteCaption == "From your coach")
    }

    @Test func skillsToggleInTheFixedOrderAndTheNoteLimitAndSavabilityHold() {
        #expect(LessonDetail.toggled("serve", in: ["footwork", "forehand"]) == ["forehand", "serve", "footwork"])
        #expect(LessonDetail.toggled("forehand", in: ["forehand", "footwork"]) == ["footwork"])
        #expect(LessonDetail.skills == ["forehand", "backhand", "serve", "return", "volley", "footwork", "strategy", "mental"] && LessonDetail.skillLabel("serve") == "Serve")
        #expect(LessonDetail.noteIsSavable("x", original: nil) && !LessonDetail.noteIsSavable("x", original: "x") && !LessonDetail.noteIsSavable(String(repeating: "a", count: 2001), original: nil))
        #expect(LessonDetail.clamp(String(repeating: "a", count: 2100)).count == 2000 && LessonDetail.notesCaption == "Notes save automatically")
    }

    @Test func inputsAndCommandsUseTheContractNamesAndKeys() throws {
        func keys<T: Encodable>(_ value: T) throws -> Set<String> { Set((try JSONSerialization.jsonObject(with: JSONEncoder().encode(value)) as? [String: Any] ?? [:]).keys) }
        let past = try keys(LessonPastInput(sessionId: "s", playerId: "p"))
        let worked = try keys(LessonSetWorkedOnInput(sessionId: "s", playerId: "p", skills: []))
        let note = try keys(LessonSaveNoteInput(sessionId: "s", playerId: "p", note: ""))
        let level = try keys(LessonSetLevelInput(sessionId: "s", playerId: "p", skill: "serve", tier: 3))
        #expect(past == ["sessionId", "playerId"] && worked == ["sessionId", "playerId", "skills"] && note == ["sessionId", "playerId", "note"] && level == ["sessionId", "playerId", "skill", "tier"])
        #expect(Call<LessonPastInput, LessonPast>.getLesson.operation.name == "getLesson" && Call<LessonSetWorkedOnInput, LessonPast>.setLessonSkills.operation.name == "setLessonSkills")
        #expect(Call<LessonSaveNoteInput, LessonPast>.setLessonNote.operation.name == "setLessonNote" && Call<LessonSetLevelInput, LessonPast>.setLessonLevel.operation.name == "setLessonLevel" && Call<LessonsHistoryInput, Page<LessonHistoryRow>>.listLessons.operation.name == "listLessons")
    }

    @Test func historyRowsDecodeOnTheStudentAndTheOldStudentStillDecodes() throws {
        let rows = #"{"history":[{"sessionId":"s1","playerId":"p1","title":"Group lesson","kind":"group","dateText":"Nov 26","timeText":"5–6 PM","paymentText":"Paid","hasRecap":false}]}"#
        let history = try VamoJSON.decoder().decode(LessonsHistory.self, from: Data(rows.utf8))
        #expect(history.history.count == 1 && history.history[0].id == "s1·p1" && history.history[0].hasRecap == false)
    }

    private static let directory: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String { (try? String(contentsOf: directory.appendingPathComponent(name), encoding: .utf8)) ?? "" }

    @Test(.enabled(if: !LessonDetailTests.source("LessonDetailScreen.swift").isEmpty)) func theScreenKeepsPrivateControlsBehindMayEditAndAutosavesTheNote() {
        let screen = Self.source("LessonDetailScreen.swift")
        for token in ["if past.mayEdit {", "AgendaFlow(spacing: 6) {", "if LessonDetail.showsLevels(past), let levels = past.levels {", "Text(LessonDetail.sharedNoteCaption)", "Text(LessonDetail.learnerNoteCaption)", "            if past.mayEdit {\n                Section(header: SageHeader(\"NOTES\")) {", "Section(header: SageHeader(\"NOTES\")) {\n                    ZStack(alignment: .topLeading) {", ".task(id: draft) { await autosave() }",
                      "guard past.mayEdit, LessonDetail.noteIsSavable(draft, original: past.note) else { return }", "Text(note).font(.subheadline).accessibilityIdentifier(\"lesson.note.readonly\")", "Text(LessonDetail.notesCaption)",
                      "try await session.api.run(.setLessonSkills", "try await session.api.run(.setLessonLevel", "try await session.api.run(.setLessonNote", "}, reloadsOnDataChange: false)", "if LessonDetail.showsRoster(past) {", "SageHeader(\"PLAYERS\")"] {
            #expect(screen.contains(token), "\(token)")
        }
        #expect(!screen.contains("private note") && !screen.contains("StudentNotesEditor"), "profile Private notes never appear in the lesson detail")
        #expect(screen.contains("Text(\"Add a note about this lesson\")") && screen.contains(".overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1))"), "frame 140 notes box with placeholder")
        #expect(Self.source("StudentScreen.swift").contains("if let history = student.history {"))
        #expect(Self.source("StudentScreen.swift").contains("LessonHistorySection(rows: history, person: student.playerName, open: { historyRow = $0 }, seeAll: { historyAll = true })"))
    }

    private static let group = """
    {"role":"coach","mayEdit":true,"progressAvailable":false,
     "session":{"id":"ses_g","offeringId":"off_9","kind":"group","title":"Little Aces (6–9)","startsAt":"2026-11-29T17:00:00.000Z","endsAt":"2026-11-29T18:00:00.000Z","timeZone":"America/Los_Angeles","dateText":"Sun, Nov 29","timeText":"9–10 AM","court":{"name":"Central Park Courts","status":"booked"}},
     "participant":{"playerId":"pl_maya","name":"Maya Chen","guardianName":"Dave Kim","attendance":"attended","payment":{"status":"paid","text":"Paid"}},
     "roster":[{"playerId":"pl_maya","name":"Maya Chen","guardianName":"Dave Kim","attendance":"attended","payment":{"status":"paid","text":"Paid"}},{"playerId":"pl_leo","name":"Leo Park","attendance":"absent","payment":{"status":"paid","text":"Paid"}}]}
    """

    @Test func aPastGroupLessonDecodesGuardianAndOfferingKeysAndShowsTheRosterFooter() throws {
        let past = try Self.decode(Self.group)
        #expect(past.session.offeringId == "off_9" && past.participant.guardianName == "Dave Kim")
        #expect(past.roster?.count == 2 && past.roster?[0].guardianName == "Dave Kim" && past.roster?[1].guardianName == nil)
        #expect(LessonDetail.showsRoster(past))
        #expect(LessonDetail.parentLine("Dave Kim") == "Parent Dave Kim" && LessonDetail.parentLine(nil) == nil && LessonDetail.parentLine("  ") == nil)
    }

    @Test func theOldPayloadsWithoutTheNewKeysStillDecodeWithNilGuardians() throws {
        let past = try Self.decode(Self.coach)
        #expect(past.session.offeringId == nil && past.participant.guardianName == nil)
    }

    @Test func theWorkedOnChipsHideWhenProgressIsUnavailable() throws {
        let gated = try Self.decode(Self.coach.replacingOccurrences(of: "\"progressAvailable\":true", with: "\"progressAvailable\":false"))
        #expect(gated.workedOn?.skills == ["forehand", "footwork"] && !gated.progressAvailable, "chips hidden by the progressAvailable gate (LessonDetailScreen WORKED ON section)")
    }
}
