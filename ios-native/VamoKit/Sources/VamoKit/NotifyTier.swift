import Foundation

public enum NotifyLevel: String, Sendable, Equatable, CaseIterable {
    case all, mentions, updates
}

public enum NotifyTier: String, Sendable, Equatable, CaseIterable {
    case all, mentions, updates, mute
}

public enum MuteFor: String, Sendable, Equatable, CaseIterable {
    case oneHour = "1h"
    case eightHours = "8h"
    case oneWeek = "1w"
    case always
}

public enum NotifyChoice: Sendable, Equatable {
    case level(NotifyLevel)
    case mute(MuteFor)
}

public struct NotifySetting: Decodable, Sendable, Equatable {
    public let tier: NotifyTier
    public let muted: Bool
    public let muteUntil: Date?
    public let muteChoice: MuteFor?

    public init(tier: NotifyTier, muted: Bool, muteUntil: Date? = nil, muteChoice: MuteFor? = nil) {
        self.tier = tier
        self.muted = muted
        self.muteUntil = muteUntil
        self.muteChoice = muteChoice
    }

    private enum Keys: String, CodingKey { case notifyTier, muted, muteUntil, muteChoice }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        let raw = try c.decode(String.self, forKey: .notifyTier)
        guard let tier = NotifyTier(rawValue: raw) else {
            throw DecodingError.dataCorruptedError(forKey: .notifyTier, in: c, debugDescription: "unknown notification tier")
        }
        self.tier = tier
        muted = try c.decode(Bool.self, forKey: .muted)
        muteUntil = (try? c.decodeIfPresent(Date.self, forKey: .muteUntil)) ?? nil
        muteChoice = ((try? c.decodeIfPresent(String.self, forKey: .muteChoice)) ?? nil).flatMap(MuteFor.init(rawValue:))
    }
}

public struct NotifyInput: Encodable, Sendable {
    public let threadId: String
    public let tier: String?
    public let mute: String?

    public init(threadId: String, choice: NotifyChoice) {
        self.threadId = threadId
        switch choice {
        case .level(let level): tier = level.rawValue; mute = nil
        case .mute(let duration): tier = nil; mute = duration.rawValue
        }
    }
}

extension Call where Input == NotifyInput, Output == NotifySetting { public static var updateThreadNotifications: Self { .init(.updateThreadNotifications) } }

public struct NotifyState: Sendable, Equatable {
    public struct Token: Sendable, Equatable {
        public let epoch: Int
        public let sequence: Int
    }

    public private(set) var value: NotifySetting?
    public private(set) var epoch = 0
    private var gate = LatestReadGate()

    public init() {}

    public mutating func begin() -> Token { Token(epoch: epoch, sequence: gate.begin()) }

    public func allows(_ token: Token) -> Bool { token.epoch == epoch && gate.isNewest(token.sequence) }

    @discardableResult
    public mutating func read(_ setting: NotifySetting?, token: Token) -> Bool {
        guard allows(token) else { return false }
        value = setting
        return true
    }

    public mutating func applied(_ setting: NotifySetting) {
        value = setting
        epoch += 1
    }

    public mutating func reset() {
        value = nil
        epoch += 1
    }
}

public enum NotifyCopy {
    public static let title = "Notifications"
    public static let saved = "Saved."
    public static let mute = "Mute"
    public static let muted = "Muted"
    public static let allDetail = "Every message in this group."
    public static let mentionsDetail = "Only messages that tag you."
    public static let updatesDetail = "Only announcements and schedule changes."
    public static let muteDetail = "Nothing from this chat."
    public static let bookingsNote = "Your own bookings still follow your main notification settings."
}

public struct NotifyOption: Sendable, Equatable, Identifiable {
    public let id: String
    public let label: String
    public let detail: String?
    public let selected: Bool
    public let choice: NotifyChoice?
}

public enum NotifyOptions {
    public static let levelLabels: [(NotifyLevel, String)] = [(.all, "All"), (.mentions, "Only @mentions"), (.updates, "Updates only")]
    public static let muteLabels: [(MuteFor, String)] = [(.oneHour, "1 hour"), (.eightHours, "8 hours"), (.oneWeek, "1 week"), (.always, "Always")]

    public static func available(oneToOne: Bool, setting: NotifySetting?) -> Bool { !oneToOne && setting != nil }

    public static func tierRows(_ setting: NotifySetting) -> [NotifyOption] {
        levelLabels.map { level, label in
            NotifyOption(id: level.rawValue, label: label, detail: detail(level: level), selected: setting.tier == NotifyTier(rawValue: level.rawValue), choice: .level(level))
        } + [NotifyOption(id: NotifyTier.mute.rawValue, label: NotifyCopy.mute, detail: nil, selected: setting.tier == .mute, choice: nil)]
    }

    public static func detail(level: NotifyLevel) -> String {
        switch level {
        case .all: NotifyCopy.allDetail
        case .mentions: NotifyCopy.mentionsDetail
        case .updates: NotifyCopy.updatesDetail
        }
    }

    public static func muteRows(_ setting: NotifySetting? = nil) -> [NotifyOption] {
        muteLabels.map { duration, label in
            NotifyOption(id: duration.rawValue, label: label, detail: NotifyCopy.muteDetail, selected: setting?.tier == .mute && setting?.muteChoice == duration, choice: .mute(duration))
        }
    }

    public static func summary(_ setting: NotifySetting) -> String {
        switch setting.tier {
        case .all: return levelLabels[0].1
        case .mentions: return levelLabels[1].1
        case .updates: return levelLabels[2].1
        case .mute:
            guard let choice = setting.muteChoice, let label = muteLabels.first(where: { $0.0 == choice })?.1 else { return NotifyCopy.muted }
            return "\(NotifyCopy.muted) · \(label)"
        }
    }

    public static func mutedFlag(after setting: NotifySetting) -> Bool { setting.muted }
}
