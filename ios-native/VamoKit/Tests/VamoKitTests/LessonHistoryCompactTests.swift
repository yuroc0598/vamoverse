import Foundation
import Testing
@testable import VamoKit

struct LessonHistoryCompactTests {
    private static let root: URL = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        return directory.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String {
        (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test func theHistoryRowIsACompactTitlePersonDateHeader() {
        let screen = Self.source("LessonDetailScreen.swift")
        #expect(!screen.isEmpty)
        #expect(screen.contains("Text(\"\\(row.dateText) · \\(row.title)\").font(.footnote.weight(.bold))"))
    }

    @Test func theAttendanceEntryIsAFullWidthOutlineButton() {
        let screen = Self.source("LessonDetailScreen.swift")
        #expect(screen.contains("Text(\"Attendance\").frame(maxWidth: .infinity, minHeight: 44)"))
        #expect(screen.contains(".buttonStyle(EPButtonStyle(role: .outlined))"))
        #expect(screen.contains(".accessibilityIdentifier(\"lesson.attendance\")"))
        #expect(screen.contains(".listRowSeparator(.hidden)"), "shares the facts section so the row spans the proven full width")
    }

    @Test func theHistorySectionsKeepASeeAllRow() {
        let screen = Self.source("LessonDetailScreen.swift")
        #expect(screen.contains("HStack { Text(\"See all\").fontWeight(.bold); Spacer(minLength: 8); RowChevron() }.frame(minHeight: 44).contentShape(Rectangle())"))
        #expect(screen.contains(".accessibilityIdentifier(\"student.history.seeAll\")") && screen.contains(".accessibilityIdentifier(\"history.seeAll\")"))
    }

    @Test func theLessonWithoutARosterEndsInAManageEditButton() {
        let screen = Self.source("LessonDetailScreen.swift")
        #expect(screen.contains("if !LessonDetail.showsRoster(past) {"))
        #expect(screen.contains("Button { pushed = .manage } label: { outlineButtonLabel(\"Edit\") }"))
        #expect(screen.contains(".accessibilityIdentifier(\"lesson.editBottom\")"))
    }
}
