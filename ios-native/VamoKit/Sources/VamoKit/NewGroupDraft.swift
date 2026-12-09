import Foundation

public struct NewGroupScope: Sendable, Equatable {
    public let userId: String?
    public let signInGeneration: Int

    public init(userId: String?, signInGeneration: Int) { self.userId = userId; self.signInGeneration = signInGeneration }

    public static func live(userId: String?, signInGeneration: Int, confirmedGeneration: Int) -> NewGroupScope {
        NewGroupScope(userId: confirmedGeneration == signInGeneration ? userId : nil, signInGeneration: signInGeneration)
    }

    public func accepts(_ current: NewGroupScope) -> Bool {
        userId != nil && userId == current.userId && signInGeneration == current.signInGeneration
    }
}

public struct NewGroupDraft: Sendable, Equatable {
    public enum Step: Sendable, Equatable { case picker, name }
    public enum Load: Sendable, Equatable { case loading, ready, unavailable, failed }
    public enum Phase: Sendable, Equatable {
        case editing
        case creating(NewGroupInput)
        case uncertain(NewGroupInput)
        case created(String)
        case cancelled
    }
    public enum Outcome: Sendable, Equatable {
        case opened(String)
        case failed(AdultGroupFailure)
        case abandoned
        case ignored
        case notSent
    }

    public let scope: NewGroupScope
    public private(set) var requestId: String
    public private(set) var fixed = false
    public private(set) var people: [AdultGroupPerson] = []
    public private(set) var load: Load = .loading
    public private(set) var selected: Set<String> = []
    public private(set) var name: String = ""
    public private(set) var step: Step = .picker
    public private(set) var phase: Phase = .editing
    public private(set) var notice: AdultGroupFailure?
    public private(set) var needsReview = false
    private var lastRefused: NewGroupInput?
    private var rotate = false

    public init(scope: NewGroupScope, requestId: String) { self.scope = scope; self.requestId = requestId }

    public init(scope: NewGroupScope, requestId: String, fixedUserIds: Set<String>) {
        self.scope = scope
        self.requestId = requestId
        self.fixed = true
        self.selected = fixedUserIds
        self.step = .name
        self.load = .ready
    }

    public var isLocked: Bool {
        switch phase {
        case .editing: false
        default: true
        }
    }

    public var isCreating: Bool {
        if case .creating = phase { return true }
        return false
    }

    public var isUncertain: Bool {
        if case .uncertain = phase { return true }
        return false
    }

    public var selectedPeople: [AdultGroupPerson] { people.filter { selected.contains($0.userId) } }
    public var selectedCount: Int { selected.count }
    public var atSelectionLimit: Bool { selected.count >= AdultGroupLimits.selectedMax }
    public var trimmedName: String { AdultGroupName.trimmed(name) }
    public var nameValid: Bool { AdultGroupName.isValid(name) }
    public var nameTooLong: Bool { AdultGroupName.tooLong(name) }
    public var isEmptyList: Bool { load == .ready && people.isEmpty }

    public func isSelected(_ userId: String) -> Bool { selected.contains(userId) }

    public func accepts(_ current: NewGroupScope) -> Bool { scope.accepts(current) }

    public mutating func peopleLoaded(_ result: Result<[AdultGroupPerson], APIError>) {
        if isLocked { return }
        switch result {
        case .success(let list):
            var seen = Set<String>()
            people = list.filter { seen.insert($0.userId).inserted }
            let kept = selected.intersection(seen)
            if kept.count != selected.count {
                selected = kept
                notice = .notFound
                step = .picker
            }
            load = .ready
            needsReview = false
        case .failure(let error):
            load = AdultGroupFailure.classify(error) == .unavailable ? .unavailable : .failed
        }
    }

    public mutating func toggle(_ userId: String) {
        guard !isLocked, step == .picker, !needsReview, load == .ready, people.contains(where: { $0.userId == userId }) else { return }
        if selected.contains(userId) {
            selected.remove(userId)
        } else if !atSelectionLimit {
            selected.insert(userId)
        } else {
            return
        }
        notice = nil
    }

    public var canContinue: Bool { !isLocked && step == .picker && !needsReview && load == .ready && selected.count >= 1 }

    public mutating func continueToName() {
        guard canContinue else { return }
        step = .name
        notice = nil
    }

    public mutating func back() {
        guard !isCreating, step == .name, !fixed else { return }
        step = .picker
    }

    public mutating func setName(_ text: String) {
        guard !isLocked else { return }
        name = text
        notice = nil
    }

    public var canCreate: Bool {
        if case .editing = phase { return step == .name && nameValid && !selected.isEmpty && (fixed || (!needsReview && load == .ready)) }
        return false
    }

    public mutating func beginCreate(newRequestId: () -> String) -> NewGroupInput? {
        guard canCreate else { return nil }
        let ids = fixed ? selected.sorted() : people.map(\.userId).filter { selected.contains($0) }
        var payload = NewGroupInput(requestId: requestId, name: trimmedName, userIds: ids)
        if let last = lastRefused, rotate || !last.sameContent(as: payload) {
            requestId = newRequestId()
            payload = NewGroupInput(requestId: requestId, name: trimmedName, userIds: ids)
        }
        lastRefused = nil
        rotate = false
        notice = nil
        phase = .creating(payload)
        return payload
    }

    public mutating func retryUncertain() -> NewGroupInput? {
        guard case .uncertain(let payload) = phase else { return nil }
        notice = nil
        phase = .creating(payload)
        return payload
    }

    public mutating func cancel() {
        if case .created = phase { return }
        phase = .cancelled
    }

    public mutating func finish(_ result: Result<NewGroupResult, APIError>, current: NewGroupScope) -> Outcome {
        guard case .creating(let payload) = phase else {
            if case .cancelled = phase { return .abandoned }
            return .ignored
        }
        guard scope.accepts(current) else { phase = .cancelled; return .abandoned }
        switch result {
        case .success(let created):
            phase = .created(created.threadId)
            notice = nil
            return .opened(created.threadId)
        case .failure(let error):
            if error.isSuperseded {
                phase = .editing
                return .notSent
            }
            let failure = AdultGroupFailure.classify(error)
            notice = failure
            switch failure {
            case .unconfirmed:
                phase = .uncertain(payload)
            case .busy:
                phase = .editing
            case .notFound:
                phase = .editing
                lastRefused = payload
                needsReview = true
                if !fixed { step = .picker }
            case .requestReused, .requestClosed:
                phase = .editing
                lastRefused = payload
                rotate = true
            default:
                phase = .editing
                lastRefused = payload
            }
            return .failed(failure)
        }
    }

    public var noticeText: String? { notice.map(AdultGroupCopy.message) }
}
