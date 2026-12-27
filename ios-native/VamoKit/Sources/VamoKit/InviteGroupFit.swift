import Foundation

public enum InviteGroupFit {
    public static func commonGroups(_ targetsList: [InviteTargets]) -> [InviteTargets.Group] {
        guard let first = targetsList.first else { return [] }
        let rest = Array(targetsList.dropFirst())
        return first.groups.filter { group in
            guard group.eligible, group.nextSessionId != nil else { return false }
            return rest.allSatisfy { other in
                other.groups.contains { $0.offeringId == group.offeringId && $0.eligible && $0.nextSessionId != nil }
            }
        }
    }

    public static func hasSpace(seatsTaken: Int, capacity: Int, pickedCount: Int) -> Bool {
        capacity - seatsTaken >= pickedCount
    }

    public static func semiPrivateOffered(settings: ProviderSettings) -> Bool {
        settings.rateSemiPrivateCents != nil
    }

    public static func groupRows(groups: [InviteTargets.Group]) -> [InviteOptions.Row] {
        var rows: [InviteOptions.Row] = []
        var seen = Set<String>()
        for group in groups {
            guard let sessionId = group.nextSessionId else { continue }
            let row = InviteOptions.Row(id: group.offeringId, kind: .group(sessionId: sessionId), title: group.title, subtitle: group.subtitle)
            if seen.insert(row.id).inserted { rows.append(row) }
        }
        return rows
    }

    public static func isSemiPrivate(_ group: InviteTargets.Group) -> Bool {
        group.kind == "semi_private"
    }

    public static func semiEntry(groups: [InviteTargets.Group]) -> InviteTargets.Group? {
        groups.first { isSemiPrivate($0) && $0.eligible && $0.nextSessionId != nil }
    }

    public static var semiPrivateTitle: String { Labels.shared.offeringRate("semi_private") }

    public static func semiPrivateRow(sessionId: String, subtitle: String) -> InviteOptions.Row {
        InviteOptions.Row(id: "semi-private", kind: .group(sessionId: sessionId), title: semiPrivateTitle, subtitle: subtitle)
    }

    public static func pickerRowLabel(name: String) -> String {
        "\(name), checkbox"
    }

    public static let multiEmpty = "Nothing to invite them all to yet."

    public static func inviteFailure(firstName: String, lessonTitle: String) -> APIError {
        APIError(code: "invite_failed", message: "Couldn't invite \(firstName) to \(lessonTitle).", status: 0)
    }
}
