import Foundation
import Testing
@testable import VamoKit

struct SessionClashTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("CalendarPalette.swift").path) ? candidate : nil
    }()

    private func session(clash: String = "null") throws -> SessionView {
        try VamoJSON.decoder().decode(SessionView.self, from: Data("""
            {"id":"ses_1","offeringId":"off_1","providerId":"pro_1","providerSlug":"alex","providerName":"Alex Rivera",
             "kind":"private","title":"Private lesson","audience":"adults","startsAt":"2026-12-21T17:00:00.000Z","endsAt":"2026-12-21T18:00:00.000Z",
             "timezone":"America/Los_Angeles","capacity":1,"priceCents":9000,"methods":["card"],
             "acceptsCredits":false,"status":"scheduled","seatsTaken":1,"waitlistCount":0,"cancelWindowHours":24,
             "lateCancelFeePct":0,"noShowFeePct":0,"clash":\(clash)}
            """.utf8))
    }

    @Test func clashSentenceDecodes() throws {
        #expect(try session(clash: "\"Clashes with your Saturday Match Play, 11 AM–12:30 PM\"").clash == "Clashes with your Saturday Match Play, 11 AM–12:30 PM")
    }

    @Test func olderAnswersWithoutClashStillRead() throws {
        #expect(try session().clash == nil)
    }

    @Test(.enabled(if: SessionClashTests.appSources != nil)) func eventDetailsShowsTheClashUnderThePlace() {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let source = (try? String(contentsOf: directory.appendingPathComponent("Vamoverse/EventDetailsScreen.swift"), encoding: .utf8)) ?? ""
        #expect(source.contains("eventDetails.clash"))
        #expect(source.contains("AgendaLook.clash"))
    }

    @Test(.enabled(if: SessionClashTests.appSources != nil)) func cancelFamilyRowsKeyByPosition() {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        for name in ["CancelDayScreen.swift", "SessionCancelSheet.swift", "CampCancelSheet.swift"] {
            let source = (try? String(contentsOf: directory.appendingPathComponent("Vamoverse/\(name)"), encoding: .utf8)) ?? ""
            #expect(!source.contains("id: \\.name)"), "\(name)")
            #expect(source.contains("model.families.enumerated"), "\(name)")
        }
    }
}
