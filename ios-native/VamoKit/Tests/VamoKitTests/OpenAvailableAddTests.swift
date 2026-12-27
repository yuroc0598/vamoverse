import Foundation
import Testing
@testable import VamoKit

struct OpenAvailableAddTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("CalendarPalette.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test(.enabled(if: OpenAvailableAddTests.appSources != nil)) func addStudentOpensTheLesson() {
        let cal = Self.source("CoachCalendar.swift")
        #expect(cal.contains("calendar.openAvailable.add"))
        #expect(cal.contains("navigator.open(.manageSession(id: sid), isProvider: true)"))
        #expect(cal.contains("\"Add player\"") && cal.contains("\"Add student\""))
    }

    @Test(.enabled(if: OpenAvailableAddTests.appSources != nil)) func addStudentHiddenWhenTaken() {
        let cal = Self.source("CoachCalendar.swift")
        #expect(cal.contains("view?.actions?.addStudent == true"))
    }
}
