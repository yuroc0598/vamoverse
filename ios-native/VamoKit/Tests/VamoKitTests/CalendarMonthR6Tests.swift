import Foundation
import Testing
@testable import VamoKit

/// r6 p. 4 (Calendar Month). Pure contrast checks over the tokens AgendaMonthView and AgendaMonthHeader use,
/// plus source pins that keep the Month-local appearance inside epActive and the legacy look untouched.
struct CalendarMonthR6Tests {
    private typealias S = CalendarPaletteSpec

    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("CalendarAgendaViews.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let lower = text.range(of: start)?.lowerBound else { return "" }
        let rest = text[lower...]
        guard let upper = rest.range(of: end)?.lowerBound else { return String(rest) }
        return String(rest[..<upper])
    }

    @Test func theAppSourceAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        let present = Self.appSources != nil
        print("CALENDAR MONTH R6 gate: required=\(required) appSourcesPresent=\(present)")
        #expect(present || !required)
    }

    @Test func theMonthGridTextClearsAAOnTheWhiteSheetAndOnTheTodayPearlFill() {
        let white = EmeraldPearl.white, pearl = EmeraldPearl.pearl
        #expect(EmeraldPearl.contrast(EmeraldPearl.text(.secondary, on: .white), over: white) >= 4.5, "weekday labels")
        #expect(EmeraldPearl.contrast(EmeraldPearl.text(.primary, on: .white), over: white) >= 4.5, "day numbers")
        #expect(EmeraldPearl.contrast(EmeraldPearl.text(.primary, on: .white), over: pearl) >= 4.5, "day numbers on Pearl")
        #expect(EmeraldPearl.contrast(EPColor(EmeraldPearl.green), over: pearl) >= 4.5, "today number on Pearl")
    }

    @Test func theR6MonthDotInksAreFunctionalMarksAtThreeToOneOnWhiteAndOnTheTodayPearlFill() {
        for ink in [EmeraldPearl.green, EmeraldPearl.ink, EmeraldPearl.muted] {
            #expect(EmeraldPearl.contrast(EPColor(ink), over: EmeraldPearl.white) >= 3, "dot \(ink) on white")
            #expect(EmeraldPearl.contrast(EPColor(ink), over: EmeraldPearl.pearl) >= 3, "dot \(ink) on Pearl")
        }
    }

    @Test func theMonthTitleAndArrowsOnTheHeaderClearAAOverTheHeaderMint() {
        #expect(EmeraldPearl.contrast(EmeraldPearl.text(.primary, on: .green), over: EmeraldPearl.headerMint) >= 4.5, "title on the Header Mint")
    }

    @Test(.enabled(if: CalendarMonthR6Tests.appSources != nil)) func theMonthDeltasOverTheInheritedPartSplitAreEpActiveOnlyAndTheLegacyLookIsUnchanged() {
        let views = Self.source("CalendarAgendaViews.swift")
        let month = Self.section(of: views, from: "struct AgendaMonthView: View {", to: "struct CalendarViewSwitch: View {")
        #expect(!month.isEmpty)
        for token in ["@Environment(\\.epActive) private var epActive", "enum Part { case all, header, grid }", "var part = Part.all",
                      "return EP.sage", "guard epActive else { return AgendaLook.dotColor(slot, light: light) }",
                      "private var cellHeight: CGFloat { epActive ? 52 : AgendaLook.target }", "epActive ? Font.caption2 : Font.caption.weight(.semibold)",
                      "epActive ? (cell.isToday ? EP.green : EP.ink)", "epActive ? (cell.isToday ? EP.tintMint : Color.clear)",
                      "(cell.isToday ? (light ? CalendarPalette.accent : Color.accentColor) : (light ? CalendarPalette.ink : Color.primary))",
                      "(cell.isToday ? (light ? CalendarPalette.tint : Color.accentColor.opacity(0.15)) : Color.clear)", ".tint(epActive ? nil : (light ? CalendarPalette.accent : nil))",
                      "Button { onDate(cell.date) } label:", "\"calendar.month.cell.\\(cell.date)\"", "Button { onMove(previous) }", "Button { onMove(next) }",
                      "CalendarAgenda.inRange(previous, today: today)", "CalendarAgenda.inRange(next, today: today)"] {
            #expect(month.contains(token), "\(token)")
        }
        #expect(!month.contains("onMove(today)") && !month.contains("showsToday"))
        let coach = Self.source("CoachCalendar.swift")
        #expect(coach.contains("EPTodayPill(action: goToday)") && coach.contains("private func goToday()"))
        #expect(month.components(separatedBy: "Text(\"\\(cell.day)\")").count - 1 == 1)
    }

    @Test(.enabled(if: CalendarMonthR6Tests.appSources != nil)) func theMonthViewKeepsTodoOutAndNeverNavigatesOrForcesAScheme() {
        let views = Self.source("CalendarAgendaViews.swift")
        let month = Self.section(of: views, from: "struct AgendaMonthView: View {", to: "struct CalendarViewSwitch: View {")
        for token in ["Todo", "To do", "TodoSection", "CalendarTodoHost", "NavigationLink", "NavigationStack", "Navigator", "AppLink", "preferredColorScheme", "Color(hex: 0x", "UIApplication", "openURL"] {
            #expect(!month.contains(token), "\(token)")
        }
        #expect(!month.contains("Color(red:") && !month.contains("UserDefaults") && !month.contains("print("))
    }
}
