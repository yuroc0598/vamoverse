import Foundation

public enum GroupMemberTap {
    public enum Action: Sendable, Equatable {
        case provider(slug: String)
        case aliasCard(name: String)
        case inert
    }

    public static func action(for member: GroupDetailsMember) -> Action {
        let name = member.label.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !member.me, !name.isEmpty else { return .inert }
        if member.shownAs == "alias" { return .aliasCard(name: name) }
        guard member.shownAs == "real", case .provider(let slug)? = member.profile, ChatProfileTap.isSafeSlug(slug) else { return .inert }
        return .provider(slug: slug)
    }

    public static func isTappable(_ member: GroupDetailsMember) -> Bool { action(for: member) != .inert }

    public static func openLabel(for member: GroupDetailsMember) -> String {
        "Open profile: \(member.label.trimmingCharacters(in: .whitespacesAndNewlines))"
    }
}
