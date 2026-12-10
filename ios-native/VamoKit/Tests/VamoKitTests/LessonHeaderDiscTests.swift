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

    @Test(.enabled(if: LessonHeaderDiscTests.appSources != nil)) func theLessonHeadersUseTheSageLessonDisc() {
        let screen = Self.source("LessonDetailScreen.swift")
        for token in ["private func lessonHeaderDisc() -> AnyView", "Image(systemName: \"tennisball.fill\")", "Color(hex: 0x6f9986)",
                      "avatar: lessonHeaderDisc()"] {
            #expect(screen.contains(token), "\(token)")
        }
        #expect(screen.components(separatedBy: "avatar: lessonHeaderDisc()").count - 1 == 2)
    }
}
