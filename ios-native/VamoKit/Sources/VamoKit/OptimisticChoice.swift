import Foundation

public struct OptimisticChoice<Value: Equatable & Sendable>: Sendable {
    public private(set) var confirmed: Value
    public private(set) var pending: Value?
    public private(set) var unconfirmed: Value?
    private var issued = 0
    private var active: Int?

    public init(confirmed: Value) { self.confirmed = confirmed }

    public var shown: Value { pending ?? unconfirmed ?? confirmed }
    public var isSaving: Bool { pending != nil }
    public var isUnconfirmed: Bool { pending == nil && unconfirmed != nil }

    public mutating func begin(_ value: Value) -> Int? {
        guard pending == nil, value != (unconfirmed ?? confirmed) else { return nil }
        pending = value
        issued += 1
        active = issued
        return issued
    }

    @discardableResult
    public mutating func finish(_ token: Int, success: Bool) -> Value? {
        guard token == active, let value = pending else { return nil }
        pending = nil
        active = nil
        guard success else { return nil }
        confirmed = value
        unconfirmed = nil
        return value
    }

    public mutating func settle(_ token: Int, with value: Value) {
        guard token == active, pending != nil else { return }
        pending = nil
        active = nil
        confirmed = value
        unconfirmed = nil
    }

    public mutating func markUnconfirmed(_ token: Int) {
        guard token == active, let value = pending else { return }
        pending = nil
        active = nil
        unconfirmed = value
    }

    public mutating func discard(_ token: Int) {
        guard token == active else { return }
        pending = nil
        active = nil
    }

    @discardableResult
    public mutating func sync(_ value: Value, allowed: Bool = true) -> SaveResolution {
        guard allowed, pending == nil else { return .none }
        let guessed = unconfirmed
        confirmed = value
        unconfirmed = nil
        guard let guessed else { return .none }
        return guessed == value ? .confirmed : .rejected
    }
}
