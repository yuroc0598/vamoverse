import Foundation

public struct ChatPeer: Decodable, Sendable, Equatable {
    public let label: String
    public let userId: String?
    public let photoUrl: String?
    public let shownAs: ChatShownAs?
    public let profile: ChatProfileTarget?
    public let children: [PeerChild]

    public init(label: String, userId: String? = nil, photoUrl: String? = nil, shownAs: ChatShownAs? = nil, profile: ChatProfileTarget? = nil, children: [PeerChild] = []) {
        self.label = label; self.userId = userId; self.photoUrl = photoUrl; self.shownAs = shownAs; self.profile = profile; self.children = children
    }

    private enum Keys: String, CodingKey { case label, userId, photoUrl, shownAs, profile, children }

    private struct Target: Decodable {
        let type: String?
        let slug: String?
        let playerId: String?
        let userId: String?
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        label = try c.decode(String.self, forKey: .label)
        userId = (try? c.decodeIfPresent(String.self, forKey: .userId)) ?? nil
        photoUrl = (try? c.decodeIfPresent(String.self, forKey: .photoUrl)) ?? nil
        shownAs = ((try? c.decodeIfPresent(String.self, forKey: .shownAs)) ?? nil).flatMap(ChatShownAs.init(rawValue:))
        let target = (try? c.decodeIfPresent(Target.self, forKey: .profile)) ?? nil
        switch (target?.type, target?.slug, target?.playerId, target?.userId) {
        case ("provider", let slug?, _, _): profile = .provider(slug: slug)
        case ("person", _, let playerId?, _): profile = .person(playerId: playerId)
        case ("account", _, _, let userId?): profile = userId.isEmpty ? nil : .account(userId: userId)
        default: profile = nil
        }
        children = (try? c.decodeIfPresent([PeerChild].self, forKey: .children)) ?? []
    }
}

public struct ReplyPrivate: Decodable, Sendable, Equatable {
    public let coach: String?
    public let connected: Bool
    public let providerId: String?

    public init(coach: String? = nil, connected: Bool = false, providerId: String? = nil) {
        self.coach = coach; self.connected = connected; self.providerId = providerId
    }

    private enum Keys: String, CodingKey { case coach, connected, providerId }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        coach = (try? c.decodeIfPresent(String.self, forKey: .coach)) ?? nil
        connected = (try? c.decodeIfPresent(Bool.self, forKey: .connected)) ?? false
        providerId = (try? c.decodeIfPresent(String.self, forKey: .providerId)) ?? nil
    }
}

public struct PeerChild: Decodable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String
    public let invitable: Bool
    public let photoUrl: String?

    public init(id: String, name: String, invitable: Bool = true, photoUrl: String? = nil) {
        self.id = id; self.name = name; self.invitable = invitable; self.photoUrl = photoUrl
    }

    private enum Keys: String, CodingKey { case id, name, invitable, photoUrl }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
        invitable = (try? c.decodeIfPresent(Bool.self, forKey: .invitable)) ?? true
        photoUrl = try c.decodeIfPresent(String.self, forKey: .photoUrl)
    }
}

public enum ChatPeerHeader {
    public enum Face: Sendable, Equatable {
        case none
        case generated(name: String)
        case photo(name: String, url: String)
    }

    public enum Action: Sendable, Equatable {
        case provider(slug: String)
        case account(userId: String)
        case inert
    }

    private static func name(_ thread: Conversation.Thread) -> String? {
        guard ChatList.oneToOneKinds.contains(thread.kind), let peer = thread.peer else { return nil }
        let shown = peer.label.trimmingCharacters(in: .whitespacesAndNewlines)
        return shown.isEmpty ? nil : shown
    }

    public static func face(_ thread: Conversation.Thread, loaded: GroupContext?, current: GroupContext) -> Face {
        guard let loaded, loaded.accepts(current), let name = name(thread), let peer = thread.peer else { return .none }
        guard peer.shownAs == .real, let url = peer.photoUrl, !url.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return .generated(name: name) }
        return .photo(name: name, url: url)
    }

    public static func shows(_ thread: Conversation.Thread, loaded: GroupContext?, current: GroupContext) -> Bool {
        face(thread, loaded: loaded, current: current) != .none
    }

    public static func action(_ thread: Conversation.Thread, loaded: GroupContext?, current: GroupContext, actionable: Bool) -> Action {
        guard actionable, let loaded, loaded.accepts(current), name(thread) != nil, let peer = thread.peer, peer.shownAs == .real else { return .inert }
        if case .provider(let slug)? = peer.profile, ChatProfileTap.isSafeSlug(slug) { return .provider(slug: slug) }
        if case .account(let userId)? = peer.profile, !userId.isEmpty { return .account(userId: userId) }
        return .inert
    }

    public static func isTappable(_ thread: Conversation.Thread, loaded: GroupContext?, current: GroupContext, actionable: Bool) -> Bool {
        action(thread, loaded: loaded, current: current, actionable: actionable) != .inert
    }

    public static func accessibilityLabel(_ thread: Conversation.Thread, loaded: GroupContext?, current: GroupContext, actionable: Bool) -> String? {
        guard isTappable(thread, loaded: loaded, current: current, actionable: actionable), let name = name(thread) else { return nil }
        return "Open profile for \(name)"
    }
}
