import Foundation
import Testing
@testable import VamoKit

struct DevSetTwoTests {
    private static let root: URL = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        return directory.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String {
        (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test(.enabled(if: !DevSetTwoTests.source("SessionScreen.swift").isEmpty)) func theSessionDetailRowsAreSingleColumn() {
        let screen = Self.source("SessionScreen.swift")
        #expect(!screen.isEmpty)
        #expect(screen.contains("VStack(alignment: .leading, spacing: 2) {\n            Text(label).font(.subheadline).foregroundStyle(SagePaint.secondaryText)"))
        #expect(!screen.contains("value().font(.subheadline.weight(.medium)).multilineTextAlignment(.trailing)"))
        #expect(screen.contains("Text(\"See booking options\").frame(maxWidth: .infinity, minHeight: 44)"))
    }

    @Test(.enabled(if: !DevSetTwoTests.source("LessonDetailScreen.swift").isEmpty)) func theGroupLessonPlayerRowsKeepOneChevron() {
        let screen = Self.source("LessonDetailScreen.swift")
        #expect(!screen.isEmpty)
        #expect(screen.contains(".accessibilityIdentifier(\"lesson.player\")"))
        #expect(!screen.contains("foregroundStyle(SagePaint.secondaryText)\n                                RowChevron()"))
    }

    @Test(.enabled(if: !DevSetTwoTests.source("LessonDetailScreen.swift").isEmpty)) func theHistoryFilterOffersCamps() {
        let screen = Self.source("LessonDetailScreen.swift")
        #expect(screen.contains("ForEach(LessonHistoryFilter.allCases)"))
        #expect(screen.contains(".accessibilityIdentifier(\"history.filter.\\(option.rawValue)\")"))
    }

    @Test(.enabled(if: !DevSetTwoTests.source("LessonDetailScreen.swift").isEmpty)) func theHistoryRowsUseTintedKindIconsAndDateFirstTitles() {
        let screen = Self.source("LessonDetailScreen.swift")
        #expect(screen.contains("KindStyle(LessonGlyph.styleKey(kind: row.kind, isEvent: false)).icon"))
        #expect(screen.contains(".frame(width: 32, height: 32).background(EP.tintMint, in: Circle())"))
        #expect(screen.contains("Text(\"\\(row.dateText) · \\(row.title)\").font(.footnote.weight(.bold))"))
        #expect(!screen.contains("Avatar(name: person, photoUrl: row.photoUrl, size: 32)"))
    }
}
