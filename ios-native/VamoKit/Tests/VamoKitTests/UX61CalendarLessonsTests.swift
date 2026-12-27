import Foundation
import Testing
@testable import VamoKit

struct UX61CalendarLessonsTests {
    private static let directory: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String { (try? String(contentsOf: directory.appendingPathComponent(name), encoding: .utf8)) ?? "" }
    private static var present: Bool { !source("CoachCalendar.swift").isEmpty }

    @Test func dayGridUsesTheApprovedSixtySixPointHour() {
        #expect(DayGridMetrics.defaultHourHeight == 66)
    }

    @Test(.enabled(if: UX61CalendarLessonsTests.present)) func gridGuttersAndHourHeightsMatchTheApprovedReference() {
        let grid = Self.source("CalendarDayGrid.swift")
        #expect(grid.contains("static let dayGutter: CGFloat = 44") && grid.contains("static let weekGutter: CGFloat = 30") && grid.contains("static let weekHourHeight: CGFloat = 34") && grid.contains("static let weekHeader: CGFloat = 38"))
        let readOnly = Self.source("CalendarReadOnlyViews.swift")
        #expect(readOnly.contains("static let gutter: CGFloat = 44") && readOnly.contains("static let weekGutter: CGFloat = 30") && readOnly.contains("static let weekHourHeight: CGFloat = 34"))
        #expect(!grid.contains("GridConstants.gutter") && !grid.contains("GridConstants.hourHeight") && !readOnly.contains("ReadOnlyGrid.hourHeight"))
        #expect(grid.contains("Text(entry.visibleLabel).font(.caption.weight(.semibold)).strikethrough(entry.cancelled).lineLimit(1)"), "Week titles stay one truncated line")
    }

    @Test(.enabled(if: UX61CalendarLessonsTests.present)) func dayEntryRowsMatchTheApprovedReference() {
        let grid = Self.source("CalendarDayGrid.swift")
        #expect(grid.contains("RoundedRectangle(cornerRadius: 2).fill(item.flatMap { KindStyle.typeColor($0.kind) } ?? EP.sage).frame(width: 3)"), "event blocks carry the kind strip, sage when unknown")
        #expect(grid.contains(".accessibilityIdentifier(\"calendar.gridWho\")") && grid.components(separatedBy: "heightMinutes >=").count - 1 == 2 && grid.contains("entry.heightMinutes >= (compact ? 45 : 60)") && grid.contains("if clash, !compact, entry.heightMinutes >= 60"), "the who avatar keeps its non-visual identifier; short blocks hide time, they gain no attendee line")
        #expect(grid.contains("if let tag = item?.payTag { PayTagView(tag: tag) }"), "the pay tag is kept and rides trailing")
    }

    @Test(.enabled(if: UX61CalendarLessonsTests.present)) func calendarAddIsHiddenDirectOrAMenuByTheCountOfValidChoices() {
        let coach = Self.source("CoachCalendar.swift")
        let add = coach.components(separatedBy: "struct CoachAddMenu: View {").last?.components(separatedBy: "struct CoachCalendarMoreMenu: View {").first ?? ""
        for token in ["SingleActionChoice.resolve(count: items.count)", "case .hidden:\n            EmptyView()", "case .direct:\n            Button { navigator.open(items[0].link, isProvider: true) } label: { plusFace }",
                      "(navigator.coachNav?.add ?? []).compactMap { item in Self.link(item.key, date: date, time: time).map { (item.key, item.label, $0) } }", "case .menu:\n            Button { onMenuRequest((date, time)) } label: { plusFace }", ".accessibilityHint(items[0].label)"] {
            #expect(add.contains(token), "\(token)")
        }
        #expect(add.components(separatedBy: "navigator.open(").count - 1 == 1, "the direct button opens its link here; the menu rows open theirs from the root card")
    }

    @Test(.enabled(if: UX61CalendarLessonsTests.present)) func stopSeriesIsTheDirectSoleActionThatOpensTheExistingPreview() {
        let offering = Self.source("OfferingScreens.swift")
        #expect(offering.contains("Button(role: .destructive) { Task { await previewStop() } } label: { Text(\"Stop series\").foregroundStyle(SagePaint.destructive) }\n                            .accessibilityIdentifier(\"offering.stopSeries\")"))
        #expect(!offering.contains("\"offering.menu\"") && !offering.contains("Series options"))
        #expect(offering.contains("if data.offering.status == \"active\" && !once {") && offering.contains("StopSeriesCard(preview: preview, cardId: \"offering.stop.card\""))
        let direct = offering.components(separatedBy: "Button(role: .destructive) { Task { await previewStop() } }").count - 1
        #expect(direct == 1 && !offering.contains("Task { await stop(") || offering.contains("Task { await stop(cancelBooked:"), "the first tap only previews; stop runs from the alert buttons")
    }

    @Test(.enabled(if: UX61CalendarLessonsTests.present)) func lessonsStartsOnCurrentWithNoShortcutOrGenericAdd() {
        let lessons = Self.source("LessonsScreen.swift")
        let list = lessons.components(separatedBy: "private func lessonList(").last ?? ""
        #expect(list.contains("List {\n            Section {\n                if data.current.isEmpty { Text(\"Nothing yet.\")"), "Current is the first section")
        for banned in ["When and where", "lessons.calendar", "offerings.add", "newOffering", "Add a lesson", "Add paid hitting", "coachCalendar"] { #expect(!lessons.contains(banned), "\(banned)") }
    }

    @Test(.enabled(if: UX61CalendarLessonsTests.present)) func theAddMenuLessonRouteOpensTheSingleLessonScreen() {
        let navigator = Self.source("Navigator.swift")
        #expect(navigator.contains("case .newLesson(let date, let time, let player, let kind, let request): SingleLessonScreen(initialDate: date, initialTime: time, initialPlayerId: player, initialKind: kind, lessonRequestId: request)"), "the + menu Lesson entry opens the single-lesson flow; series/group stay on OfferingForm")
    }

    @Test(.enabled(if: UX61CalendarLessonsTests.present)) func theLengthRowIsAPillThatOpensSixtyNinetyOneTwenty() {
        let row = Self.source("FormLengthRow.swift")
        #expect(row.contains("Text(\"Length\")") && row.contains("private var valueText: String { \"\\(selection) min\" }"))
        #expect(row.contains("var options = [60, 90, 120]") && row.contains("Image(systemName: \"checkmark\")") && row.contains("Rectangle().fill(EP.hairline)"))
        #expect(row.contains(".background(expanded ? EP.tintMint : Color(hex: 0xEEF1F0), in: RoundedRectangle(cornerRadius: 8, style: .continuous))"))
        let screen = Self.source("SingleLessonScreen.swift")
        #expect(screen.contains("FormLengthRow(selection: $length, identifier: \"lessonForm.length\", labelWeight: .regular, inCard: true)"))
        #expect(!screen.contains("EPSegmented(selection: $length"))
    }

    @Test(.enabled(if: UX61CalendarLessonsTests.present)) func theComposerIsAFullWidthScrollViewWithTheFoundationToggle() {
        let screen = Self.source("SingleLessonScreen.swift")
        #expect(screen.contains("ScrollView {") && screen.contains("VStack(alignment: .leading, spacing: 16) {"))
        #expect(screen.contains(".padding(.horizontal, 17)") && screen.contains(".background(EP.white)"))
        #expect(!screen.contains("Form {") && !screen.contains("Section {"))
        #expect(screen.contains(".toggleStyle(EPToggleStyle())"))
    }

    private func blockEntry(_ start: String, _ end: String) -> GridBusyBlock {
        let formatter = ISO8601DateFormatter()
        return GridBusyBlock(id: "b\(start)", startsAt: formatter.date(from: start) ?? Date(timeIntervalSince1970: 0), endsAt: formatter.date(from: end) ?? Date(timeIntervalSince1970: 0), timeText: "", weekly: false, repeatText: nil)
    }

    @Test func theDayGridAnchorsOnNowOnTodayElsewhereOnTheFirstItem() throws {
        let formatter = ISO8601DateFormatter()
        let firstItem = blockEntry("2026-12-01T23:00:00Z", "2026-12-02T01:00:00Z")
        let day = try #require(DayGridLayout.make(date: "2026-12-01", timeZoneId: "America/Los_Angeles", items: [], blocks: [firstItem]))
        let metrics = DayGridMetrics(layout: day)
        let itemStart = try #require(day.entries.map(\.start).min())
        let itemRow = try #require(metrics.rows.lastIndex { $0.start <= itemStart })
        let early = try #require(formatter.date(from: "2026-12-01T17:30:00Z"))
        let late = try #require(formatter.date(from: "2026-12-02T03:30:00Z"))
        let earlyRow = try #require(metrics.rows.lastIndex { $0.start <= early })
        #expect(metrics.anchorRow(entries: day.entries, now: early, isToday: false) == itemRow, "another day: the first item")
        #expect(metrics.anchorRow(entries: day.entries, now: early, isToday: true) == earlyRow, "today: now")
        #expect(metrics.anchorRow(entries: day.entries, now: late, isToday: true) == metrics.rows.lastIndex { $0.start <= late }, "today, first item before now: still now")
        let empty = try #require(DayGridLayout.make(date: "2026-12-01", timeZoneId: "America/Los_Angeles", items: [], blocks: []))
        let emptyMetrics = DayGridMetrics(layout: empty)
        #expect(emptyMetrics.anchorRow(entries: empty.entries, now: early, isToday: false) == nil)
        #expect(emptyMetrics.anchorRow(entries: empty.entries, now: early, isToday: true) != nil)
    }

    @Test(.enabled(if: UX61CalendarLessonsTests.present)) func theDayGridScrollsToTheAnchorOnceAndCardsCarryTheInlineCircle() {
        let grid = Self.source("CalendarDayGrid.swift")
        for token in ["ScrollViewReader { reader in", ".onAppear { anchorOnce(reader) }", "guard anchoredDay != layout.dayStart else { return }", "reader.scrollTo(layout.rows[row].id, anchor: .top)", ".id(row.id)",
                      "static let avatarSize: CGFloat = 24", "static let avatarGap: CGFloat = 5", ".background(EP.white, in: Circle())"] { #expect(grid.contains(token), "\(token)") }
    }

    @Test(.enabled(if: UX61CalendarLessonsTests.present)) func theListRowUsesTheApprovedFourColumnGridWhenEmeraldActive() {
        let look = Self.source("CalendarAgendaLook.swift")
        // BANK 73-5: epTimeColumn 55->64 keeps "9:00 AM"/"11:30 AM" left edges at 0pt diff (widest label + gap).
        for token in ["static let epTimeColumn: CGFloat = 64", "static let epIconColumn: CGFloat = 32", "static let epStatusColumn: CGFloat = 76", "static let epColumnGap: CGFloat = 8", "static let epRowMinHeight: CGFloat = 58", "static let epRowInset: CGFloat = 10"] { #expect(look.contains(token), "\(token)") }
        let views = Self.source("CalendarAgendaViews.swift")
        // BANK 74-10: short tags ride the title HStack (top line only); subtitle spans full width; still no minWidth:76 dead zone.
        #expect(views.contains("if epActive { epContent } else { legacyContent }") && views.contains(".frame(minWidth: AgendaLook.epTimeColumn, alignment: .leading)") && views.contains("HStack(spacing: 6) {") && views.contains(".fixedSize(horizontal: true, vertical: false)") && views.contains("foregroundStyle(item.isCancelled ? EP.red : EP.readable)"))
        #expect(!views.contains(".frame(minWidth: AgendaLook.epStatusColumn") && !views.contains("hasRightContent"), "no status dead zone, no separate right column")
        #expect(Self.source("CalendarReadOnlyViews.swift").components(separatedBy: ".strikethrough(entry.cancelled).lineLimit(1)").count - 1 >= 2, "Week and read-only titles are one truncated line, never mid-word breaks")
    }
}
