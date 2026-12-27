import Foundation
import Testing
@testable import VamoKit

struct CalendarReadOnlyBoundaryTests {
    private static let appDirectory: URL? = {
        if let path = ProcessInfo.processInfo.environment["VK_APP_SOURCES"] { return URL(fileURLWithPath: path, isDirectory: true) }
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("CalendarReadOnlyViews.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let appDirectory else { return "" }
        return (try? String(contentsOf: appDirectory.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func allSources() -> [(name: String, text: String)] {
        guard let appDirectory, let names = try? FileManager.default.contentsOfDirectory(atPath: appDirectory.path) else { return [] }
        return names.filter { $0.hasSuffix(".swift") }.sorted().map { ($0, source($0)) }
    }

    @Test(.enabled(if: CalendarReadOnlyBoundaryTests.appDirectory != nil)) func theReadOnlyViewsUseTheLayoutTypeOnlyAsPureGeometryAndNothingElseOutsideTheGridNamesIt() {
        let views = Self.source("CalendarReadOnlyViews.swift")
        #expect(views.components(separatedBy: "DayGridLayout").count - 1 == 3)
        #expect(views.contains("let layout: DayGridLayout\n") && views.components(separatedBy: "DayGridLayout.agenda(date: date, timeZoneId: zone, items: dayItems)").count - 1 == 2)
        #expect(!views.contains("DayGridLayout.make(") && !views.contains("DayGridLayout.build(") && !views.contains("DayFrame"))
        let users = Self.allSources().filter { $0.text.contains("DayGridLayout") }.map(\.name)
        #expect(users == ["CalendarDayGrid.swift", "CalendarReadOnlyViews.swift"])
    }

    @Test(.enabled(if: CalendarReadOnlyBoundaryTests.appDirectory != nil)) func theReadOnlyPathCannotMountTheEditableGridCallProviderCommandsOrUseAvailabilityAndSheetEditing() {
        let host = Self.source("CalendarReadOnlyHost.swift")
        let views = Self.source("CalendarReadOnlyViews.swift")
        #expect(!host.isEmpty && !views.isEmpty)
        for (name, text) in [("CalendarReadOnlyHost.swift", host), ("CalendarReadOnlyViews.swift", views)] {
            for token in ["CalendarDayGridScreen", "CalendarDayGrid", "CalendarAvailabilitySheet", "AvailabilityRead", "GridSelection", "CalendarDaySession", "CalendarDayModel", "CalendarScope", "AnchoredMenu", "GridFocus", "GridCopy",
                          ".calendarDays", ".calendarWeeks", "availability", "Availability", ".sheet(", ".presentationDetents", "Menu", "onTapGesture", "LongPressGesture", "perform(", "Toasts", "toasts", "confirm", "Call<", "UserDefaults"] {
                #expect(!text.contains(token), "\(name) \(token)")
            }
        }
        #expect(!host.contains("DragGesture"))
        #expect(views.contains("DragGesture(minimumDistance: 60)") && views.contains("hop(7)") && views.contains("hop(-7)") && views.contains("onDate(next)") && views.contains("onDate(prev)"))
        #expect(host.components(separatedBy: "session.api.run(").count - 1 == 1 && host.contains("let result = try await session.api.run(.getCalendar, input)"))
        #expect(!views.contains(".run(") && !views.contains("api."))
        let mounts = Self.allSources().filter { $0.text.contains("CalendarDayGridScreen(") }.map(\.name)
        #expect(mounts == ["CoachCalendar.swift"])
    }

    @Test(.enabled(if: CalendarReadOnlyBoundaryTests.appDirectory != nil)) func theHomeScreenReadsOnlyTheSameSixAuthorizedCommandsAndTheReadOnlyRowsOpenOnlyTheirOwnRoute() {
        let home = Self.source("HomeScreen.swift")
        for command in [".getCalendar,", ".listBookings,", ".listCredits,", ".listMyCoaches,", ".listHostedEvents,", ".listRegistrations,"] { #expect(home.contains(command), "\(command)") }
        #expect(home.components(separatedBy: "session.api.").count - 1 == 6)
        for token in [".calendarDays", ".calendarWeeks", "availability", "Availability", "CalendarDayGridScreen"] { #expect(!home.contains(token), "\(token)") }
        let views = Self.source("CalendarReadOnlyViews.swift")
        #expect(views.components(separatedBy: "navigator.open(").count - 1 == 1)
    }
}
