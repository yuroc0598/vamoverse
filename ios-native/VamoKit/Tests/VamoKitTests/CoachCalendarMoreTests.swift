import Foundation
import Testing
@testable import VamoKit

struct CoachCalendarMoreTests {
    private static let root: URL = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        return directory.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String {
        (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test func moreIsOfferedOnlyToAConfirmedProviderAndNullOrStaleRolesHideIt() {
        #expect(CoachCalendarChrome.showsMore(isProvider: true, confirmed: true))
        #expect(!CoachCalendarChrome.showsMore(isProvider: true, confirmed: false))
        #expect(!CoachCalendarChrome.showsMore(isProvider: false, confirmed: true))
        #expect(!CoachCalendarChrome.showsMore(isProvider: nil, confirmed: true))
        #expect(!CoachCalendarChrome.showsMore(isProvider: nil, confirmed: false))
        #expect(!CoachCalendarChrome.showsMore(isProvider: false, confirmed: false))
    }

    @Test func theLabelsAreMoreCourtsAndTimeBetweenLessonsAndOnlyTheGapLabelsMentionIt() {
        #expect(CoachCalendarChrome.gapLabel == "Time between lessons" && CoachCalendarChrome.gapTitle == "Time between lessons")
        #expect(CoachCalendarChrome.moreLabel == "More" && CoachCalendarChrome.courtsLabel == "Courts" && CoachCalendarChrome.courtsTitle == "Courts")
        for text in [CoachCalendarChrome.moreLabel, CoachCalendarChrome.courtsLabel, CoachCalendarChrome.courtsTitle, CoachCalendarChrome.courtsUnavailable] {
            #expect(!text.localizedCaseInsensitiveContains("between") && !text.localizedCaseInsensitiveContains("gap") && !text.localizedCaseInsensitiveContains("hours"))
        }
    }

    @Test func theCourtsRouteIsNativeOnlyKeepsTheCalendarPathAndNameAndIsNeverProducedByParsingAPath() {
        #expect(AppLink.calendarCourts.path == "/calendar")
        #expect(AppLink.calendarCourts.activityScreen.name == AppLink.coachCalendar(view: nil).activityScreen.name)
        for path in ["/calendar", "/calendar?view=week", "/calendar/courts", "/me/courts", "/me/public-page", "/settings/calendar", "/courts", "vamoverse://calendar"] {
            #expect(AppLink.parse(path) != .calendarCourts, "\(path)")
        }
        #expect(AppLink.calendarCourts != AppLink.coachCalendar(view: nil) && AppLink.calendarCourts != AppLink.publicEdit)
    }

    @Test(.enabled(if: !CoachCalendarMoreTests.source("CoachCalendar.swift").isEmpty)) func theHeaderPlacesTodayThenMoreThenTheFramedAddAndMoreLivesOnlyInTheCoachCalendarFile() {
        let coach = Self.source("CoachCalendar.swift")
        let screen = Self.section(of: coach, from: "struct CoachCalendarScreen: View {", to: "struct CalendarWeekScreen: View {")
        let header = screen.range(of: "    private var coachHeader: some View {").map { String(screen[$0.lowerBound...]).components(separatedBy: "\n    }\n")[0] } ?? ""
        let order = ["Text(headerTitle)", "if showsToday {", ".accessibilityIdentifier(\"calendar.today\")", "CoachCalendarMoreMenu().fixedSize()", "CoachAddMenu(framed: true).fixedSize()"].compactMap { header.range(of: $0)?.lowerBound }
        #expect(order.count == 5 && order == order.sorted())
        #expect(header.contains("CoachCalendarMoreMenu().fixedSize()\n            CoachAddMenu(framed: true).fixedSize()"))
        #expect(header.components(separatedBy: "CoachCalendarMoreMenu()").count - 1 == 1)
        for other in ["CalendarScreen.swift", "HomeScreen.swift", "MainTabs.swift", "CalendarDayGrid.swift", "CalendarAgendaViews.swift", "CalendarTodoHost.swift", "SettingsScreens.swift", "Navigator.swift"] {
            #expect(!Self.source(other).contains("CoachCalendarMoreMenu"), "\(other)")
        }
        #expect(coach.components(separatedBy: "struct CoachCalendarMoreMenu: View {").count - 1 == 1)
    }

    @Test(.enabled(if: !CoachCalendarMoreTests.source("CoachCalendar.swift").isEmpty)) func theMenuHasOneCourtsRowAnAccessibleFortyFourPointAccentGlyphAndRechecksTheConfirmedProviderOnTap() {
        let coach = Self.source("CoachCalendar.swift")
        let more = Self.section(of: coach, from: "struct CoachCalendarMoreMenu: View {", to: "struct CoachCalendarScreen: View {")
        #expect(more.contains("CoachCalendarChrome.showsMore(isProvider: session.account?.isProvider, confirmed: session.confirmedGeneration == session.signInGeneration)"))
        #expect(more.contains("Button { openCourts() } label: { Text(CoachCalendarChrome.courtsLabel) }") && more.contains("Button { openGap() } label: { Text(CoachCalendarChrome.gapLabel) }") && more.components(separatedBy: "Button {").count - 1 == 2)
        #expect(more.range(of: "openCourts() } label")!.lowerBound < more.range(of: "openGap() } label")!.lowerBound, "Courts stays the first row")
        #expect(more.contains(".frame(width: CoachCalendarChrome.target, height: CoachCalendarChrome.target)") && more.contains(".accessibilityLabel(CoachCalendarChrome.moreLabel)"))
        #expect(more.contains(".accessibilityIdentifier(\"calendar.more\")") && more.contains(".accessibilityIdentifier(\"calendar.more.courts\")"))
        #expect(more.contains("epActive || scheme == .light ? EP.green : Color.accentColor"))
        #expect(more.contains("private func openCourts() {\n        guard allowed else { return }\n        navigator.open(.calendarCourts, isProvider: true)\n    }"))
        #expect(more.contains("private func openGap() {\n        guard allowed else { return }\n        navigator.open(.calendarGap, isProvider: true)\n    }"))
        #expect(more.components(separatedBy: "navigator.open(").count - 1 == 2)
        #expect(more.components(separatedBy: ".background").count - 1 == 1 && more.contains(".background(epActive || scheme == .light ? EP.white : Color.clear,"), "the only fill is the white round tile")
        for forbidden in ["session.api", "Task {", "hours", "Hours", "Time between", "providerUpdate", "Edit"] { #expect(!more.contains(forbidden), "\(forbidden)") }
        #expect(!coach.contains("CalendarPalette."))
    }

    @Test(.enabled(if: !CoachCalendarMoreTests.source("Navigator.swift").isEmpty)) func theCourtsRoutePushesOnTheCurrentStackAndIsProviderGatedAtTheDestination() {
        let navigator = Self.source("Navigator.swift")
        let root = navigator.components(separatedBy: "private func rootTab(for link: AppLink, isProvider: Bool) -> AppTab? {")[1].components(separatedBy: "\n    }\n")[0]
        #expect(!root.contains(".calendarCourts") && root.contains("default: nil"))
        #expect(navigator.contains("case .calendarCourts: if account.isProvider { CalendarCourtsScreen() } else { ContentUnavailableView(CoachCalendarChrome.courtsUnavailable, systemImage: \"lock\") }"))
        #expect(navigator.components(separatedBy: ".calendarCourts").count - 1 == 1)
    }

    @Test(.enabled(if: !CoachCalendarMoreTests.source("SettingsScreens.swift").isEmpty)) func theCourtsScreenReusesTheExistingSectionAndOnlyTheExistingListCommandAndIsScopeKeyed() {
        let settings = Self.source("SettingsScreens.swift")
        let screen = Self.section(of: settings, from: "struct CalendarCourtsScreen: View {", to: "private struct BioSection: View {")
        #expect(screen.contains("if session.account?.isProvider == true, let scope = checkoutScope(session) {"))
        #expect(screen.contains("try await session.api.run(.courtsList)") && screen.components(separatedBy: "session.api.run(").count - 1 == 1)
        #expect(screen.contains("CourtsSection(courts: courts, reload: reload)") && screen.contains(".id(scope)") && screen.contains("reloadsOnDataChange: false"))
        #expect(screen.contains(".navigationTitle(CoachCalendarChrome.courtsTitle)") && screen.contains("ContentUnavailableView(CoachCalendarChrome.courtsUnavailable, systemImage: \"lock\")"))
        for forbidden in ["hours", "Hours", "gap", "Gap", "providerUpdate", "BioSection", "CertificationsSection", "courtsSave", "courtsDelete", "Task {"] { #expect(!screen.contains(forbidden), "\(forbidden)") }
        #expect(settings.components(separatedBy: "CourtsSection(courts:").count - 1 == 2)
        let publicEdit = Self.section(of: settings, from: "struct PublicPageEditScreen: View {", to: "struct CalendarCourtsScreen: View {")
        #expect(publicEdit.contains("BioSection(settings: data.0, reload: reload)\n                CourtsSection(courts: data.1, reload: reload)\n                if data.0.offersCoaching { CertificationsSection(certifications: data.2, reload: reload) }"))
        let courts = Self.section(of: settings, from: "private struct CourtsSection: View {", to: "private struct SafetySection: View {")
        #expect(courts.contains("try await session.api.run(.courtsSave, input)") && courts.contains("try await session.api.run(.courtsDelete, CourtIdInput(courtId: court.id))"))
        #expect(!courts.contains("Button(\"Remove\")") && !courts.contains(".onDelete") && courts.contains("Button(\"Add court\", action: add)"))
        #expect(courts.contains("\"Add a court\"") && courts.contains("@State private var adding = false") && courts.contains("if adding {"))
        let gated = courts.components(separatedBy: "if adding {").dropFirst().first?.components(separatedBy: "} else {").first ?? ""
        #expect(gated.contains("FormField(\"Court name\"") && gated.contains("FormField(\"When booking opens (optional)\"") && gated.contains("Button(\"Add court\", action: add)"))
        #expect(!courts.components(separatedBy: "if adding {").first!.contains("FormField(\"Court name\""))
        #expect(courts.contains("\"courts.cancel\"") && courts.contains("adding = false"))
        #expect(courts.contains("\"courts.check.\\(court.id)\"") && courts.contains("setActive(court, !(court.active ?? true))") && courts.contains("id: court.id, active: active"))
    }

    @Test func theCourtActiveFlagDecodesWithAbsentDefaults() throws {
        let full = try JSONDecoder().decode(Court.self, from: Data(#"{"id":"c1","name":"Fremont","address":null,"notes":null,"bookingUrl":null,"bookingNote":null,"active":false}"#.utf8))
        #expect(full.active == false)
        let legacy = try JSONDecoder().decode(Court.self, from: Data(#"{"id":"c1","name":"Fremont","address":null,"notes":null,"bookingUrl":null,"bookingNote":null}"#.utf8))
        #expect(legacy.active == nil)
    }

    @Test(.enabled(if: !CoachCalendarMoreTests.source("CoachCalendar.swift").isEmpty)) func theOriginatingCalendarStateStaysOnTheStackAndNoTimeBetweenLessonsOrGapCommandIsWired() {
        let coach = Self.source("CoachCalendar.swift")
        let screen = Self.section(of: coach, from: "struct CoachCalendarScreen: View {", to: "struct CalendarWeekScreen: View {")
        #expect(screen.contains("@AppStorage(CoachPrefs.calendarView) private var stored = \"day\"") && screen.contains("@State private var dayDate: String?") && screen.contains("@State private var anchor: String?"))
        for name in ["CoachCalendar.swift", "SettingsScreens.swift", "Navigator.swift"] {
            let text = Self.source(name)
            for forbidden in ["hoursSet", "hoursGet", "setGap", "Time between lessons", "gapMinutes"] { #expect(!text.contains(forbidden), "\(name) \(forbidden)") }
        }
    }

    @Test(.enabled(if: !CoachCalendarMoreTests.source("CoachCalendar.swift").isEmpty)) func theAddMenuReadsLessonCampTournamentWithRacketTentAndTrophy() {
        let coach = Self.source("CoachCalendar.swift")
        #expect(coach.contains("case \"lesson\": return \"Lesson\"") && coach.contains("case \"camp\": return \"Camp\"") && coach.contains("case \"tournament\": return \"Tournament\""), "frame 101 short labels")
        #expect(coach.contains("key == \"lesson\" ? \"figure.tennis\" : fallback"), "frame 101 racket for Lesson; tent and trophy ride KindStyle")
        #expect(coach.contains("CoachAddMenu.label(for: item.key, fallback: item.label)"), "frame 101 labels map by key, server copy stays the fallback")
    }
}
