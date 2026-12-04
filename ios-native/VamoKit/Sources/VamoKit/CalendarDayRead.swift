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

public struct DayBounds: Sendable, Equatable {
    public let start: Date
    public let end: Date

    public init(start: Date, end: Date) {
        self.start = start
        self.end = end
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

public enum DayGridRender: Sendable, Equatable {
    public enum Reason: Sendable, Equatable {
        case notLoaded
        case unknown
        case unreadable
        case boundsNotAdvertised
        case boundsMismatch(advertised: DayBounds, computed: DayBounds)
        case unsupportedFrame(minutes: Int)
        case layerFit(booked: LayerFit.Status, busy: LayerFit.Status)
    }

    case layout(DayGridLayout, coverage: DayCoverage)
    case useList(Reason)
}

public struct CalendarDaySession: Sendable, Equatable {
    public struct Ticket: Sendable, Equatable {
        public let sequence: Int
        public let scope: CalendarScope
    }

    public enum Load: Sendable, Equatable {
        case notLoaded
        case loading
        case ready
        case failed(APIError)
    }

    public private(set) var scope: CalendarScope?
    public private(set) var load: Load = .notLoaded
    public private(set) var timeZoneId: String?
    public private(set) var items: CalendarLayerState<[CalendarItem]> = .loading
    public private(set) var busy: CalendarLayerState<[GridBusyBlock]> = .loading
    private var counter = 0
    private var newest = 0

    public init() {}

    public mutating func begin(scope started: CalendarScope) -> Ticket? {
        guard started.userId != nil else { return nil }
        if let current = scope, current.accepts(started) == false { self = CalendarDaySession() }
        scope = started
        counter += 1
        newest = counter
        if load == .notLoaded { load = .loading }
        return Ticket(sequence: newest, scope: started)
    }

    private func live(_ ticket: Ticket, current: CalendarScope, cancelled: Bool) -> Bool {
        ticket.sequence == newest && ticket.scope == scope && ticket.scope.accepts(current) && !cancelled
    }

    @discardableResult
    public mutating func apply(_ days: CalendarDays, ticket: Ticket, current: CalendarScope, cancelled: Bool) -> Bool {
        guard live(ticket, current: current, cancelled: cancelled) else { return false }
        timeZoneId = days.timezone
        if let day = days.days.first(where: { $0.date == ticket.scope.date }) {
            items = .known(day.items)
            busy = day.blocks.map { .known($0.map { GridBusyBlock($0) }) } ?? .unknown
        } else {
            items = .unknown
            busy = .unknown
        }
        load = .ready
        return true
    }

    @discardableResult
    public mutating func fail(_ error: APIError, ticket: Ticket, current: CalendarScope, cancelled: Bool) -> Bool {
        guard live(ticket, current: current, cancelled: cancelled) else { return false }
        items = .failed(error, lastKnown: items.displayValue)
        busy = .failed(error, lastKnown: busy.displayValue)
        load = .failed(error)
        return true
    }

    public mutating func scopeChanged(current: CalendarScope) {
        guard let started = scope, started.accepts(current) == false else { return }
        self = CalendarDaySession()
    }

    public var isStale: Bool { items.isStale || busy.isStale }

    public var coverage: DayCoverage { DayCoverage(booked: Coverage(items), busy: Coverage(busy)) }

    public func render(advertised: DayBounds?) -> DayGridRender {
        guard let scope else { return .useList(.notLoaded) }
        if case .loading = items { return .useList(.notLoaded) }
        guard let timeZoneId, let shown = items.displayValue else { return .useList(.unknown) }
        guard let frame = DayFrame.make(date: scope.date, timeZoneId: timeZoneId) else { return .useList(.unreadable) }
        guard frame.isSupported else { return .useList(.unsupportedFrame(minutes: frame.lengthMinutes)) }
        guard let layout = DayGridLayout.make(date: scope.date, timeZoneId: timeZoneId, items: shown, blocks: busy.displayValue) else { return .useList(.unreadable) }
        guard let advertised else { return .useList(.boundsNotAdvertised) }
        let computed = DayBounds(start: layout.dayStart, end: layout.dayEnd)
        guard computed == advertised else { return .useList(.boundsMismatch(advertised: advertised, computed: computed)) }
        guard layout.booked.status == .ok, layout.busy.status == .ok else { return .useList(.layerFit(booked: layout.booked.status, busy: layout.busy.status)) }
        return .layout(layout, coverage: coverage)
    }

    public func mayShowAvailable(advertised: DayBounds?) -> Bool {
        guard case .layout(let layout, let coverage) = render(advertised: advertised) else { return false }
        return coverage.isComplete && layout.busyKnown
    }

    public func layout() -> DayGridLayout? {
        guard let scope, let timeZoneId, let shown = items.displayValue else { return nil }
        return DayGridLayout.make(date: scope.date, timeZoneId: timeZoneId, items: shown, blocks: busy.displayValue)
    }
}
