import Foundation

public struct TodoReadScope: Sendable, Equatable {
    public let userId: String?
    public let generation: Int

    public init(userId: String?, generation: Int) {
        self.userId = userId
        self.generation = generation
    }
}

public struct TodoReadTicket: Sendable, Equatable {
    public let scope: TodoReadScope
    let epoch: Int
}

public struct TodoReadGate<Value: Equatable & Sendable>: Sendable {
    public private(set) var value: Value?
    private var owner: TodoReadScope?
    private var epoch = 0
    private var inFlight = false
    private var queued = false

    public init() {}

    private mutating func adopt(_ scope: TodoReadScope?) {
        value = nil
        owner = scope
        epoch += 1
    }

    public func value(for current: TodoReadScope) -> Value? {
        guard current.userId != nil, owner == current else { return nil }
        return value
    }

    public mutating func scopeChanged(current: TodoReadScope) {
        guard owner != current else { return }
        adopt(nil)
    }

    public mutating func begin(current: TodoReadScope) -> TodoReadTicket? {
        if inFlight {
            queued = true
            return nil
        }
        guard current.userId != nil else {
            if owner != nil || value != nil { adopt(nil) }
            return nil
        }
        if owner != current { adopt(current) }
        inFlight = true
        queued = false
        return TodoReadTicket(scope: current, epoch: epoch)
    }

    public mutating func finish(_ ticket: TodoReadTicket, result: Value?, current: TodoReadScope) -> Bool {
        inFlight = false
        guard ticket.scope == current, ticket.epoch == epoch, current.userId != nil else {
            let reload = current.userId != nil
            queued = false
            return reload
        }
        if let result, result != value { value = result }
        let again = queued
        queued = false
        return again
    }
}
