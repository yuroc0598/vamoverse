import Foundation

public struct AvailabilitySetGapInput: Encodable, Sendable, Equatable {
    public let gapMinutes: Int
    public let revision: Int64
    public let range: AvailabilityRange?

    public init(gapMinutes: Int, revision: Int64, range: AvailabilityRange? = nil) {
        self.gapMinutes = gapMinutes
        self.revision = revision
        self.range = range
    }
}

public struct AvailabilityGapResult: Decodable, Sendable, Equatable {
    public let unchanged: Bool
    public let read: AvailabilityRead

    private enum Keys: String, CodingKey { case unchanged }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        unchanged = try c.decode(Bool.self, forKey: .unchanged)
        read = try AvailabilityRead(from: decoder)
    }
}

extension Command where Input == AvailabilitySetGapInput, Output == AvailabilityGapResult { public static var availabilitySetGap: Self { .init("availability.setGap") } }

public struct GapSnapshot: Sendable, Equatable {
    public static let choices = [0, 15, 30]

    public let gapMinutes: Int
    public let revision: Int64

    public init?(gapMinutes: Int, revision: Int64?) {
        guard let revision, revision >= 0, Self.choices.contains(gapMinutes) else { return nil }
        self.gapMinutes = gapMinutes
        self.revision = revision
    }

    public init?(_ read: AvailabilityRead) {
        self.init(gapMinutes: read.gapMinutes, revision: read.revision)
    }
}

public enum AvailabilityGapStale {
    public static func parse(_ error: APIError) -> (snapshot: GapSnapshot, message: String?)? {
        guard error.status == 409, case .object(let details)? = error.details, case .string(let reason)? = details["reason"], reason == "stale_revision",
              case .number(let revision)? = details["revision"], case .number(let gap)? = details["gapMinutes"],
              revision == revision.rounded(), revision >= 0, revision < 9_000_000_000_000_000, gap == gap.rounded(), gap >= 0, gap <= 60,
              case .string(let asOf)? = details["asOf"], StrictInstant.parse(asOf) != nil,
              let snapshot = GapSnapshot(gapMinutes: Int(gap), revision: Int64(revision)) else { return nil }
        let text = error.message.trimmingCharacters(in: .whitespacesAndNewlines)
        return (snapshot, text.isEmpty ? nil : text)
    }
}

public struct AvailabilityGapMachine: Sendable, Equatable {
    public enum Phase: Sendable, Equatable {
        case loading
        case ready
        case writing(id: Int, wanted: Int, revision: Int64)
        case needsReread
        case closed
    }

    public struct Dispatch: Sendable, Equatable {
        public let id: Int
        public let gapMinutes: Int
        public let revision: Int64
        public let scope: String
    }

    public enum Outcome: Sendable, Equatable {
        case success(AvailabilityGapResult)
        case stale(GapSnapshot, String?)
        case failed
    }

    public enum Effect: Sendable, Equatable {
        case saved
        case applied
        case appliedStale
        case needsReread
        case dropped
        case ignored
    }

    public private(set) var phase: Phase = .loading
    public private(set) var confirmed: GapSnapshot?
    public private(set) var message: String?
    public private(set) var scope: String?
    public private(set) var rereadToken = 0
    private var counter = 0
    private var reads = LatestReadGate()

    public init() {}

    public static func classify(_ result: Result<AvailabilityGapResult, APIError>) -> Outcome {
        switch result {
        case .success(let value): return .success(value)
        case .failure(let error):
            guard let stale = AvailabilityGapStale.parse(error) else { return .failed }
            return .stale(stale.snapshot, stale.message)
        }
    }

    private func accepts(_ current: String?) -> Bool { scope != nil && scope == current }

    public var selection: Int? { confirmed?.gapMinutes }

    public var busy: Bool {
        if case .writing = phase { return true }
        return false
    }

    public mutating func open(scope: String?) {
        self.scope = scope
        confirmed = nil
        message = nil
        reads = LatestReadGate()
        phase = scope == nil ? .closed : .loading
    }

    public mutating func beginRead(current: String?) -> Int? {
        guard accepts(current) else { return nil }
        switch phase {
        case .loading, .needsReread, .ready: return reads.begin()
        case .writing, .closed: return nil
        }
    }

    public mutating func requestReread(current: String?) -> Bool {
        guard accepts(current) else { return false }
        switch phase {
        case .needsReread, .ready: return true
        case .loading, .writing, .closed: return false
        }
    }

    @discardableResult
    public mutating func applyRead(_ read: AvailabilityRead, token: Int, current: String?) -> Effect {
        guard accepts(current) else { return .dropped }
        guard reads.isNewest(token) else { return .ignored }
        switch phase {
        case .loading, .needsReread, .ready: break
        case .writing, .closed: return .ignored
        }
        message = nil
        if let snapshot = GapSnapshot(read) {
            confirmed = snapshot
            phase = .ready
            return .applied
        }
        confirmed = nil
        phase = .needsReread
        return .needsReread
    }

    @discardableResult
    public mutating func readFailed(token: Int, current: String?) -> Effect {
        guard accepts(current) else { return .dropped }
        guard reads.isNewest(token) else { return .ignored }
        switch phase {
        case .loading, .needsReread, .ready:
            if case .ready = phase { return .ignored }
            confirmed = nil
            phase = .needsReread
            return .needsReread
        case .writing, .closed: return .ignored
        }
    }

    public func canChoose(_ choice: Int, current: String?) -> Bool {
        guard case .ready = phase, accepts(current), let confirmed, GapSnapshot.choices.contains(choice) else { return false }
        return choice != confirmed.gapMinutes
    }

    public mutating func begin(_ choice: Int, current: String?) -> Dispatch? {
        guard canChoose(choice, current: current), let confirmed, let scope else { return nil }
        counter += 1
        phase = .writing(id: counter, wanted: choice, revision: confirmed.revision)
        message = nil
        return Dispatch(id: counter, gapMinutes: choice, revision: confirmed.revision, scope: scope)
    }

    @discardableResult
    public mutating func finish(id: Int, outcome: Outcome, current: String?) -> Effect {
        guard case .writing(let running, let wanted, _) = phase, running == id else { return .ignored }
        guard accepts(current) else {
            confirmed = nil
            message = nil
            phase = .closed
            return .dropped
        }
        switch outcome {
        case .success(let result):
            if let snapshot = GapSnapshot(result.read) {
                confirmed = snapshot
                message = nil
                phase = .ready
                return !result.unchanged && snapshot.gapMinutes == wanted ? .saved : .applied
            }
            return ambiguous()
        case .stale(let snapshot, let text):
            confirmed = snapshot
            message = text
            phase = .ready
            return .appliedStale
        case .failed:
            return ambiguous()
        }
    }

    private mutating func ambiguous() -> Effect {
        confirmed = nil
        message = nil
        phase = .needsReread
        rereadToken += 1
        return .needsReread
    }
}
