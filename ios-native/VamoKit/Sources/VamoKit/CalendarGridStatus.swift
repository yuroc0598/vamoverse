import Foundation

public enum CalendarGridCopy {
    public static let loading = "Loading calendar…"
    public static let couldntLoad = "Couldn’t load the calendar."
    public static let couldntRefresh = "Couldn’t refresh the calendar. Showing the last loaded schedule."
    public static let couldntLoadAvailability = "Couldn’t load availability."
    public static let retry = "Retry"
}

extension CalendarLayerState {
    public var isLoading: Bool {
        if case .loading = self { return true }
        return false
    }
}

public enum CalendarGridStatus: Sendable, Equatable {
    case fresh
    case loading
    case failed
    case availabilityFailed
    case stale

    public static func of<A: Sendable & Equatable, C: Sendable & Equatable>(availability: CalendarLayerState<A>, calendar: CalendarLayerState<C>) -> CalendarGridStatus {
        let calendarMissing = calendar.displayValue == nil && !calendar.isLoading
        let availabilityMissing = availability.displayValue == nil && !availability.isLoading
        if calendarMissing { return .failed }
        if availabilityMissing {
            if case .known = calendar { return .availabilityFailed }
            return calendar.isLoading ? .loading : .failed
        }
        if availability.isLoading || calendar.isLoading { return .loading }
        if availability.isStale || calendar.isStale { return .stale }
        return .fresh
    }

    public var line: String? {
        switch self {
        case .fresh: nil
        case .loading: CalendarGridCopy.loading
        case .failed: CalendarGridCopy.couldntLoad
        case .availabilityFailed: CalendarGridCopy.couldntLoadAvailability
        case .stale: CalendarGridCopy.couldntRefresh
        }
    }

    public var showsRetry: Bool { self != .fresh && self != .loading }

    public var showsContent: Bool { self == .fresh || self == .stale || self == .availabilityFailed }
}

extension CoachScopeBuilder {
    public static func resetsChoice(from old: CoachSidesRead, to new: CoachSidesRead) -> Bool {
        old != .loading && new != .loading && old != new
    }
}
