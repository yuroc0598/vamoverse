import Foundation

public enum GroupMemberTap {
    public enum Action: Sendable, Equatable {
        case student(playerId: String)
        case player(userId: String)
        case provider(slug: String)
        case aliasCard(name: String)
        case me
        case inert
    }

    public static func action(for member: GroupDetailsMember) -> Action {
        let name = member.label.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return .inert }
        if member.me { return .me }
        if let tap = member.tap, let kind = tap.kind?.trimmingCharacters(in: .whitespacesAndNewlines), !kind.isEmpty {
            switch kind {
            case "student":
                if let id = tap.playerId?.trimmingCharacters(in: .whitespacesAndNewlines), FindSafe.isID(id) { return .student(playerId: id) }
                return .inert
            case "player":
                if let id = tap.userId?.trimmingCharacters(in: .whitespacesAndNewlines), FindSafe.isID(id) { return .player(userId: id) }
                return .inert
            case "provider":
                if let slug = tap.slug?.trimmingCharacters(in: .whitespacesAndNewlines), ChatProfileTap.isSafeSlug(slug) { return .provider(slug: slug) }
                return .inert
            case "alias":
                return .aliasCard(name: name)
            default:
                return .inert
            }
        }
        if member.shownAs == "alias" { return .aliasCard(name: name) }
        guard member.shownAs == "real", case .provider(let slug)? = member.profile, ChatProfileTap.isSafeSlug(slug) else { return .inert }
        return .provider(slug: slug)
    }

    public static func isTappable(_ member: GroupDetailsMember) -> Bool { action(for: member) != .inert }

    public static func openLabel(for member: GroupDetailsMember) -> String {
        "Open profile: \(member.label.trimmingCharacters(in: .whitespacesAndNewlines))"
    }
}
