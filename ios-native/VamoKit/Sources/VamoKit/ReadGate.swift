import Foundation

/// Orders authoritative account reads by when they were ISSUED (not when they finished) and keeps a per-field write boundary, so a read that started
/// before a write settled can never adopt or resolve that write, and an older read finishing late can never overwrite a newer one.
public struct ReadGate<Key: Hashable & Sendable>: Sendable {
    public private(set) var applied: Int
    private var boundary: [Key: Int] = [:]

    public init(applied: Int = 0) { self.applied = applied }

    /// Whether a finished read is newer than every read already applied. Call once per finished read, then `mayApply` per field.
    @discardableResult
    public mutating func admit(_ serial: Int) -> Bool {
        guard serial > applied else { return false }
        applied = serial
        return true
    }

    /// Marks a write (or an unresolved attempt) as settled after `issued` reads had been issued; only a read issued later may touch the key.
    public mutating func settle(_ key: Key, issued: Int) {
        boundary[key] = max(boundary[key] ?? 0, issued)
    }

    public func mayApply(_ serial: Int, to key: Key) -> Bool {
        serial > (boundary[key] ?? 0)
    }
}
