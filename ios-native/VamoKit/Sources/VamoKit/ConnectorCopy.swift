import Foundation

public enum ConnectorAgent: String, Sendable, Hashable, CaseIterable {
    case claude
    case chatgpt
    case other

    public var name: String {
        switch self {
        case .claude: return "Claude"
        case .chatgpt: return "ChatGPT"
        case .other: return "Other assistant"
        }
    }

    public var shortName: String { self == .other ? "your assistant" : name }

    public var monogram: String {
        switch self {
        case .claude: return "C"
        case .chatgpt: return "G"
        case .other: return "✦"
        }
    }

    public var tintHex: Int {
        switch self {
        case .claude: return 0xD97757
        case .chatgpt: return 0x1D2124
        case .other: return 0x4F7463
        }
    }

    public var subtitle: String? {
        self == .other ? "Any assistant that accepts a custom MCP connector" : nil
    }

    public var steps: [String] {
        switch self {
        case .claude: return [
            "In Claude, open Customize, then Connectors. Tap + Add, then Add custom connector.",
            "Name it Vamoverse, paste the address below, tap Continue, then Add.",
            "Tap Connect, sign in to Vamoverse, and choose what Claude can do.",
        ]
        case .chatgpt: return [
            "On chatgpt.com in a browser, open Plugins, tap Add, then Add custom MCP server.",
            "Name it Vamoverse, paste the address below, choose OAuth, tick I understand and want to continue, then create it.",
            "Sign in to Vamoverse, choose what ChatGPT can do, then Install.",
        ]
        case .other: return [
            "In your assistant’s settings, find Connectors, custom connector or MCP server.",
            "Paste the address below. If it asks how to sign in, choose OAuth.",
            "Sign in to Vamoverse and choose what the assistant can do.",
        ]
        }
    }

    public var hint: String {
        switch self {
        case .claude: return "Easiest on claude.ai or the Claude desktop app. Free Claude plans can add one custom connector."
        case .chatgpt: return "ChatGPT adds connectors on the web only, not in its mobile app."
        case .other: return "Works with assistants that accept a remote MCP connector with OAuth sign-in."
        }
    }
}

public enum ConnectorAccess: String, Sendable {
    case readOnly
    case readWrite

    public var name: String {
        switch self {
        case .readOnly: return "Read only"
        case .readWrite: return "Read and change"
        }
    }

    public static func of(scopes: [String]) -> ConnectorAccess {
        scopes.contains("write") ? .readWrite : .readOnly
    }

    public var scopes: [String] {
        self == .readWrite ? ["read", "write"] : ["read"]
    }
}

public enum ConnectorRole: Sendable {
    case coach
    case parent
    case player
    case hitter

    public var title: String {
        switch self {
        case .coach: return "Coach"
        case .parent: return "Parent"
        case .player: return "Player"
        case .hitter: return "Paid hitter"
        }
    }

    public var see: String {
        switch self {
        case .coach: return "See your calendar, students and messages"
        case .parent: return "See your children’s lessons, payments and messages"
        case .player: return "See your lessons and what you owe"
        case .hitter: return "See your hitting sessions and messages"
        }
    }

    public var act: String {
        switch self {
        case .coach: return "Create and move lessons, add or block times"
        case .parent: return "Book and cancel your children’s lessons"
        case .player: return "Book and cancel your lessons"
        case .hitter: return "Set your hitting hours and block time"
        }
    }

    public static func of(offersCoaching: Bool, offersHitting: Bool, hasJunior: Bool) -> ConnectorRole {
        if offersCoaching { return .coach }
        if hasJunior { return .parent }
        if offersHitting { return .hitter }
        return .player
    }
}

public enum ConnectorCopy {
    public static let pageTitle = "Connect AI agents"
    public static let intro = "Let your own AI assistant see and manage your Vamoverse account. You choose what it can do, and you can disconnect it anytime."
    public static let connectedSection = "Connected"
    public static let addSection = "Add an agent"
    public static let allConnected = "All your agents are connected."
    public static let addressCopied = "Address copied"
    public static let nextAllow = "Next: sign in and allow"
    public static let allow = "Allow"
    public static let cancel = "Cancel"
    public static let couldntStart = "Couldn't start. Try again."
    public static let manage = "Manage"
    public static let connect = "Connect"
    public static let disconnect = "Disconnect"
    public static let disconnectNote = "loses access right away. You can connect it again anytime."
    public static let viaLabel = "Sent via your AI agent"
    public static let viaHint = "Messages it sends for you show “Sent via your AI agent” under your own message. Only you see that label."

    public static func manageHint(agent name: String) -> String {
        "Messages \(name) sends for you show “Sent via your AI agent” under your own message. Only you see that label; everyone else sees a normal message."
    }
    public static let sendMessages = "Send messages for you"
    public static let plusItem = "Connect your AI agent"
    public static let settingsRow = "Connect AI agents"

    public static func allowTitle(_ agent: ConnectorAgent) -> String {
        agent == .other ? "Allow your assistant?" : "Allow \(agent.name)?"
    }

    public static func whatCan(_ name: String) -> String { "What \(name) can do" }

    public static func connectedToast(_ agent: ConnectorAgent) -> String {
        agent == .other ? "Assistant connected" : "\(agent.name) connected"
    }

    public static func disconnectedToast(_ agent: ConnectorAgent) -> String { "\(agent.name) disconnected" }

    public static func disconnectTitle(_ name: String) -> String { "\(name) disconnected" }
    public static func disconnectBody(_ name: String) -> String { "Access revoked — \(name) can no longer reach your account." }
    public static let reconnect = "Reconnect"

    public static func handoffUrl(_ raw: String, level: ConnectorAccess) -> URL? {
        guard var parts = URLComponents(string: raw) else { return nil }
        var items = parts.queryItems ?? []
        items.removeAll { $0.name == "scope" }
        items.append(URLQueryItem(name: "scope", value: level == .readOnly ? "read" : "read write"))
        parts.queryItems = items
        return parts.url
    }
}
