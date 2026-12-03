import Foundation

public struct MeLayout: Sendable, Equatable {
    public struct Block: Sendable, Equatable, Identifiable {
        public let key: String
        public let heading: String?
        public let rows: [MePage.Row]
        public var id: String { key }
    }

    public let profile: MePage.Row?
    public let share: MePage.Row.Share?
    public let blocks: [Block]
    public let settings: [MePage.Row]
    public let signOut: MePage.Row?
    public let delete: MePage.Row?

    public static func isSignOut(_ row: MePage.Row) -> Bool { row.action == "signOut" }
    public static func isDelete(_ row: MePage.Row) -> Bool { row.key == "delete" }

    public init(_ page: MePage) {
        let all = page.groups.flatMap(\.rows)
        profile = all.first { $0.key == "profile" }
        share = all.first { $0.action == "share" }?.share
        signOut = all.first(where: Self.isSignOut)
        delete = all.first(where: Self.isDelete)
        let start = all.first { $0.key == "start" }
        let leavesBlocks: (MePage.Row) -> Bool = { !Self.isSignOut($0) && !Self.isDelete($0) }
        var blocks: [Block] = []
        for group in page.groups where group.key != "settings" {
            let rows = group.rows.filter { leavesBlocks($0) && $0.key != "profile" && $0.action != "share" && $0.key != "start" }
            if rows.isEmpty { continue }
            let heading = group.heading ?? (group.key == "family" ? group.title : nil)
            blocks.append(Block(key: group.key, heading: heading, rows: rows))
        }
        self.blocks = blocks
        let settingsRows = page.groups.first { $0.key == "settings" }?.rows ?? []
        settings = (start.map { [$0] } ?? []) + settingsRows.filter { leavesBlocks($0) && $0.key != "start" }
    }

    public static let helpCenter: [(title: String, text: String)] = [
        ("Bookings", "Find lessons on Calendar. Open a lesson for changes and cancellations."),
        ("Payments", "Find money paid and received in Me → Money."),
    ]

    public static func legalURLs(base: URL) -> [(title: String, url: URL)] {
        [("Terms", base.appending(path: "terms")), ("Privacy", base.appending(path: "privacy"))]
    }
}
