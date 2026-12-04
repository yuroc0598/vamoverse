import Foundation

public struct ScopedRead<Value: Sendable>: Sendable {
    public private(set) var scope: String?
    public private(set) var value: Value?
    public private(set) var failure: APIError?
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
            failure = nil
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
        failure = nil
        return true
    }

    @discardableResult
    public mutating func fail(_ ticket: Int, with error: APIError, startedFor viewer: String?, current: String?) -> Bool {
        guard owns(ticket, startedFor: viewer, current: current) else { return false }
        scope = current
        failure = error
        return true
    }

    public func visibleFailure(for current: String?) -> APIError? {
        guard let current, current == scope, value == nil else { return nil }
        return failure
    }
}
