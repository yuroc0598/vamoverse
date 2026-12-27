import Foundation

public enum ChatProfileTap {
    public enum Action: Sendable, Equatable {
        case aliasCard(name: String)
        case provider(slug: String)
        case account(userId: String)
        case inert
    }

    public enum Face: Sendable, Equatable {
        case none
        case generated(name: String)
        case photo(name: String, url: String)
    }

    public static func isSafeSlug(_ slug: String) -> Bool {
        let scalars = Array(slug.unicodeScalars)
        guard (3...40).contains(scalars.count), let first = scalars.first else { return false }
        func lowerAlphanumeric(_ scalar: Unicode.Scalar) -> Bool { (scalar >= "a" && scalar <= "z") || (scalar >= "0" && scalar <= "9") }
        return lowerAlphanumeric(first) && scalars.allSatisfy { lowerAlphanumeric($0) || $0 == "-" }
    }

    public static func showsAvatar(_ message: ChatMessage, threadKind: String) -> Bool {
        (ChatList.isGroup(threadKind) || ChatList.oneToOneKinds.contains(threadKind)) && !message.mine && message.kind == "text"
    }

    public static func face(_ message: ChatMessage, threadKind: String, loaded: GroupContext?, current: GroupContext) -> Face {
        guard let loaded, loaded.accepts(current), showsAvatar(message, threadKind: threadKind) else { return .none }
        let name = message.senderName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard message.senderShownAs == .real, let url = message.senderPhotoUrl, !url.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return .generated(name: name)
        }
        return .photo(name: name, url: url)
    }

    public static func action(_ message: ChatMessage, threadKind: String, loaded: GroupContext?, current: GroupContext, actionable: Bool) -> Action {
        guard actionable, let loaded, loaded.accepts(current), showsAvatar(message, threadKind: threadKind), let shownAs = message.senderShownAs else { return .inert }
        switch shownAs {
        case .alias:
            guard ChatList.isGroup(threadKind) else { return .inert }
            let name = message.senderName.trimmingCharacters(in: .whitespacesAndNewlines)
            return name.isEmpty ? .inert : .aliasCard(name: name)
        case .real:
            if case .provider(let slug)? = message.senderProfile, isSafeSlug(slug) {
                if ChatList.oneToOneKinds.contains(threadKind), message.senderName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return .inert }
                return .provider(slug: slug)
            }
            if case .account(let userId)? = message.senderProfile, !userId.isEmpty {
                if ChatList.oneToOneKinds.contains(threadKind), message.senderName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return .inert }
                return .account(userId: userId)
            }
            return .inert
        }
    }

    public static func accessibilityLabel(_ message: ChatMessage, threadKind: String, loaded: GroupContext?, current: GroupContext, actionable: Bool) -> String? {
        switch action(message, threadKind: threadKind, loaded: loaded, current: current, actionable: actionable) {
        case .inert: return nil
        case .aliasCard: return message.senderName
        case .provider, .account:
            guard ChatList.oneToOneKinds.contains(threadKind) else { return message.senderName }
            return "Open profile for \(message.senderName.trimmingCharacters(in: .whitespacesAndNewlines))"
        }
    }

    public static func isTappable(_ message: ChatMessage, threadKind: String, loaded: GroupContext?, current: GroupContext, actionable: Bool) -> Bool {
        action(message, threadKind: threadKind, loaded: loaded, current: current, actionable: actionable) != .inert
    }
}

extension GroupContext {
    public static func live(userId: String?, threadId: String, signInGeneration: Int, confirmedGeneration: Int) -> GroupContext {
        GroupContext(userId: confirmedGeneration == signInGeneration ? userId : nil, threadId: threadId, signInGeneration: signInGeneration)
    }
}

public enum ChatRead {
    public static func denies(_ error: APIError) -> Bool {
        (error.status == 404 && error.code == "not_found") || (error.status == 403 && error.code == "forbidden")
    }

    public static func visible(loaded: GroupContext?, current: GroupContext) -> Bool {
        guard let loaded else { return false }
        return loaded.accepts(current)
    }

    public static func clearsOnDenial(_ error: APIError, _ start: GroupReadStart, current: GroupContext, cancelled: Bool, gate: LatestReadGate) -> Bool {
        denies(error) && GroupReadGate.mayApplyData(start, current: current, cancelled: cancelled, gate: gate)
    }

    public static func clearsStale(_ start: GroupReadStart, current: GroupContext, cancelled: Bool, gate: LatestReadGate) -> Bool {
        gate.isNewest(start.sequence) && !cancelled && !start.context.accepts(current)
    }
}
