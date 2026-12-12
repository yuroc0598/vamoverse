import Foundation
import Testing
@testable import VamoKit

/// Fixture-clock launch warning: missing or bad clock arguments must warn in
/// fixture builds (the false Calendar P0 came from a silent device-clock
/// fallback); a correct launch and any production build stay silent.
/// Pure `BusinessClockLaunch` mapping — no database, no PGlite.
struct BusinessClockWarningTests {
    private static let bundle = BusinessClockLaunch.approvedBundleIdentifier
    private static let now = BusinessClockLaunch.nowKey
    private static let zone = BusinessClockLaunch.zoneKey

    @Test func missingClockArgumentsWarnInFixtureBuilds() {
        let outcome = BusinessClockLaunch.resolve(arguments: ["-VamoBaseURL", "http://127.0.0.1:44103"], fixtureBuild: true, bundleIdentifier: Self.bundle)
        #expect(outcome == .disabled)
        let warning = BusinessClockLaunch.warning(for: outcome, fixtureBuild: true)
        #expect(warning?.contains(Self.now) == true)
        #expect(warning?.contains(Self.zone) == true)
    }

    @Test func badClockValueWarnsWithTheReason() {
        let outcome = BusinessClockLaunch.resolve(arguments: [Self.now, "not-a-date", Self.zone, "America/Los_Angeles"], fixtureBuild: true, bundleIdentifier: Self.bundle)
        guard case .rejected(let reason) = outcome else {
            Issue.record("expected rejected, got \(outcome)")
            return
        }
        #expect(BusinessClockLaunch.warning(for: outcome, fixtureBuild: true) == reason)
    }

    @Test func correctLaunchAndProductionBuildsStaySilent() {
        let ok = BusinessClockLaunch.resolve(arguments: [Self.now, "2026-12-01T00:25:00Z", Self.zone, "America/Los_Angeles"], fixtureBuild: true, bundleIdentifier: Self.bundle)
        guard case .active = ok else {
            Issue.record("expected active, got \(ok)")
            return
        }
        #expect(BusinessClockLaunch.warning(for: ok, fixtureBuild: true) == nil)
        #expect(BusinessClockLaunch.warning(for: .disabled, fixtureBuild: false) == nil)
    }
}
