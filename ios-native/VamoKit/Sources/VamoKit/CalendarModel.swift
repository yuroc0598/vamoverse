import Foundation

public enum DayListReason: Sendable, Equatable {
    case notLoaded
    case availabilityFailed
    case availabilityUnknown(AvailabilityUnknownReason)
    case availabilityInvalid(AvailabilityInvalid)
    case dayMissing
    case roleMismatch
    case calendarUnavailable
    case timezoneDisagree
    case itemsNotCovered(count: Int)
    case layoutUnsupported
}

public enum ControlAvailability: Sendable, Equatable {
    case enabled
    case hidden(ControlBlock)
}

public enum ControlBlock: Sendable, Equatable {
    case capabilityClosed(blockedBy: [String])
    case noRevision
    case stale
    case dayPast
    case dayNotWritable
    case prerequisite(AvailabilityPrerequisite)
    case courtsNoneListed
    case courtsUnknown
    case blockUnconfirmed
    case outcomeUnknown
}

public enum BlockContract {
    public static let confirmed = true
}

public struct CalendarControls: Sendable, Equatable {
    public let create: ControlAvailability
    public let edit: ControlAvailability
    public let remove: ControlAvailability
    public let createNeedsCourt: Bool

    public init(create: ControlAvailability, edit: ControlAvailability, remove: ControlAvailability, createNeedsCourt: Bool = false) {
        self.create = create
        self.edit = edit
        self.remove = remove
        self.createNeedsCourt = createNeedsCourt
    }
}

public struct DayModelLayout: Sendable, Equatable {
    public let layout: DayGridLayout
    public let day: AvailabilityKnownDay
    public let controls: CalendarControls
    public let coverage: DayCoverage
    public let isStale: Bool
    public let timezone: String
    public let revision: Int64?
    public let role: AvailabilityRole?
    public let minimum: AvailabilityMinimum
    public let courts: AvailabilityCourts
    public let prerequisite: AvailabilityPrerequisite?
    public let blockControl: ControlAvailability
}

public enum DayModelRender: Sendable, Equatable {
    case layout(DayModelLayout)
    case useList(DayListReason)
}

public struct CalendarModel: Sendable, Equatable {
    public struct Ticket: Sendable, Equatable {
        public let sequence: Int
        public let scope: CalendarScope
        public let role: AvailabilityRole?
        public let dates: [String]
    }

    public private(set) var scope: CalendarScope?
    public private(set) var role: AvailabilityRole?
    public private(set) var dates: [String] = []
    public private(set) var availability: CalendarLayerState<AvailabilityRead> = .loading
    public private(set) var calendar: CalendarLayerState<CalendarDays> = .loading
    public private(set) var needsReconcile = false
    public let blockContractConfirmed: Bool
    private var counter = 0
    private var newest = 0

    public init(blockContractConfirmed: Bool = BlockContract.confirmed) { self.blockContractConfirmed = blockContractConfirmed }

    public mutating func begin(scope started: CalendarScope, role requested: AvailabilityRole?) -> Ticket? {
        guard started.userId != nil else { return nil }
        let range: [String]?
        switch started.view {
        case .day: range = CivilDate.parse(started.date) == nil ? nil : [started.date]
        case .week: range = CivilDate.week(from: started.date)
        }
        guard let range else { return nil }
        if let current = scope, current.accepts(started) == false || self.role != requested { self = CalendarModel(blockContractConfirmed: blockContractConfirmed) }
        scope = started
        role = requested
        dates = range
        counter += 1
        newest = counter
        return Ticket(sequence: newest, scope: started, role: requested, dates: range)
    }

    public func requests(for ticket: Ticket) -> (availability: AvailabilityInput, calendar: DateRangeInput) {
        let from = ticket.dates.first ?? ticket.scope.date, to = ticket.dates.last ?? ticket.scope.date
        return (AvailabilityInput(from: from, to: to, role: ticket.role), DateRangeInput(from: from, to: to))
    }

    private func live(_ ticket: Ticket, current: CalendarScope, cancelled: Bool) -> Bool {
        ticket.sequence == newest && ticket.scope == scope && ticket.scope.accepts(current) && !cancelled
    }

    @discardableResult
    public mutating func applyAvailability(_ read: AvailabilityRead, ticket: Ticket, current: CalendarScope, cancelled: Bool) -> Bool {
        guard live(ticket, current: current, cancelled: cancelled) else { return false }
        availability = .known(read)
        needsReconcile = false
        return true
    }

    @discardableResult
    public mutating func applyCalendar(_ days: CalendarDays, ticket: Ticket, current: CalendarScope, cancelled: Bool) -> Bool {
        guard live(ticket, current: current, cancelled: cancelled) else { return false }
        calendar = .known(days)
        return true
    }

    @discardableResult
    public mutating func failAvailability(_ error: APIError, ticket: Ticket, current: CalendarScope, cancelled: Bool) -> Bool {
        guard live(ticket, current: current, cancelled: cancelled) else { return false }
        availability = .failed(error, lastKnown: availability.displayValue)
        return true
    }

    @discardableResult
    public mutating func failCalendar(_ error: APIError, ticket: Ticket, current: CalendarScope, cancelled: Bool) -> Bool {
        guard live(ticket, current: current, cancelled: cancelled) else { return false }
        calendar = .failed(error, lastKnown: calendar.displayValue)
        return true
    }

    public mutating func scopeChanged(current: CalendarScope) {
        guard let started = scope, started.accepts(current) == false else { return }
        self = CalendarModel(blockContractConfirmed: blockContractConfirmed)
    }

    public var isStale: Bool { availability.isStale || calendar.isStale || needsReconcile }

    @discardableResult
    public mutating func mergeWrite(revision: Int64?, days: [AvailabilityDayState]) -> Bool {
        guard let read = availability.displayValue, let revision else { return false }
        var merged = read.days
        var replaced = 0
        for state in days {
            guard let date = state.date, let index = merged.firstIndex(where: { $0.date == date }) else { continue }
            merged[index] = state
            replaced += 1
        }
        availability = .known(AvailabilityRead(timezone: read.timezone, asOf: read.asOf, revision: revision, role: read.role, prerequisite: read.prerequisite, minimum: read.minimum, gapMinutes: read.gapMinutes,
                                               courts: read.courts, capabilities: read.capabilities, days: merged))
        needsReconcile = true
        return replaced > 0
    }

    public mutating func markUnknownOutcome() { needsReconcile = true }

    public var providerTimezone: String? { availability.displayValue?.timezone }
    public var revision: Int64? { availability.displayValue?.revision }

    public func item(id: String) -> CalendarItem? {
        calendar.displayValue?.days.lazy.flatMap(\.items).first { $0.id == id }
    }

    public func renderDay(_ date: String) -> DayModelRender {
        guard let scope, dates.contains(date) else { return .useList(.notLoaded) }
        _ = scope
        if case .loading = availability { return .useList(.notLoaded) }
        guard let read = availability.displayValue else { return .useList(.availabilityFailed) }
        if let role, read.role != role { return .useList(.roleMismatch) }
        guard let state = read.state(for: date) else { return .useList(.dayMissing) }
        let day: AvailabilityKnownDay
        switch state {
        case .known(let known): day = known
        case .unknown(_, let because): return .useList(.availabilityUnknown(because))
        case .invalid(_, let reason): return .useList(.availabilityInvalid(reason))
        }
        if case .loading = calendar { return .useList(.notLoaded) }
        guard let calendarDays = calendar.displayValue, let calendarDay = calendarDays.days.first(where: { $0.date == date }) else { return .useList(.calendarUnavailable) }
        guard calendarDays.timezone == read.timezone else { return .useList(.timezoneDisagree) }

        let uncovered = Self.uncoveredItems(calendarDay.items, occupied: day.occupied, frame: day.frame)
        guard uncovered == 0 else { return .useList(.itemsNotCovered(count: uncovered)) }
        if Self.fragmentsOverlapOtherLayers(day) { return .useList(.availabilityInvalid(.span("available overlaps busy or occupied"))) }

        let sources = Self.sources(day: day, items: calendarDay.items)
        guard let layout = DayGridLayout.build(date: date, timeZoneId: read.timezone, sources: sources, busyKnown: true, itemCount: day.occupied.count, blockCount: day.busy.count) else { return .useList(.layoutUnsupported) }
        let stale = isStale
        let coverage = DayCoverage(booked: stale ? .stale : .complete, busy: stale ? .stale : .complete)
        return .layout(DayModelLayout(layout: layout, day: day, controls: Self.controls(read: read, day: day, stale: stale), coverage: coverage, isStale: stale, timezone: read.timezone,
                                     revision: read.revision, role: read.role, minimum: read.minimum, courts: read.courts, prerequisite: read.prerequisite,
                                     blockControl: Self.blockControl(read: read, day: day, stale: stale, confirmed: blockContractConfirmed)))
    }

    static func uncoveredItems(_ items: [CalendarItem], occupied: [AvailabilityOccupied], frame: DayFrame) -> Int {
        let merged = merge(occupied.map { ($0.start, $0.end) })
        var uncovered = 0
        for item in items where !item.cancelled && item.pendingMove?.isNewTime != true {
            guard item.endsAt > item.startsAt, item.endsAt > frame.start, item.startsAt < frame.end else { uncovered += 1; continue }
            let start = max(item.startsAt, frame.start), end = min(item.endsAt, frame.end)
            if !merged.contains(where: { $0.0 <= start && end <= $0.1 }) { uncovered += 1 }
        }
        return uncovered
    }

    static func merge(_ spans: [(Date, Date)]) -> [(Date, Date)] {
        var out: [(Date, Date)] = []
        for span in spans.sorted(by: { $0.0 < $1.0 }) {
            if let last = out.last, span.0 <= last.1 { out[out.count - 1] = (last.0, max(last.1, span.1)) } else { out.append(span) }
        }
        return out
    }

    static func fragmentsOverlapOtherLayers(_ day: AvailabilityKnownDay) -> Bool {
        let blocked = day.occupied.map { ($0.start, $0.end) } + day.busy.map { ($0.start, $0.end) }
        for fragment in day.occurrences.flatMap(\.fragments) {
            if blocked.contains(where: { $0.0 < fragment.end && fragment.start < $0.1 }) { return true }
        }
        return false
    }

    static func sources(day: AvailabilityKnownDay, items: [CalendarItem]) -> [GridSource] {
        var sources: [GridSource] = []
        let live = items.filter { !$0.cancelled && $0.pendingMove?.isNewTime != true }
        for (index, span) in day.occupied.enumerated() {
            let exact = live.filter { $0.startsAt == span.start && $0.endsAt == span.end }
            let matches = exact.count == 1 ? exact : live.filter { $0.startsAt >= span.start && $0.endsAt <= span.end }
            if matches.count == 1, let item = matches.first {
                sources.append(GridSource(id: "occupied:\(index):\(item.id)", kind: .occupied, sourceId: item.id, start: span.start, end: span.end, cancelled: false, timeText: item.timeText,
                                          visible: item.title, accessible: "\(item.title), \(item.timeText)", startOffset: span.startOffset, endOffset: span.endOffset, pendingMove: item.pendingMove))
            } else {
                sources.append(GridSource(id: "occupied:\(index)", kind: .occupied, sourceId: "", start: span.start, end: span.end, cancelled: false, timeText: "",
                                          visible: GridCopy.busy, accessible: GridCopy.busy, startOffset: span.startOffset, endOffset: span.endOffset))
            }
        }
        for busy in day.busy {
            sources.append(GridSource(id: "busy:\(busy.id):\(SafeMinutes.stableSeconds(busy.start.timeIntervalSince1970))", kind: .busy, sourceId: busy.id, start: busy.start, end: busy.end, cancelled: false,
                                      timeText: "", visible: GridCopy.busy, accessible: GridCopy.busy, startOffset: busy.startOffset, endOffset: busy.endOffset))
        }
        for item in items where item.pendingMove?.isNewTime == true {
            sources.append(GridSource(id: "proposal:\(item.id)", kind: .occupied, sourceId: item.id, start: item.startsAt, end: item.endsAt, cancelled: false, timeText: item.timeText,
                                      visible: item.title, accessible: "\(item.title), \(item.timeText)", pendingMove: item.pendingMove))
        }
        for occurrence in day.occurrences {
            for fragment in occurrence.fragments {
                let info = GridFragmentInfo(fragmentId: fragment.fragmentId, occurrenceKey: occurrence.key, recurrence: occurrence.recurrence, bookable: fragment.bookable, clipped: fragment.clipped,
                                            courtIntent: occurrence.court.intent, courtState: occurrence.court.state, courtId: occurrence.court.id, courtName: occurrence.court.name)
                sources.append(GridSource(id: "available:\(fragment.fragmentId)", kind: .available, sourceId: fragment.fragmentId, start: fragment.start, end: fragment.end, cancelled: false, timeText: "",
                                          visible: GridCopy.available, accessible: GridCopy.available, startOffset: fragment.startOffset, endOffset: fragment.endOffset, fragment: info))
            }
        }
        return sources
    }

    static func blockControl(read: AvailabilityRead, day: AvailabilityKnownDay, stale: Bool, confirmed: Bool) -> ControlAvailability {
        if !confirmed { return .hidden(.blockUnconfirmed) }
        if !read.capabilities.block.allowed { return .hidden(.capabilityClosed(blockedBy: read.capabilities.block.blockedBy)) }
        if read.revision == nil { return .hidden(.noRevision) }
        if stale { return .hidden(.stale) }
        if day.past { return .hidden(.dayPast) }
        if day.blockable != true { return .hidden(.dayNotWritable) }
        return .enabled
    }

    static let courtsNoneListedReason = "courts_none_listed"

    static func controls(read: AvailabilityRead, day: AvailabilityKnownDay, stale: Bool) -> CalendarControls {
        func shared(_ capability: AvailabilityCapability, courtless: Bool = false) -> ControlBlock? {
            if !capability.allowed { return .capabilityClosed(blockedBy: capability.blockedBy) }
            if read.revision == nil { return .noRevision }
            if stale { return .stale }
            if day.past { return .dayPast }
            if courtless ? day.writable == nil : day.writable != true { return .dayNotWritable }
            if let prerequisite = read.prerequisite { return .prerequisite(prerequisite) }
            return nil
        }
        func availability(_ capability: AvailabilityCapability, needsCourts: Bool) -> ControlAvailability {
            if let block = shared(capability) { return .hidden(block) }
            if needsCourts {
                if read.courts.state == .confirmedEmpty || read.courts.list.isEmpty { return .hidden(.courtsNoneListed) }
            }
            return .enabled
        }
        let createCapability = read.capabilities.create
        let courtless = read.courts.state == .confirmedEmpty && read.courts.list.isEmpty
        if courtless, createCapability.allowed || createCapability.blockedBy == [courtsNoneListedReason] {
            let create: ControlAvailability = shared(AvailabilityCapability(allowed: true, blockedBy: []), courtless: true).map(ControlAvailability.hidden) ?? .enabled
            return CalendarControls(create: create, edit: availability(read.capabilities.edit, needsCourts: false), remove: availability(read.capabilities.remove, needsCourts: false),
                                    createNeedsCourt: create == .enabled)
        }
        return CalendarControls(create: availability(createCapability, needsCourts: true), edit: availability(read.capabilities.edit, needsCourts: false), remove: availability(read.capabilities.remove, needsCourts: false))
    }
}
