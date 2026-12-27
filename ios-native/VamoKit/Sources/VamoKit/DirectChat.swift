import Foundation

public enum DirectMenuItem: Sendable, Equatable, Hashable {
    case settings
}

public enum DirectChat {
    public static func isOneToOne(_ thread: Conversation.Thread) -> Bool { ChatList.oneToOneKinds.contains(thread.kind) }

    public static func settingsRows(_ thread: Conversation.Thread, muted: Bool?) -> [SettingsRow] {
        guard isOneToOne(thread), let muted else { return [] }
        return [.mute(muted: muted)]
    }

    public struct Identity: Sendable, Equatable {
        public let name: String
        public let handle: String?
    }

    public static func identity(_ thread: Conversation.Thread) -> Identity? {
        guard isOneToOne(thread) else { return nil }
        let name = thread.title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return nil }
        let subtitle = thread.subtitle?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let user = thread.username?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if thread.showUsername == true, !user.isEmpty { return Identity(name: name, handle: "@\(user)") }
        let second = !subtitle.isEmpty ? subtitle : (user.isEmpty ? nil : "@\(user)")
        return Identity(name: name, handle: second)
    }

    public static func role(_ thread: Conversation.Thread) -> DirectRole? {
        switch thread.kind {
        case "pair": .person
        case "direct": thread.coach.map { $0 ? .coachToFamily : .person }
        default: nil
        }
    }

    public static func actions(_ thread: Conversation.Thread) -> [DirectAction] {
        guard isOneToOne(thread), role(thread) != nil else { return [] }
        var out: [DirectAction] = []
        if thread.pairBlocked == true { out.append(.unblock) }
        else if thread.canBlock == true, let blocked = thread.iBlocked { out.append(blocked ? .unblock : .block) }
        out.append(.report)
        return out
    }

    public static func menu(_ thread: Conversation.Thread, muted: Bool?) -> [DirectMenuItem] {
        settingsRows(thread, muted: muted).isEmpty && actions(thread).isEmpty ? [] : [.settings]
    }

    public static func hasMuteRow(_ thread: Conversation.Thread, muted: Bool?) -> Bool {
        settingsRows(thread, muted: muted).contains { $0.isMute }
    }

    public static func settingsSubtitle(_ thread: Conversation.Thread) -> String? {
        guard isOneToOne(thread) else { return nil }
        let name = thread.title.trimmingCharacters(in: .whitespacesAndNewlines)
        return name.isEmpty ? nil : name
    }

    public static func muteFeedback(muted: Bool) -> String? { nil }

    public static func restriction(_ thread: Conversation.Thread) -> String? {
        if thread.cantSendReason == "archived" { return ClassChats.archivedNotice }
        if isOneToOne(thread), thread.pairBlocked == true { return "You reported \(thread.title). You can't message, book or invite each other." }
        guard let text = thread.cantSend, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        if isOneToOne(thread) { return text }
        return GroupChat.postingNotice(thread)
    }

    public enum Footer: Sendable, Equatable {
        case composer
        case restricted(String)
    }

    public static func footer(_ thread: Conversation.Thread) -> Footer {
        restriction(thread).map(Footer.restricted) ?? .composer
    }
}
