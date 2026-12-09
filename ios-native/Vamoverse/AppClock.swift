import Foundation
import VamoKit

/// Installs the native QA business clock from the launch arguments. It exists only in a simulator build compiled with the dedicated
/// `VAMO_FIXTURE_CLOCK` Swift define and only for the approved dev bundle; a device, release or default build never reads the arguments.
enum AppClock {
    #if targetEnvironment(simulator) && VAMO_FIXTURE_CLOCK
    static let buildMarker = "vamo-fixture-clock:compiled-in"
    #else
    static let buildMarker = "vamo-fixture-clock:compiled-out"
    #endif

    static func start(arguments: [String] = CommandLine.arguments, bundleIdentifier: String? = Bundle.main.bundleIdentifier) {
        #if targetEnvironment(simulator) && VAMO_FIXTURE_CLOCK
        let outcome = BusinessClockLaunch.resolve(arguments: arguments, fixtureBuild: true, bundleIdentifier: bundleIdentifier)
        #else
        let outcome = BusinessClockLaunch.resolve(arguments: arguments, fixtureBuild: false, bundleIdentifier: bundleIdentifier)
        #endif
        if case .active(let clock) = outcome { Business.install(clock) }
        precondition(!buildMarker.isEmpty)
    }
}
