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

    @Test(.enabled(if: !CoachCalendarMoreTests.source("CoachCalendar.swift").isEmpty)) func theHeaderPlacesTodayThenTheFramedAddWithNoMoreMenuSinceCourtsAndGapLiveInSettings() {
        let coach = Self.source("CoachCalendar.swift")
        let screen = Self.section(of: coach, from: "struct CoachCalendarScreen: View {", to: "struct CalendarWeekScreen: View {")
        let header = screen.range(of: "    private var coachHeader: some View {").map { String(screen[$0.lowerBound...]).components(separatedBy: "\n    }\n")[0] } ?? ""
        let order = ["Text(headerTitle)", "if showsToday {", "EPTodayPill(action: goToday)", "CoachAddMenu(date:", ".fixedSize()"].compactMap { header.range(of: $0)?.lowerBound }
        #expect(order.count == 5 && order == order.sorted())
        #expect(coach.components(separatedBy: "CoachCalendarMoreMenu").count - 1 == 1, "the ⋯ menu survives only as an unreferenced EmptyView stub")
        #expect(!header.contains("ellipsis") && !header.contains("calendar.more"))
        for other in ["CalendarScreen.swift", "HomeScreen.swift", "MainTabs.swift", "CalendarDayGrid.swift", "CalendarAgendaViews.swift", "CalendarTodoHost.swift", "SettingsScreens.swift", "Navigator.swift"] {
            #expect(!Self.source(other).contains("CoachCalendarMoreMenu"), "\(other)")
        }
    }

    @Test(.enabled(if: !CoachCalendarMoreTests.source("CoachCalendar.swift").isEmpty)) func theViewSegmentedTrackSitsInsideTheEighteenPointMargins() {
        let coach = Self.source("CoachCalendar.swift")
        #expect(coach.contains("optionIdentifier: { \"calendar.view.\\($0.rawValue)\" })") && coach.contains(".padding(.horizontal, 2)"))
    }

    @Test(.enabled(if: !CoachCalendarMoreTests.source("CoachCalendar.swift").isEmpty)) func theRetiredMenuRendersNothingAndSettingsOwnsCourtsGapAndCancelRules() {
        let coach = Self.source("CoachCalendar.swift")
        let more = Self.section(of: coach, from: "struct CoachCalendarMoreMenu: View {", to: "struct CoachCalendarScreen: View {")
        #expect(more.contains("EmptyView()"))
        #expect(!more.contains("Menu {") && !more.contains("ellipsis") && !more.contains("calendar.more") && !more.contains("openCourts()") && !more.contains("openGap()"))
        #expect(!coach.contains("CoachCalendarMoreMenu().fixedSize()"), "the ⋯ button is retired with its menu")
        let settings = Self.source("CoachingSettings.swift")
        #expect(settings.contains("struct CoachingCourtsScreen: View {") && settings.contains("struct CoachingGapScreen: View {"))
        #expect(settings.contains(".courtsReorder") && settings.contains(".courtsDelete") && settings.contains(".availabilitySetGap"))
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
        #expect(screen.contains("EPPageHeader(title: CoachCalendarChrome.courtsTitle") && screen.contains(".navigationBarBackButtonHidden(true)") && screen.contains(".toolbar(.hidden, for: .navigationBar)") && screen.contains("ContentUnavailableView(CoachCalendarChrome.courtsUnavailable, systemImage: \"lock\")"))
        for forbidden in ["hours", "Hours", "gap", "Gap", "providerUpdate", "BioSection", "CertificationsSection", "courtsSave", "courtsDelete", "Task {"] { #expect(!screen.contains(forbidden), "\(forbidden)") }
        #expect(settings.components(separatedBy: "CourtsSection(courts:").count - 1 == 2)
        let publicEdit = Self.section(of: settings, from: "struct PublicPageEditScreen: View {", to: "struct CalendarCourtsScreen: View {")
        #expect(publicEdit.contains("BioSection(settings: data.0, reload: reload)\n                CourtsSection(courts: data.1, reload: reload)\n                if data.0.offersCoaching { CertificationsSection(certifications: data.2, reload: reload) }"))
        let courts = Self.section(of: settings, from: "private struct CourtsSection: View {", to: "private struct SafetySection: View {")
        #expect(courts.contains("try await session.api.run(.courtsSave, input)") && courts.contains("try await session.api.run(.courtsDelete, CourtIdInput(courtId: court.id))"))
        #expect(!courts.contains("Button(\"Remove\")") && !courts.contains(".onDelete") && courts.contains("Button(\"Add court\", action: add)"))
        #expect(courts.contains("\"Add a court\"") && courts.contains("FormField(\"Add a court\", text: $name, identifier: \"courts.name\", boxed: true") && courts.contains("Button(\"Add court\", action: add)"))
        #expect(!courts.contains("@State private var adding") && !courts.contains("if adding {") && !courts.contains("\"courts.cancel\""))
        #expect(courts.contains("EPGroupedCard") && courts.contains(".fill(EP.white)") && courts.contains(".strokeBorder(EP.ink, lineWidth: 1)"))
        #expect(courts.contains(".frame(minHeight: 42)"))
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
        #expect(coach.contains("case \"lesson\": return Self.lessonIconName") && coach.contains("if UIImage(systemName: \"tennis.racket\") != nil { return \"tennis.racket\" }") && coach.contains("return \"figure.tennis\"") && coach.contains("case \"hitting\": return \"tennisball\"") && coach.contains("case \"camp\": return \"tent\"") && coach.contains("case \"tournament\": return \"trophy\""), "frame 101 line icons for the add menu, lesson falling back when the racket symbol is missing")
        #expect(coach.contains("AddMenuCopy.label(for: item.key, fallback: item.label)"), "frame 101 labels map by key, server copy stays the fallback")
        #expect(coach.contains("@State private var menuRequest: CoachMenuRequest?") && coach.contains("struct CoachAddMenuCard: View"), "frame 101 menu is a screen-root overlay driven by hoisted state, not a header-local overlay")
        #expect(coach.contains("CoachAddMenuCard(") && coach.contains("onMenuRequest(date, time)") && coach.contains(".offset(y: coachMenuCardTop)"))
        #expect(coach.contains(".frame(width: 205)") && coach.contains(".padding(.trailing, 29)") && !coach.contains("showingMenu"), "the 205pt card sits 29 in from the trailing edge; no header-local menu state remains")
        #expect(coach.contains("onPick: { navigator.open($0, isProvider: true) }"), "the root card opens the same existing links")
        #expect(coach.contains(".frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)"))
        #expect(coach.contains("HStack(spacing: 7) {"))
        #expect(!coach.contains("Menu {"))
    }
}
