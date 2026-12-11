import Foundation

public struct OptimisticToggle: Sendable, Equatable {
    public var shown: Bool
    public var busy = false

    public init(shown: Bool) { self.shown = shown }

    public mutating func reseed(_ server: Bool) {
        if !busy { shown = server }
    }

    public mutating func begin(want: Bool) -> Bool {
        guard !busy else { return false }
        busy = true
        shown = want
        return true
    }

    public mutating func resolve(ok: Bool, want: Bool) {
        busy = false
        shown = ok ? want : !want
    }
}
