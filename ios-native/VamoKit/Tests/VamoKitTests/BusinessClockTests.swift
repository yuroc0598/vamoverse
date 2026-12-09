import Foundation
import Testing
@testable import VamoKit

/// Native QA business clock (CTO-approved override: `-VamoFixtureBusinessNow` 2026-12-01T00:25:00Z, `-VamoFixtureTimeZone` America/Los_Angeles).
struct BusinessClockTests {
    private static let launchNow = Date(timeIntervalSince1970: 1_796_767_000)
    private static let good = [BusinessClockLaunch.nowKey, "2026-12-01T00:25:00Z", BusinessClockLaunch.zoneKey, "America/Los_Angeles"]

    @Test func theApprovedFixtureValuesActivateAClockThatIsNov30FourTwentyFivePMPacific() throws {
        guard case .active(let clock) = BusinessClockLaunch.resolve(arguments: ["Vamoverse"] + Self.good, fixtureBuild: true, bundleIdentifier: BusinessClockLaunch.approvedBundleIdentifier, systemNow: Self.launchNow) else { Issue.record("expected an active clock"); return }
        #expect(clock.anchor == Date(timeIntervalSince1970: 1_796_084_700) && clock.timeZone.identifier == "America/Los_Angeles")
        let parts = clock.calendar.dateComponents([.year, .month, .day, .hour, .minute], from: clock.now(system: Self.launchNow))
        #expect(parts.year == 2026 && parts.month == 11 && parts.day == 30 && parts.hour == 16 && parts.minute == 25)
        #expect(clock.calendar.identifier == .gregorian && clock.calendar.locale?.identifier == "en_US")
    }

    @Test func theClockAdvancesInRealTimeFromTheLaunchInstant() throws {
        guard case .active(let clock) = BusinessClockLaunch.resolve(arguments: Self.good, fixtureBuild: true, bundleIdentifier: BusinessClockLaunch.approvedBundleIdentifier, systemNow: Self.launchNow) else { Issue.record("expected an active clock"); return }
        #expect(clock.now(system: Self.launchNow.addingTimeInterval(90)) == clock.anchor.addingTimeInterval(90))
        #expect(clock.now(system: Self.launchNow.addingTimeInterval(3600)).timeIntervalSince(clock.now(system: Self.launchNow)) == 3600)
    }

    @Test func aBuildThatIsNotTheNonproductionSimulatorIgnoresTheLaunchValuesEntirely() {
        #expect(BusinessClockLaunch.resolve(arguments: Self.good, fixtureBuild: false, bundleIdentifier: BusinessClockLaunch.approvedBundleIdentifier, systemNow: Self.launchNow) == .disabled)
        #expect(BusinessClockLaunch.resolve(arguments: [BusinessClockLaunch.nowKey, "garbage"], fixtureBuild: false, bundleIdentifier: BusinessClockLaunch.approvedBundleIdentifier, systemNow: Self.launchNow) == .disabled)
        #expect(BusinessClockLaunch.resolve(arguments: ["Vamoverse"], fixtureBuild: true, bundleIdentifier: BusinessClockLaunch.approvedBundleIdentifier, systemNow: Self.launchNow) == .disabled)
    }

    @Test func aWrongOrMissingBundleIsRefusedEvenInAFixtureBuildAndNoValuesMeansNoClock() {
        for bundle in ["com.vamoverse.app", "com.vamoverse.app.dev.extra", "", nil] {
            let outcome = BusinessClockLaunch.resolve(arguments: Self.good, fixtureBuild: true, bundleIdentifier: bundle, systemNow: Self.launchNow)
            if case .rejected = outcome {} else { Issue.record("expected a refusal for \(bundle ?? "nil")") }
        }
        #expect(BusinessClockLaunch.resolve(arguments: ["Vamoverse"], fixtureBuild: true, bundleIdentifier: "com.vamoverse.app", systemNow: Self.launchNow) == .disabled)
        #expect(BusinessClockLaunch.approvedBundleIdentifier == "com.vamoverse.app.dev")
    }

    @Test func invalidOrPartialSettingsAreRejectedNeverGuessed() {
        func outcome(_ args: [String]) -> BusinessClockLaunch.Outcome { BusinessClockLaunch.resolve(arguments: args, fixtureBuild: true, bundleIdentifier: BusinessClockLaunch.approvedBundleIdentifier, systemNow: Self.launchNow) }
        func rejected(_ args: [String]) -> Bool { if case .rejected = outcome(args) { true } else { false } }
        #expect(rejected([BusinessClockLaunch.nowKey, "2026-12-01T00:25:00Z"]), "the zone is required with the instant")
        #expect(rejected([BusinessClockLaunch.zoneKey, "America/Los_Angeles"]), "the instant is required with the zone")
        #expect(rejected([BusinessClockLaunch.nowKey, "2026-12-01T00:25:00Z", BusinessClockLaunch.zoneKey]), "a key without a value")
        #expect(rejected([BusinessClockLaunch.nowKey, "2026-12-01", BusinessClockLaunch.zoneKey, "America/Los_Angeles"]))
        #expect(rejected([BusinessClockLaunch.nowKey, "2026-12-01T00:25:00+00:00", BusinessClockLaunch.zoneKey, "America/Los_Angeles"]))
        #expect(rejected([BusinessClockLaunch.nowKey, "2026-13-01T00:25:00Z", BusinessClockLaunch.zoneKey, "America/Los_Angeles"]))
        #expect(rejected([BusinessClockLaunch.nowKey, "2026-12-01T00:25:00Z", BusinessClockLaunch.zoneKey, "Not/AZone"]))
        #expect(rejected([BusinessClockLaunch.nowKey, "2026-12-01T00:25:00Z", BusinessClockLaunch.zoneKey, "america/los_angeles"]), "the identifier must be exact")
    }

    @Test func withNoClockInstalledTheSeamIsTheSystemClockZoneAndCalendar() {
        #expect(Business.clock == nil)
        #expect(abs(Business.now().timeIntervalSinceNow) < 5 && Business.timeZone == TimeZone.current && Business.calendar == Calendar.current)
    }

    private static let directory: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String { (try? String(contentsOf: directory.appendingPathComponent(name), encoding: .utf8)) ?? "" }

    @Test(.enabled(if: !BusinessClockTests.source("AppClock.swift").isEmpty)) func theGateIsTheNonproductionSimulatorBuildAndAuthToastAndElapsedTimersNeverReadTheClock() {
        let clock = Self.source("AppClock.swift")
        #expect(clock.contains("#if targetEnvironment(simulator) && VAMO_FIXTURE_CLOCK\n        let outcome = BusinessClockLaunch.resolve(arguments: arguments, fixtureBuild: true, bundleIdentifier: bundleIdentifier)\n        #else\n        let outcome = BusinessClockLaunch.resolve(arguments: arguments, fixtureBuild: false, bundleIdentifier: bundleIdentifier)\n        #endif"))
        #expect(!clock.contains("DEBUG"), "no global DEBUG gate")
        #expect(clock.contains("static let buildMarker = \"vamo-fixture-clock:compiled-in\"") && clock.contains("static let buildMarker = \"vamo-fixture-clock:compiled-out\""), "the built executable carries exactly one marker for the no-device probe")
        #expect(Self.source("VamoverseApp.swift").contains("init() { AppClock.start() }"))
        for name in ["SignInView.swift", "SessionStore.swift", "Toasts.swift", "ChangeMobileScreens.swift", "ChangePasswordFlow.swift", "VisitorShell.swift"] {
            #expect(!Self.source(name).contains("Business."), "\(name) keeps the system clock")
        }
        let engine = (try? String(contentsOf: Self.directory.deletingLastPathComponent().appendingPathComponent("VamoKit/Sources/VamoKit/ChangeMobileEngine.swift"), encoding: .utf8)) ?? ""
        #expect(!engine.contains("Business."))
        let grid = Self.source("CalendarDayGrid.swift")
        #expect(grid.contains("let now = Business.now()\n        let isToday = now >= layout.dayStart") && grid.contains("deviceZone: Business.timeZone.identifier, now: Business.now())") && grid.contains("now: Business.now(), highlighted: selection.highlighted"))
        #expect(Self.source("CoachCalendar.swift").contains("Business.calendar.dateComponents([.year, .month, .day], from: Business.now())"))
    }
}
