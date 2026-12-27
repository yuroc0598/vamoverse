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

    @Test(.enabled(if: !StrictFixesTwoTests.source("SessionScreen.swift").isEmpty)) func theSessionPlayerViewUsesSingleColumnRowsAndTheOptionsButton() {
        let screen = Self.source("SessionScreen.swift")
        #expect(!screen.isEmpty)
        #expect(screen.contains("detailRows(page.session)"))
        #expect(!screen.contains("SessionDetails(session:"))
        #expect(screen.contains("if session.account == nil, page.showsBookPanel {"))
        #expect(screen.contains("Text(\"Sign in to book\")"))
        #expect(screen.contains("Text(\"See booking options\")"))
    }

    @Test(.enabled(if: !StrictFixesTwoTests.source("SessionScreen.swift").isEmpty)) func theSessionPlayerViewHasNoCardTitleRowAndTwoColumnFacts() {
        let screen = Self.source("SessionScreen.swift")
        #expect(screen.contains("EPPageHeader(title: eventTitle ? \"Event details\" : \"Session details\", back: { dismiss() })"))
        #expect(screen.contains("if entry == .find {"))
        #expect(screen.contains("findRow(label: \"When\", id: \"when\")"))
        #expect(screen.contains("HStack(alignment: .firstTextBaseline, spacing: 12)"))
        #expect(screen.contains("VamoFormat.policyLabel(windowHours: session.cancelWindowHours"))
        #expect(screen.contains(".accessibilityIdentifier(\"session.row.policy\")"))
    }

    @Test(.enabled(if: !StrictFixesTwoTests.source("PlayerProgressScreen.swift").isEmpty)) func thePlayerProgressScreenHasNoHeading() {
        let screen = Self.source("PlayerProgressScreen.swift")
        #expect(!screen.isEmpty)
        #expect(!screen.contains("SageHeader(ProgressRadar.sectionTitle)"))
        #expect(screen.contains("ProgressRadarView(axes: shown.axes)"))
        #expect(screen.contains("LessonHistorySection(rows:"))
    }

    @Test(.enabled(if: !StrictFixesTwoTests.source("AvailabilityBookScreen.swift").isEmpty)) func theDayCellsAreTwoLineGrayWhenUnselected() {
        let screen = Self.source("AvailabilityBookScreen.swift")
        #expect(screen.contains("Text(day.topLabel).font(.caption2.weight(.semibold))"))
        #expect(screen.contains(".foregroundStyle(on ? EP.white : SagePaint.secondaryText)"))
    }

    @Test(.enabled(if: !StrictFixesTwoTests.source("LessonDetailScreen.swift").isEmpty)) func theProgressSectionHasNoHeadingAndHistoryShowsFiveTwoLineRows() {
        let screen = Self.source("LessonDetailScreen.swift")
        #expect(!screen.contains("SageHeader(ProgressRadar.sectionTitle)"))
        #expect(screen.contains("LessonHistoryFilter.detailLines(row).prefix(1)"))
        #expect(screen.contains("SageHeader(\"HISTORY\").font(.system(size: 11))"))
    }

    @Test(.enabled(if: !StrictFixesTwoTests.source("LessonDetailScreen.swift").isEmpty)) func theFilterChipsAre36WithGrayUnselectedText() {
        let screen = Self.source("LessonDetailScreen.swift")
        #expect(screen.contains(".frame(minHeight: 36)"))
        #expect(screen.contains(".foregroundStyle(filter == option ? EP.white : SagePaint.secondaryText)"))
    }

    @Test(.enabled(if: !StrictFixesTwoTests.source("LessonDetailScreen.swift").isEmpty)) func theSkillChipsFlowAtTwelvePointPadding() {
        let screen = Self.source("LessonDetailScreen.swift")
        #expect(screen.contains("AgendaFlow(spacing: 6)"))
        #expect(screen.contains(".font(.system(size: 14, weight: .bold))"))
        #expect(screen.contains(".padding(.horizontal, 12)"))
    }

    @Test(.enabled(if: !StrictFixesTwoTests.source("AvailabilityBookScreen.swift").isEmpty)) func theConfirmSheetIsContentHeightWithABoxedPrice() {
        let screen = Self.source("AvailabilityBookScreen.swift")
        #expect(screen.components(separatedBy: ": \"Book\")").count == 2, "one Book button, open: page or sheet")
        #expect(screen.contains("private func confirmation(_ slot: OpenAvailability.Slot, _ open: OpenAvailability) -> some View {"))
        #expect(screen.contains("EPModalTitleBand(title:"))
        #expect(screen.contains(".buttonStyle(EPButtonStyle(role: .primary, minHeight: 47))"))
        #expect(screen.contains("EPGroupedCard {"))
        #expect(screen.contains(".accessibilityIdentifier(\"book.price\")"))
        #expect(screen.contains(".accessibilityIdentifier(\"book.back\")"))
    }
}
