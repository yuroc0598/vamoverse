import Foundation
import Testing
@testable import VamoKit

struct StrictFixesTwoTests {
    private static let root: URL = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        return directory.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String {
        (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test func theSessionPlayerViewUsesSingleColumnRowsAndTheOptionsButton() {
        let screen = Self.source("SessionScreen.swift")
        #expect(!screen.isEmpty)
        #expect(screen.contains("findRows(page.session)"))
        #expect(!screen.contains("SessionDetails(session:"))
        #expect(screen.contains("if page.showsBookPanel {"))
        #expect(!screen.contains("} else if page.showsBookPanel {"))
    }

    @Test func theSessionPlayerViewHasNoCardTitleRowAndTwoColumnFacts() {
        let screen = Self.source("SessionScreen.swift")
        #expect(screen.contains("EPPageHeader(title: \"Session details\", back: { dismiss() })"))
        #expect(screen.contains("if entry == .find {"))
        #expect(screen.contains("findRow(label: \"What\", id: \"what\")"))
        #expect(screen.contains("HStack(alignment: .firstTextBaseline, spacing: 12)"))
        #expect(screen.contains("VamoFormat.policyLabel(windowHours: session.cancelWindowHours"))
        #expect(screen.contains(".accessibilityIdentifier(\"session.row.policy\")"))
    }

    @Test func thePlayerProgressScreenHasNoHeading() {
        let screen = Self.source("PlayerProgressScreen.swift")
        #expect(!screen.isEmpty)
        #expect(!screen.contains("SageHeader(ProgressRadar.sectionTitle)"))
        #expect(screen.contains("ProgressRadarView(axes: axes)"))
        #expect(screen.contains("LessonHistorySection(rows:"))
    }

    @Test func theDayCellsAreTwoLineGrayWhenUnselected() {
        let screen = Self.source("AvailabilityBookScreen.swift")
        #expect(screen.contains("Text(day.topLabel).font(.caption2.weight(.semibold))"))
        #expect(screen.contains(".foregroundStyle(on ? EP.white : SagePaint.secondaryText)"))
    }

    @Test func theProgressSectionHasNoHeadingAndHistoryShowsFiveTwoLineRows() {
        let screen = Self.source("LessonDetailScreen.swift")
        #expect(!screen.contains("SageHeader(ProgressRadar.sectionTitle)"))
        #expect(screen.contains("LessonHistoryFilter.detailLines(row).prefix(1)"))
        #expect(screen.contains("SageHeader(\"HISTORY\").font(.system(size: 12.5))"))
    }

    @Test func theFilterChipsAre36WithGrayUnselectedText() {
        let screen = Self.source("LessonDetailScreen.swift")
        #expect(screen.contains(".frame(minHeight: 36)"))
        #expect(screen.contains(".foregroundStyle(filter == option ? EP.white : SagePaint.secondaryText)"))
    }

    @Test func theSkillChipsFlowAtTwelvePointPadding() {
        let screen = Self.source("LessonDetailScreen.swift")
        #expect(screen.contains("AgendaFlow(spacing: 6)"))
        #expect(screen.contains(".font(.system(size: 14, weight: .bold))"))
        #expect(screen.contains(".padding(.horizontal, 12)"))
    }

    @Test func theConfirmSheetIsContentHeightWithABoxedPrice() {
        let screen = Self.source("AvailabilityBookScreen.swift")
        #expect(screen.contains(".sheet(item: $confirming)"))
        #expect(screen.contains("NavigationStack {"))
        #expect(screen.contains("EPModalTitleBand(title:"))
        #expect(screen.contains(".controlSize(.regular)"))
        #expect(screen.contains("EPGroupedCard {"))
    }
}
