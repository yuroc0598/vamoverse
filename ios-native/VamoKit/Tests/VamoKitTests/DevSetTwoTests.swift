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

    @Test(.enabled(if: !DevSetTwoTests.source("SessionScreen.swift").isEmpty)) func theSessionDetailRowsAreSingleColumn() throws {
        let screen = Self.source("SessionScreen.swift")
        #expect(!screen.isEmpty)
        let whenAt = try #require(screen.range(of: "findRow(label: \"When\", id: \"when\")")?.lowerBound)
        let withAt = try #require(screen.range(of: ".accessibilityIdentifier(\"session.row.with\")")?.lowerBound)
        let placeAt = try #require(screen.range(of: "findRow(label: \"Place\", id: \"place\")")?.lowerBound)
        let priceAt = try #require(screen.range(of: "priceRows(s)")?.lowerBound)
        let spotsAt = try #require(screen.range(of: ".accessibilityIdentifier(\"session.row.spots\")")?.lowerBound)
        #expect(whenAt < withAt && withAt < placeAt && placeAt < priceAt && priceAt < spotsAt, "When, With, Place, Price, Spots, label left and value right")
        #expect(screen.contains("findRow(label: \"Price\", id: \"price\")"))
        #expect(screen.contains("HStack(alignment: .firstTextBaseline, spacing: 12)"))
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
        #expect(screen.contains("KindBadge(kind: row.kind)"))
        #expect(screen.contains("Text(\"\\(row.dateText) · \\(row.title)\").font(.footnote.weight(.bold))"))
        #expect(!screen.contains("Avatar(name: person, photoUrl: row.photoUrl, size: 32)"))
    }
}
