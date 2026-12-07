import Foundation

public enum AdultGroupSettingsPhase: Sendable, Equatable {
    case loading
    case failed
    case admin
    case member

    public static func of(loaded: AdultGroupMembers?, failed: Bool) -> AdultGroupSettingsPhase {
        guard let loaded else { return failed ? .failed : .loading }
        return loaded.viewerIsAdmin ? .admin : .member
    }

    public var showsRow: Bool { self != .member }
}
