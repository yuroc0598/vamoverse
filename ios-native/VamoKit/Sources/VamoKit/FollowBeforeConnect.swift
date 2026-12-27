import Foundation

public enum FollowGate {
    public static let quota = 3

    public enum BannerButton: Sendable, Equatable {
        case follow
        case followBack
    }

    public struct Banner: Sendable, Equatable {
        public let title: String
        public let subtitle: String
        public let button: BannerButton?
    }

    public static func peerFirstName(_ thread: Conversation.Thread) -> String {
        ChatList.firstName(thread.title)
    }

    public static func isLimited(_ thread: Conversation.Thread) -> Bool {
        guard DirectChat.isOneToOne(thread) else { return false }
        guard let follow = thread.follow else { return false }
        if follow.connected { return false }
        if thread.comingBooking == true { return false }
        return true
    }

    public static func banner(_ thread: Conversation.Thread) -> Banner? {
        guard isLimited(thread), let follow = thread.follow else { return nil }
        let name = peerFirstName(thread)
        if follow.following, !follow.followedBy {
            return Banner(title: "You follow \(name)", subtitle: "You\u{2019}re connected when \(name) follows you back. Until then, each of you can send 3 messages.", button: nil)
        }
        if follow.followedBy, !follow.following {
            return Banner(title: "\(name) follows you", subtitle: "Follow back to connect. Until then, each of you can send 3 messages.", button: .followBack)
        }
        return Banner(title: "You\u{2019}re not connected yet", subtitle: "Follow each other to connect. Until then, each of you can send 3 messages.", button: .follow)
    }

    public static func countdown(_ thread: Conversation.Thread) -> String? {
        guard isLimited(thread), let left = thread.messagesLeft, left > 0 else { return nil }
        return "\(left) of 3 messages left until you\u{2019}re connected"
    }

    public static func exhaustedNotice(_ thread: Conversation.Thread) -> String? {
        guard isLimited(thread), thread.messagesLeft == 0 else { return nil }
        return "You sent 3 messages. You can write more once you and \(peerFirstName(thread)) follow each other."
    }

    public static func showsPlus(_ thread: Conversation.Thread) -> Bool {
        !isLimited(thread)
    }

    public static func sendFailure(_ error: APIError, thread: Conversation.Thread) -> String? {
        let reason = error.reason ?? error.code
        let name = peerFirstName(thread)
        switch reason {
        case "limit_reached":
            return (exhaustedNotice(thread) ?? "You sent 3 messages. You can write more once you and \(name) follow each other.") + " Nothing was sent."
        case "limit_rich":
            return "You can send only text until you\u{2019}re connected. Nothing was sent."
        case "phone_not_verified":
            return "Verify your phone number to write to people you aren\u{2019}t connected with. Nothing was sent."
        case "blocked", "blocked_pair":
            return blockedFailure(peerName: name)
        default:
            return nil
        }
    }

    public static func blockedFailure(peerName: String) -> String {
        "You can\u{2019}t message \(peerName) any more. Nothing was sent."
    }

    public static func newMessageRows(_ contacts: ChatContacts, selfUsername: String?) -> [ChatContact] {
        let mine = (selfUsername ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return NewMessage.entries(contacts).filter { contact in
            guard !mine.isEmpty else { return true }
            return contact.username.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() != mine
        }
    }

    public static func matches(_ contact: ChatContact, query: String) -> Bool {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return true }
        if contact.label.localizedCaseInsensitiveContains(q) { return true }
        let handle = q.hasPrefix("@") ? String(q.dropFirst()) : q
        return !handle.isEmpty && contact.username.localizedCaseInsensitiveContains(handle)
    }

    public static func subtitle(label: String, area: String?, ntrp: Double?, utr: Double? = nil, roleLabel: String?, username: String, showUsername: Bool) -> String {
        let role = (roleLabel ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let base: String?
        if role.lowercased() == "student", let kids = kidNames(from: label), !kids.isEmpty {
            let a = (area ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            base = a.isEmpty ? kids : "\(kids) · \(a)"
        } else {
            let visibleRole = role.lowercased() == "parent" ? nil : (role.isEmpty ? nil : role)
            var parts: [String] = []
            if let visibleRole { parts.append(visibleRole) }
            if let n = ntrp {
                let whole = Int(n)
                parts.append("NTRP " + (Double(whole) == n ? String(whole) : String(n)))
            }
            if let u = utr {
                let whole = Int(u)
                parts.append("UTR " + (Double(whole) == u ? String(whole) : String(u)))
            }
            let a = (area ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if !a.isEmpty { parts.append(a) }
            base = parts.isEmpty ? nil : parts.joined(separator: " · ")
        }
        guard showUsername else { return base ?? "@\(username)" }
        guard let base else { return "@\(username)" }
        return "\(base) · @\(username)"
    }

    public static func kidNames(from label: String) -> String? {
        let parts = label.split(separator: "·").map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
        guard parts.count >= 2 else { return nil }
        let firsts = parts[1].split(separator: ",").compactMap { $0.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: " ").first.map(String.init) }.filter { !$0.isEmpty }
        guard !firsts.isEmpty else { return nil }
        if firsts.count == 1 { return firsts[0] }
        if firsts.count == 2 { return "\(firsts[0]) and \(firsts[1])" }
        return firsts.dropLast().joined(separator: ", ") + " and \(firsts.last!)"
    }

    public static func rowHandle(username: String?, showUsername: Bool) -> String? {
        guard showUsername, let raw = username?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else { return nil }
        return "@\(raw)"
    }
}
