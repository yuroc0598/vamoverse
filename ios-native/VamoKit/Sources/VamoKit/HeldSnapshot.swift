import Foundation

public struct HeldSnapshot<Value: Sendable>: Sendable {
    public private(set) var scope: String?
    public private(set) var value: Value?
    private var started = 0
    private var startedFor: String?
    private var floor = 0

    public init() {}

    public init(scope: String, value: Value) {
        self.scope = scope
        self.value = value
    }

    public func visible(for current: String?) -> Value? {
        guard let current, current == scope else { return nil }
        return value
    }

    public mutating func begin(for current: String?) -> Int {
        started += 1
        startedFor = current
        if scope != current {
            scope = nil
            value = nil
        }
        return started
    }

    @discardableResult
    public mutating func finish(_ ticket: Int, with fresh: Value?, for current: String?) -> Bool {
        guard let fresh, let current, ticket == started, ticket > floor, current == startedFor else { return false }
        scope = current
        value = fresh
        return true
    }

    @discardableResult
    public mutating func writeThrough(for current: String?, _ change: (inout Value) -> Void) -> Bool {
        guard let current, current == scope, var next = value else { return false }
        change(&next)
        value = next
        floor = started
        return true
    }

    public func owns(_ ticket: Int, startedFor viewer: String?, current: String?) -> Bool {
        ticket == started && ticket > floor && viewer != nil && viewer == current && viewer == startedFor
    }

    public mutating func complete(_ ticket: Int, with fresh: Value, startedFor viewer: String?, current: String?, alive: Bool = true) -> Value? {
        if alive { finish(ticket, with: fresh, for: current) }
        guard alive, let current, current == viewer else { return nil }
        return visible(for: current)
    }

    public mutating func completeAuthoritative(_ ticket: Int, with fresh: Value, startedFor viewer: String?, current: String?, alive: Bool = true) -> Value? {
        guard alive, let current, current == viewer, finish(ticket, with: fresh, for: current) else { return nil }
        return fresh
    }
}

public enum SaveEffects {
    public static func ownsSession(startedFor viewer: String?, current: String?) -> Bool {
        viewer != nil && viewer == current
    }

    public static func maySend(startedFor viewer: String?, current: String?) -> Bool {
        ownsSession(startedFor: viewer, current: current)
    }

    public static func mayComplete(startedFor viewer: String?, current: String?) -> Bool {
        ownsSession(startedFor: viewer, current: current)
    }

    public static func mayHandle(startedFor viewer: String?, current: String?, visible: Bool) -> Bool {
        ownsSession(startedFor: viewer, current: current) && visible
    }

    public static func mayToast(startedFor viewer: String?, current: String?, visible: Bool) -> Bool {
        ownsSession(startedFor: viewer, current: current) && visible
    }
}
