import Foundation

/// What a later authoritative read decided about a value whose save outcome was unknown.
public enum SaveResolution: Equatable, Sendable {
    case none
    case confirmed
    case rejected
}
