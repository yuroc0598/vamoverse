import Foundation

public enum CalendarFormCopy {
    public static let selectAgain = "Your calendar changed. Select the available time again."
}

public enum CalendarWriteRequest: Sendable, Equatable {
    case add(AvailabilityAddInput)
    case edit(AvailabilityEditInput)
    case remove(AvailabilityRemoveInput)
}

public struct CalendarForm: Sendable, Equatable {
    public enum Kind: Sendable, Equatable { case make, edit, remove }
    public enum RepeatChoice: Sendable, Equatable { case once, everyWeek }
    public enum CourtDraft: Sendable, Equatable {
        case defaultCourt
        case explicit(String)
        case needsChoice
    }
    public enum Phase: Sendable, Equatable { case editing, submitting, staleNeedsReselect, done }
    public enum SaveBlock: Sendable, Equatable {
        case controlHidden(ControlBlock)
        case startMissing
        case endMissing
        case courtNeedsChoice
        case repeatNotAvailable
        case refreshPending
        case draftNoLongerFits
        case submitting
        case needsReselect
        case done
    }

    public enum RefreshOutcome: Sendable, Equatable { case notStale, adopted, waiting, draftNoLongerFits }

    public struct ReselectionChoice: Sendable, Equatable, Identifiable {
        public let entry: GridEntry
        public let target: Target
        public var id: String { target.fragmentId }
    }

    public enum Reselection: Sendable, Equatable {
        case notNeeded
        case waiting
        case noEligibleTarget
        case choices([ReselectionChoice])
    }

    public struct Target: Sendable, Equatable {
        public let occurrenceKey: String
        public let recurrence: AvailabilityRecurrence
        public let fragmentId: String
        public let visible: UTCSpan

        public init(occurrenceKey: String, recurrence: AvailabilityRecurrence, fragmentId: String, visible: UTCSpan) {
            self.occurrenceKey = occurrenceKey; self.recurrence = recurrence; self.fragmentId = fragmentId; self.visible = visible
        }
    }

    public struct Targeting: Sendable, Equatable {
        public let revision: Int64
        public let role: AvailabilityRole?
        public let scope: CalendarScope

        public init(revision: Int64, role: AvailabilityRole?, scope: CalendarScope) { self.revision = revision; self.role = role; self.scope = scope }
    }

    public struct FieldError: Sendable, Equatable {
        public let reason: CalendarRefusal.Reason
        public let message: String
    }

    public let kind: Kind
    public let date: String
    public private(set) var target: Target?
    public private(set) var targeting: Targeting
    public private(set) var start: Date?
    public private(set) var end: Date?
    public private(set) var court: CourtDraft
    public private(set) var repeatChoice: RepeatChoice
    public private(set) var errors: [CalendarRefusal.Field: FieldError] = [:]
    public private(set) var formError: String?
    public private(set) var routeToOffer = false
    public private(set) var revisionStale = false
    public private(set) var draftFits = true
    public private(set) var phase: Phase = .editing

    private init(kind: Kind, date: String, target: Target?, targeting: Targeting, start: Date?, end: Date?, court: CourtDraft, repeatChoice: RepeatChoice) {
        self.kind = kind; self.date = date; self.target = target; self.targeting = targeting; self.start = start; self.end = end; self.court = court; self.repeatChoice = repeatChoice
    }

    public static func make(date: String, start: Date?, end: Date?, targeting: Targeting) -> CalendarForm {
        CalendarForm(kind: .make, date: date, target: nil, targeting: targeting, start: start, end: end, court: .defaultCourt, repeatChoice: .once)
    }

    public static func edit(date: String, entry: GridEntry, targeting: Targeting) -> CalendarForm? {
        guard let target = target(of: entry) else { return nil }
        return CalendarForm(kind: .edit, date: date, target: target, targeting: targeting, start: entry.start, end: entry.end, court: courtDraft(entry.fragment), repeatChoice: target.recurrence == .weekly ? .everyWeek : .once)
    }

    public static func remove(date: String, entry: GridEntry, targeting: Targeting) -> CalendarForm? {
        guard let target = target(of: entry) else { return nil }
        return CalendarForm(kind: .remove, date: date, target: target, targeting: targeting, start: entry.start, end: entry.end, court: courtDraft(entry.fragment), repeatChoice: target.recurrence == .weekly ? .everyWeek : .once)
    }

    public static func target(of entry: GridEntry) -> Target? {
        guard entry.kind == .available, let fragment = entry.fragment else { return nil }
        return Target(occurrenceKey: fragment.occurrenceKey, recurrence: fragment.recurrence, fragmentId: fragment.fragmentId, visible: UTCSpan(startsAt: entry.start, endsAt: entry.end))
    }

    private static func courtDraft(_ fragment: GridFragmentInfo?) -> CourtDraft {
        guard let fragment else { return .defaultCourt }
        switch (fragment.courtIntent, fragment.courtState, fragment.courtId) {
        case (.explicit, .resolved, let id?): return .explicit(id)
        case (.explicit, _, _): return .needsChoice
        default: return .defaultCourt
        }
    }

    public var repeatChoices: [RepeatChoice] {
        switch kind {
        case .make: [.once, .everyWeek]
        case .edit, .remove: target?.recurrence == .weekly ? [.once, .everyWeek] : [.once]
        }
    }

    public mutating func setStart(_ value: Date?) { start = value; errors[.start] = nil }
    public mutating func setEnd(_ value: Date?) { end = value; errors[.end] = nil }
    public mutating func setCourt(_ value: CourtDraft) { court = value; errors[.court] = nil }

    @discardableResult
    public mutating func setRepeat(_ value: RepeatChoice) -> Bool {
        guard repeatChoices.contains(value) else { return false }
        repeatChoice = value
        errors[.recurrence] = nil
        return true
    }

    public func saveBlock(controls: CalendarControls) -> SaveBlock? {
        switch phase {
        case .done: return .done
        case .submitting: return .submitting
        case .staleNeedsReselect: return .needsReselect
        case .editing: break
        }
        if revisionStale { return draftFits ? .refreshPending : .draftNoLongerFits }
        let control: ControlAvailability = switch kind { case .make: controls.create; case .edit: controls.edit; case .remove: controls.remove }
        if case .hidden(let block) = control { return .controlHidden(block) }
        if kind != .remove {
            if start == nil { return .startMissing }
            if end == nil { return .endMissing }
            if court == .needsChoice { return .courtNeedsChoice }
        }
        if !repeatChoices.contains(repeatChoice) { return .repeatNotAvailable }
        return nil
    }

    private func request() -> CalendarWriteRequest? {
        let choice: AvailabilityCourtChoice
        switch court {
        case .defaultCourt: choice = .defaultCourt
        case .explicit(let id): choice = .explicit(id)
        case .needsChoice: choice = .defaultCourt
        }
        let scope: AvailabilityWriteScope = repeatChoice == .everyWeek ? .everyWeek : .once
        switch kind {
        case .make:
            guard let start, let end else { return nil }
            return .add(AvailabilityAddInput(date: date, startsAt: start, endsAt: end, recurrence: repeatChoice == .everyWeek ? .weekly : .once, court: choice, revision: targeting.revision, role: targeting.role))
        case .edit:
            guard let start, let end, let target else { return nil }
            return .edit(AvailabilityEditInput(occurrenceRef: target.occurrenceKey, scope: scope, visible: target.visible, next: UTCSpan(startsAt: start, endsAt: end), court: choice, revision: targeting.revision, role: targeting.role))
        case .remove:
            guard let target else { return nil }
            return .remove(AvailabilityRemoveInput(occurrenceRef: target.occurrenceKey, scope: scope, visible: target.visible, revision: targeting.revision, role: targeting.role))
        }
    }

    public mutating func beginSubmit(controls: CalendarControls) -> CalendarWriteRequest? {
        guard saveBlock(controls: controls) == nil, let built = request() else { return nil }
        phase = .submitting
        errors = [:]
        formError = nil
        routeToOffer = false
        return built
    }

    public mutating func apply(refusal: CalendarRefusal) {
        errors = [:]
        formError = nil
        routeToOffer = false
        switch refusal.disposition {
        case .inline(let field):
            errors[field] = FieldError(reason: refusal.reason, message: refusal.message)
            phase = .editing
        case .formLevel:
            formError = refusal.message
            phase = .editing
        case .staleNeedsReselect:
            switch (kind, refusal.reason) {
            case (.edit, .staleRevision), (.edit, .staleFragment), (.remove, .staleRevision), (.remove, .staleFragment):
                formError = CalendarFormCopy.selectAgain
                phase = .staleNeedsReselect
            case (.make, _):
                formError = refusal.message
                revisionStale = true
                draftFits = true
                phase = .editing
            default:
                formError = refusal.message
                phase = .staleNeedsReselect
            }
        case .setupPrerequisite:
            formError = refusal.message
            routeToOffer = true
            phase = .editing
        }
    }

    public mutating func applyFailure(_ error: APIError) {
        errors = [:]
        routeToOffer = false
        formError = error.message
        phase = .editing
    }

    public mutating func succeeded() { phase = .done }

    @discardableResult
    public mutating func refresh(layout: DayModelLayout?, scope: CalendarScope) -> RefreshOutcome {
        guard kind == .make, revisionStale, phase == .editing else { return .notStale }
        guard let layout, !layout.isStale, let revision = layout.revision, layout.role == targeting.role, layout.day.date == date,
              targeting.scope.accepts(scope), scope.accepts(targeting.scope) else { return .waiting }
        guard let start, let end, start < end, start >= layout.day.frame.start, end <= layout.day.frame.end,
              !layout.layout.entries.contains(where: { $0.start < end && start < $0.end }) else {
            draftFits = false
            return .draftNoLongerFits
        }
        targeting = Targeting(revision: revision, role: targeting.role, scope: targeting.scope)
        revisionStale = false
        draftFits = true
        return .adopted
    }

    public func reselection(layout: DayModelLayout?, scope: CalendarScope) -> Reselection {
        guard kind != .make, phase == .staleNeedsReselect else { return .notNeeded }
        guard let layout, !layout.isStale, layout.revision != nil, layout.role == targeting.role, layout.day.date == date,
              targeting.scope.accepts(scope), scope.accepts(targeting.scope) else { return .waiting }
        let choices = layout.layout.entries.filter { $0.kind == .available }.sorted { ($0.start, $0.end, $0.id) < ($1.start, $1.end, $1.id) }.compactMap { entry -> ReselectionChoice? in
            guard let target = Self.target(of: entry) else { return nil }
            return ReselectionChoice(entry: entry, target: target)
        }
        return choices.isEmpty ? .noEligibleTarget : .choices(choices)
    }

    @discardableResult
    public mutating func reselect(_ choice: ReselectionChoice, layout: DayModelLayout?, scope: CalendarScope) -> Bool {
        guard case .choices(let offered) = reselection(layout: layout, scope: scope), offered.contains(choice), let layout, let revision = layout.revision else { return false }
        return reselect(targeting: Targeting(revision: revision, role: targeting.role, scope: targeting.scope), target: choice.target)
    }

    public static func make(date: String, startingAt start: Date, layout: DayModelLayout, targeting: Targeting) -> CalendarForm {
        let minutes = layout.minimum.minutes ?? 0
        let end: Date? = minutes > 0 ? min(start.addingTimeInterval(TimeInterval(minutes * 60)), layout.day.frame.end) : nil
        return make(date: date, start: start, end: end, targeting: targeting)
    }

    public mutating func abandonSubmit() { if phase == .submitting { phase = .editing } }

    @discardableResult
    public mutating func reselect(targeting refreshed: Targeting, target refreshedTarget: Target?) -> Bool {
        guard phase == .staleNeedsReselect else { return false }
        if kind != .make, refreshedTarget == nil { return false }
        targeting = refreshed
        if kind != .make { target = refreshedTarget }
        errors = [:]
        formError = nil
        phase = .editing
        return true
    }
}
