import Foundation

public enum InviteKidPickerCopy {
    public static let sheetTitle = "Invite to a session · Who is it for?"
    public static let searchPlaceholder = "Search name or phone"
    public static let helper = "You can pick more than one."
    public static let done = "Continue"

    public static func groupTitle(names: [String]) -> String {
        switch names.count {
        case 0:
            return sheetTitle
        case 1:
            return "Invite \(names[0]) to a session"
        case 2:
            return "Invite \(names[0]) and \(names[1]) to a session"
        default:
            let head = names.dropLast().joined(separator: ", ")
            return "Invite \(head) and \(names[names.count - 1]) to a session"
        }
    }
}

public enum InviteKidPickerFilter {
    public static func matches(name: String, query: String) -> Bool {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return true }
        return name.range(of: q, options: [.caseInsensitive, .diacriticInsensitive]) != nil
    }

    public static func visibleKids(_ kids: [PeerChild], query: String) -> [PeerChild] {
        kids.filter { matches(name: $0.name, query: query) }
    }
}

public enum InviteKidPickerSelection {
    public static func orderedIds(kids: [PeerChild], selection: Set<String>) -> [String] {
        kids.map { $0.id }.filter { selection.contains($0) }
    }

    public static func showHelper(pickedCount: Int) -> Bool {
        pickedCount == 0
    }

    public static func showDone(pickedCount: Int) -> Bool {
        pickedCount >= 1
    }
}
