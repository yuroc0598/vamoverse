import Foundation

public enum CalendarLayerState<Value: Sendable & Equatable>: Sendable, Equatable {
    case loading
    case known(Value)
    case unknown
    case failed(APIError, lastKnown: Value?)

    public var knownValue: Value? {
        if case .known(let value) = self { return value }
        return nil
    }

    public var displayValue: Value? {
        switch self {
        case .known(let value): value
        case .failed(_, let last): last
        case .loading, .unknown: nil
        }
    }

    public var isStale: Bool {
        if case .failed(_, let last) = self { return last != nil }
        return false
    }
}

extension CalendarLayerState where Value: Collection {
    public var isKnownEmpty: Bool {
        if case .known(let value) = self { return value.isEmpty }
        return false
    }
}

public enum Coverage: Sendable, Equatable {
    case loading, complete, stale, unknown

    public init<Value: Sendable & Equatable>(_ layer: CalendarLayerState<Value>) {
        switch layer {
        case .loading: self = .loading
        case .known: self = .complete
        case .unknown: self = .unknown
        case .failed(_, let last): self = last == nil ? .unknown : .stale
        }
    }
}

public struct DayCoverage: Sendable, Equatable {
    public let booked: Coverage
    public let busy: Coverage

    public var isComplete: Bool { booked == .complete && busy == .complete }
}
