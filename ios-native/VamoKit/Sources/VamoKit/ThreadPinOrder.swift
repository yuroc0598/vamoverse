import Foundation

/// Pin reorder on the frozen moveThreadPin contract: move one pinned chat
/// directly above another, or to the bottom when before is null. Both chats
/// must be pinned or the server refuses (not_pinned); no-ops stay client-side.
public struct ThreadPinRow: Decodable, Sendable, Equatable {
    public let id: String
    public let pinned: Bool

    public init(id: String, pinned: Bool = false) {
        self.id = id; self.pinned = pinned
    }

    private enum Keys: String, CodingKey { case id, pinned }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        id = (try? c.decodeIfPresent(String.self, forKey: .id)) ?? ""
        pinned = (try? c.decodeIfPresent(Bool.self, forKey: .pinned)) ?? false
    }
}

public struct MoveThreadPinInput: Encodable, Sendable, Equatable {
    public let threadId: String
    public let beforeThreadId: String?

    public init(threadId: String, beforeThreadId: String? = nil) {
        self.threadId = threadId; self.beforeThreadId = beforeThreadId
    }

    private enum Keys: String, CodingKey { case threadId, beforeThreadId }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(threadId, forKey: .threadId)
        try c.encode(beforeThreadId, forKey: .beforeThreadId)
    }
}

public struct MoveThreadPinResult: Decodable, Sendable, Equatable {
    public let moved: Bool

    public init(moved: Bool) { self.moved = moved }

    private enum Keys: String, CodingKey { case moved }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        moved = (try? c.decodeIfPresent(Bool.self, forKey: .moved)) ?? false
    }
}

extension Command where Input == NoInput, Output == [ThreadPinRow] { public static var messagesThreadsPinned: Self { .init("messages.threads") } }
extension Command where Input == MoveThreadPinInput, Output == MoveThreadPinResult { public static var messagesMoveThreadPin: Self { .init("messages.moveThreadPin") } }

public enum PinMove: Sendable, Equatable {
    case noop
    case above(String)
    case bottom
}

public enum ThreadPinOrder {
    public static func pinnedIds(_ rows: [ThreadPinRow]) -> [String] {
        rows.compactMap { $0.pinned && !$0.id.isEmpty ? $0.id : nil }
    }

    public static func up(_ id: String, in pins: [String]) -> PinMove {
        guard let i = pins.firstIndex(of: id), i > 0 else { return .noop }
        return .above(pins[i - 1])
    }

    public static func down(_ id: String, in pins: [String]) -> PinMove {
        guard let i = pins.firstIndex(of: id), i < pins.count - 1 else { return .noop }
        return i + 2 < pins.count ? .above(pins[i + 2]) : .bottom
    }

    public static func drop(_ dragged: String, above target: String, in pins: [String]) -> PinMove {
        guard dragged != target, pins.contains(dragged), pins.contains(target) else { return .noop }
        return .above(target)
    }
}

public enum ThreadPinOrderCopy {
    public static let moveUp = "Move up"
    public static let moveDown = "Move down"
    public static let handle = "Reorder"
}