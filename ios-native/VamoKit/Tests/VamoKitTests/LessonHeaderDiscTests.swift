import Foundation
import Testing
@testable import VamoKit

struct LessonHeaderDiscTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("LessonDetailScreen.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test(.enabled(if: LessonHeaderDiscTests.appSources != nil)) func theLessonHeadersUseTheStudentAvatar() {
        let screen = Self.source("LessonDetailScreen.swift")
        for token in ["Avatar(name: past.participant.name, photoUrl: past.participant.photoUrl, size: 24)",
                      "Avatar(name: person, photoUrl: rows.first?.photoUrl, size: 26)"] {
            #expect(screen.contains(token), "\(token)")
        }
        #expect(!screen.contains("lessonHeaderDisc"), "ball disc removed")
    }
}
