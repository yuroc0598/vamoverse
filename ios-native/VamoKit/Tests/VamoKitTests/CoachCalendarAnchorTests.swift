import Foundation
import Testing
@testable import VamoKit

struct CoachCalendarAnchorTests {
    static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("CalendarDayGrid.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test func aWeekAdvancedPastTodayOpensItsFirstDayLikeTheWeb() {
        #expect(CoachCalendarAnchor.dayTarget(fromWeekOf: "2026-12-06", today: "2026-12-04") == "2026-12-06")
        #expect(CoachCalendarAnchor.dayTarget(fromWeekOf: "2026-12-12", today: "2026-12-04") == "2026-12-06")
        #expect(CoachCalendarAnchor.dayTarget(fromWeekOf: "2026-11-22", today: "2026-12-04") == "2026-11-22")
    }

    @Test func theWeekThatContainsTodayOpensToday() {
        for date in ["2026-11-29", "2026-12-01", "2026-12-05"] {
            #expect(CoachCalendarAnchor.dayTarget(fromWeekOf: date, today: "2026-12-04") == "2026-12-04")
        }
        #expect(CoachCalendarAnchor.dayTarget(fromWeekOf: "2026-12-05", today: "2026-12-05") == "2026-12-05")
        #expect(CoachCalendarAnchor.dayTarget(fromWeekOf: "2026-11-29", today: "2026-11-29") == "2026-11-29")
    }

    @Test func theTargetCrossesAYearEndAndRefusesABadDate() {
        #expect(CoachCalendarAnchor.dayTarget(fromWeekOf: "2027-01-03", today: "2026-12-30") == "2027-01-03")
        #expect(CoachCalendarAnchor.dayTarget(fromWeekOf: "2026-12-30", today: "2027-01-01") == "2027-01-01")
        #expect(CoachCalendarAnchor.dayTarget(fromWeekOf: "nonsense", today: "2026-12-04") == "nonsense")
    }

    @Test func onlyWeekToDayRetargetsAndEveryOtherSwitchKeepsTheCurrentDate() {
        let tabs = CalendarViewTab.allCases
        for from in tabs {
            for to in tabs {
                let target = CoachCalendarAnchor.target(from: from, to: to, current: "2026-12-06", today: "2026-12-04")
                #expect(target == "2026-12-06", "\(from) → \(to)")
            }
        }
        #expect(CoachCalendarAnchor.target(from: .week, to: .day, current: "2026-12-06", today: "2026-12-04") == "2026-12-06")
        #expect(CoachCalendarAnchor.target(from: .week, to: .day, current: "2026-11-29", today: "2026-12-04") == "2026-12-04")
        #expect(CoachCalendarAnchor.target(from: .day, to: .week, current: "2026-12-09", today: "2026-12-04") == "2026-12-09")
        #expect(CoachCalendarAnchor.target(from: .month, to: .day, current: "2026-12-09", today: "2026-12-04") == "2026-12-09")
    }

    @Test func theAvailableLookIsTheWhiteFillDashedSageLineAndSecondaryInk() {
        #expect(CalendarAvailableLook.fill == EmeraldPearl.white)
        #expect(CalendarAvailableLook.line == EmeraldPearl.sage)
        #expect(CalendarAvailableLook.ink == EmeraldPearl.readable)
        #expect(CalendarAvailableLook.lineWidth == 1.0)
        #expect(CalendarAvailableLook.dash == [5.0, 3.0])
    }

    @Test(.enabled(if: CoachCalendarAnchorTests.appSources != nil)) func theCoachScreenSharesOneAnchorBetweenDayAndWeekAndRetargetsOnlyThroughTheRule() {
        let coach = Self.source("CoachCalendar.swift")
        let screen = Self.section(of: coach, from: "struct CoachCalendarScreen: View {", to: "struct CalendarWeekScreen: View {")
        #expect(screen.contains("@State private var anchor: String?") && screen.contains("private var current: String { anchor ?? dayDate ?? today }"))
        #expect(!screen.contains("dayDate = nil"))
        #expect(screen.contains("CalendarDayGridScreen(date: tab == .week ? CalendarDates.startOfWeek(current) : (dayDate ?? today), view: tab == .week ? .week : .day,\n                                          onDate: { anchor = $0 }, onDay: { dayDate = $0; stored = CalendarViewTab.day.rawValue }, onSides: { read in if read != .loading { sides = read } })"))
        #expect(screen.contains("private var gridIdentity: String { \"\\(tab == .week ? \"week\" : \"day:\\(dayDate ?? today)\"):\\(todayStamp)\" }"))
        #expect(coach.components(separatedBy: "CalendarDayGridScreen(").count - 1 == 1)
    }

    @Test(.enabled(if: CoachCalendarAnchorTests.appSources != nil)) func theGridReportsEveryDateMoveAndItsAvailableBlocksUseOnlyTheFrozenTokensWhileOtherKindsKeepTheirTint() {
        let grid = Self.source("CalendarDayGrid.swift")
        let move = Self.section(of: grid, from: "    private func move(_ steps: Int) {", to: "    private func fetch(")
        #expect(move.contains("date = CalendarDates.add(view == .day ? steps : steps * 7, to: date)\n        onDate(date)"))
        #expect(grid.contains("var onDate: (String) -> Void = { _ in }"))
        let card = Self.section(of: grid, from: "struct GridEntryCard: View {", to: "struct GridEntryView: View {")
        for token in ["Color(hex: CalendarAvailableLook.ink)", "Color(hex: CalendarAvailableLook.line)", "Color(hex: CalendarAvailableLook.fill)", "StrokeStyle(lineWidth: CalendarAvailableLook.lineWidth, dash: CalendarAvailableLook.dash.map { CGFloat($0) })"] {
            #expect(card.contains(token), "\(token)")
        }
        #expect(card.contains("isAvailable ? availableFill : (isTeaching ? teachFill : tint.opacity(0.2))"))
        #expect(card.contains("private var isTeaching: Bool { !entry.cancelled && CoachScopeProjection.isConfirmedTeaching(kind: entry.kind, item: item) }"))
        #expect(card.contains("private var teachFill: Color { scheme == .light ? Color(hex: CoachCalendarChrome.teachFill) : Color.green.opacity(0.22) }") && card.components(separatedBy: "Color.green").count - 1 == 1)
        #expect(card.contains(".foregroundStyle(isAvailable ? availableInk : (isTeaching ? teachInk : Color.primary))") && card.contains("RoundedRectangle(cornerRadius: 2).fill(item.flatMap { KindStyle.typeColor($0.kind) } ?? (isTeaching ? teachInk : tint))"))
        #expect(!card.contains("tint.opacity(entry.kind == .available ? 0.08 : 0.2)") && !card.contains("strokeBorder(tint,"))
        #expect(card.contains("case .busy: .gray") && card.contains("case .occupied:") && card.contains("case .booked:"))
        #expect(grid.contains("AgendaLook.dash") && grid.contains("CalendarAgenda.clock"))
        #expect(!grid.contains("AgendaRow") && !grid.contains("AgendaChip") && !grid.contains("AgendaMonthView") && !grid.contains("CalendarAgenda.agenda"))
    }
}
