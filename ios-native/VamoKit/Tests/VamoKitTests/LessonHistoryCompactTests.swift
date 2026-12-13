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

    @Test(.enabled(if: !LessonHistoryCompactTests.source("LessonDetailScreen.swift").isEmpty)) func theHistoryRowIsACompactTitlePersonDateHeader() {
        let screen = Self.source("LessonDetailScreen.swift")
        #expect(!screen.isEmpty)
        #expect(screen.contains("Text(\"\\(row.dateText) · \\(row.title)\").font(.footnote.weight(.bold))"))
    }

    @Test(.enabled(if: !LessonHistoryCompactTests.source("LessonDetailScreen.swift").isEmpty)) func theAttendanceEntryIsAFullWidthOutlineButton() {
        let screen = Self.source("LessonDetailScreen.swift")
        #expect(screen.contains("Text(\"Attendance\").frame(maxWidth: .infinity, minHeight: 44)"))
        #expect(screen.contains(".buttonStyle(EPButtonStyle(role: .outlined))"))
        #expect(screen.contains(".accessibilityIdentifier(\"lesson.attendance\")"))
        #expect(screen.contains(".listRowSeparator(.hidden)"), "shares the facts section so the row spans the proven full width")
    }

    @Test(.enabled(if: !LessonHistoryCompactTests.source("LessonDetailScreen.swift").isEmpty)) func theHistorySectionsKeepASeeAllRow() {
        let screen = Self.source("LessonDetailScreen.swift")
        #expect(screen.contains("HStack { Text(\"See all\").fontWeight(.bold); Spacer(minLength: 8); RowChevron() }.frame(minHeight: 44).contentShape(Rectangle())"))
        #expect(screen.contains(".accessibilityIdentifier(\"student.history.seeAll\")") && screen.contains(".accessibilityIdentifier(\"history.seeAll\")"))
    }

    @Test(.enabled(if: !LessonHistoryCompactTests.source("LessonDetailScreen.swift").isEmpty)) func theLessonWithoutARosterEndsInAManageEditButton() {
        let screen = Self.source("LessonDetailScreen.swift")
        #expect(screen.contains("if !LessonDetail.showsRoster(past) {"))
        #expect(screen.contains("Button { pushed = .manage } label: { outlineButtonLabel(\"Edit\", minHeight: 47) }"))
        #expect(screen.contains(".accessibilityIdentifier(\"lesson.editBottom\")"))
        #expect(screen.contains("VStack(spacing: 9) {"), "Message and Edit share one row so the gap is 9, not List row spacing")
        #expect(screen.contains("minHeight: 48) }"), "Message is 48 tall per r7-124")
    }
}
