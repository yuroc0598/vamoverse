import Foundation

public struct ScopedRead<Value: Sendable>: Sendable {
    public private(set) var scope: String?
    public private(set) var value: Value?
    private var started = 0
    private var startedFor: String?

    public init() {}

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

    public func owns(_ ticket: Int, startedFor viewer: String?, current: String?) -> Bool {
        ticket == started && viewer != nil && viewer == current && viewer == startedFor
    }

    @discardableResult
    public mutating func finish(_ ticket: Int, with fresh: Value, startedFor viewer: String?, current: String?) -> Bool {
        guard owns(ticket, startedFor: viewer, current: current) else { return false }
        scope = current
        value = fresh
        return true
    }
}
