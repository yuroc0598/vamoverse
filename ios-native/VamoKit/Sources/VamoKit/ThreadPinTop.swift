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

extension Command where Input == PinThreadInput, Output == PinThreadResult { public static var messagesPinThread: Self { .init("messages.pinThread") } }
extension Command where Input == PinThreadInput, Output == UnpinThreadResult { public static var messagesUnpinThread: Self { .init("messages.unpinThread") } }
extension Command where Input == ThreadIdInput, Output == ThreadPinnedEnvelope { public static var messagesReadPinned: Self { .init("messages.read") } }

public enum ThreadPinTopCopy {
    public static let pin = "Pin to top"
    public static let unpin = "Unpin"
    public static let notReady = "Chat is still loading — try again in a moment."

    public static func label(pinned: Bool) -> String { pinned ? unpin : pin }
}

public enum ThreadPinTop {
    public static func label(pinned: Bool?) -> String { ThreadPinTopCopy.label(pinned: pinned ?? false) }
}