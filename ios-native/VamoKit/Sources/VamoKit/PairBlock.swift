import Foundation

// Pairwise block (Report v3): read surfaces carry `blocked` on the
// counterpart ('none'|'byMe'|'byThem'; absent on 6.5 → .none). Everything
// renders from this; writes surface the server's neutral `blocked_pair`
// message through the normal error toast (no client copy).

public enum PairBlocked: String, Sendable, Equatable {
    case none
    case byMe
    case byThem

    public init(_ raw: String?) {
        self = PairBlocked(rawValue: raw ?? "") ?? .none
    }

    public var isBlocked: Bool { self != .none }
}

public enum PairBlock {
    public static func toast(name: String) -> String {
        "You can’t book \(name)."
    }
}
