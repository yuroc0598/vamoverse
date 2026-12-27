import Foundation

/// Conversation pin-to-top (pin contract frozen): per-viewer pins persisted
/// server-side; the threads list arrives pinned-first in manual order.
/// Reorder travels on messages.moveThreadPin.
public struct PinThreadInput: Encodable, Sendable, Equatable {
    public let threadId: String
    public init(threadId: String) { self.threadId = threadId }
}

public struct PinThreadResult: Decodable, Sendable, Equatable {
    public let pinned: Bool

    public init(pinned: Bool) { self.pinned = pinned }

    private enum Keys: String, CodingKey { case pinned }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        pinned = (try? c.decodeIfPresent(Bool.self, forKey: .pinned)) ?? false
    }
}

public struct UnpinThreadResult: Decodable, Sendable, Equatable {
    public let pinned: Bool

    public init(pinned: Bool) { self.pinned = pinned }

    private enum Keys: String, CodingKey { case pinned }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        pinned = (try? c.decodeIfPresent(Bool.self, forKey: .pinned)) ?? false
    }
}

public struct ThreadPinnedEnvelope: Decodable, Sendable, Equatable {
    public struct Thread: Decodable, Sendable, Equatable {
        public let pinned: Bool

        public init(pinned: Bool = false) { self.pinned = pinned }

        private enum Keys: String, CodingKey { case pinned }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            pinned = (try? c.decodeIfPresent(Bool.self, forKey: .pinned)) ?? false
        }
    }

    public let thread: Thread

    public init(thread: Thread = Thread()) { self.thread = thread }

    private enum Keys: String, CodingKey { case thread }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        thread = (try? c.decodeIfPresent(Thread.self, forKey: .thread)) ?? Thread()
    }
}

extension Call where Input == PinThreadInput, Output == Ignored { public static var pinThread: Self { .init(.pinThread) } }
extension Call where Input == PinThreadInput, Output == Ignored { public static var unpinThread: Self { .init(.unpinThread) } }

public enum ThreadPinTopCopy {
    public static let pin = "Pin chat to top"
    public static let unpin = "Unpin"
    public static let chatTop = "Pin chat to top"
    public static let notReady = "Chat is still loading — try again in a moment."

    public static func label(pinned: Bool) -> String { pinned ? unpin : pin }
}

public enum ThreadPinTop {
    public static func label(pinned: Bool?) -> String { ThreadPinTopCopy.label(pinned: pinned ?? false) }
}