import Foundation
import VamoKit

enum AppClock {
    #if targetEnvironment(simulator) && VAMO_FIXTURE_CLOCK
    static let buildMarker = "vamo-fixture-clock:compiled-in"
    #else
    static let buildMarker = "vamo-fixture-clock:compiled-out"
    #endif

    #if targetEnvironment(simulator) && VAMO_FIXTURE_CLOCK
    private final class WarningBox: @unchecked Sendable {
        let lock = NSLock()
        var message: String?
    }
    private static let warningBox = WarningBox()
    static var launchWarning: String? {
        get { warningBox.lock.lock(); defer { warningBox.lock.unlock() }; return warningBox.message }
        set { warningBox.lock.lock(); defer { warningBox.lock.unlock() }; warningBox.message = newValue }
    }
    #endif

    static func start(arguments: [String] = CommandLine.arguments, bundleIdentifier: String? = Bundle.main.bundleIdentifier) {
        #if targetEnvironment(simulator) && VAMO_FIXTURE_CLOCK
        let outcome = BusinessClockLaunch.resolve(arguments: arguments, fixtureBuild: true, bundleIdentifier: bundleIdentifier)
        switch outcome {
        case .active(let clock):
            Business.install(clock)
        case .disabled, .rejected:
            launchWarning = BusinessClockLaunch.warning(for: outcome, fixtureBuild: true)
        }
        #else
        if case .active(let clock) = BusinessClockLaunch.resolve(arguments: arguments, fixtureBuild: false, bundleIdentifier: bundleIdentifier) { Business.install(clock) }
        #endif
        precondition(!buildMarker.isEmpty)
    }
}
