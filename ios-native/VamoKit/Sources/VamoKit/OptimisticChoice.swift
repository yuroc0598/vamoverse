import Foundation

public struct OptimisticChoice<Value: Equatable & Sendable>: Sendable {
    public private(set) var confirmed: Value
    public private(set) var pending: Value?

    public init(confirmed: Value) { self.confirmed = confirmed }

    public var shown: Value { pending ?? confirmed }
    public var isSaving: Bool { pending != nil }

    public mutating func begin(_ value: Value) -> Bool {
        guard pending == nil, value != confirmed else { return false }
        pending = value
        return true
    }

    @discardableResult
    public mutating func finish(success: Bool) -> Value? {
        guard let value = pending else { return nil }
        pending = nil
        guard success else { return nil }
        confirmed = value
        return value
    }

    public mutating func sync(_ value: Value) {
        guard pending == nil else { return }
        confirmed = value
    }
}
