import Foundation
import Observation
import VamoKit

@MainActor @Observable
final class CapabilitiesStore {
    private(set) var current = AppCapabilities.off
    private let cacheKey = "VamoCapabilitiesCache"

    static var devEventDetailsOverride: Bool {
#if VAMO_FIXTURE_CLOCK
#if VAMO_EVENT_DETAILS
        true
#else
        false
#endif
#else
        false
#endif
    }

    var eventDetails: Bool { current.eventDetails }

    func enabled(_ feature: AppFeature) -> Bool {
        switch feature {
        case .connector: return current.connector
        case .eventDetails: return eventDetails
        case .reportV3: return current.reportV3
        }
    }

    static func forcedValue(arguments: [String] = ProcessInfo.processInfo.arguments) -> AppCapabilities? {
#if VAMO_FIXTURE_CLOCK
        guard let i = arguments.firstIndex(of: "-VamoCapabilitiesForce"), i + 1 < arguments.count else { return nil }
        switch arguments[i + 1] {
        case "on": return AppCapabilities(connector: true, eventDetails: true, privacy: true, reportV3: true)
        case "off", "fail": return AppCapabilities.off
        default: return nil
        }
#else
        return nil
#endif
    }

    func refresh(api: APIClient) async {
        if let forced = Self.forcedValue() {
            current = forced
            return
        }
        do {
            let fetched = try await api.run(.getCapabilities, NoInput())
            current = fetched
            if let data = try? JSONEncoder().encode(fetched) {
                UserDefaults.standard.set(data, forKey: cacheKey)
            }
        } catch {
            current = AppCapabilities.off
        }
    }
}
