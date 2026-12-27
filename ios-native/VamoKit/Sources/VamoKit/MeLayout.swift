import Foundation

public struct SettingsEntry: Sendable, Equatable, Identifiable {
    public let id: String
    public let title: String
    public let detail: String?
    public let path: String

    public init(id: String, title: String, path: String, detail: String? = nil) {
        self.id = id
        self.title = title
        self.detail = detail
        self.path = path
    }
}

public struct SettingsLayout: Sendable, Equatable {
    public enum Item: Sendable, Equatable {
        case link(SettingsEntry)
        case visibility
    }

    public let top: [MePage.Row]
    public let account: [SettingsEntry]
    public let coaching: [SettingsEntry]
    public let parentalControls: SettingsEntry?
    public let privacy: [Item]
    public let general: [Item]
    public let signOut: MePage.Row?
    public let delete: MePage.Row?

    static let handled: Set<String> = ["profile", "account", "notifications", "calendarSync"]
    static let coachingKeys: Set<String> = ["homeCourts", "coachGap", "cancelRules"]

    static func familyListPath(_ path: String) -> String {
        path.hasSuffix("#add") ? String(path.dropLast(4)) : path
    }

    init(_ page: MePage, placed: Set<String> = []) {
        let all = page.groups.flatMap(\.rows)
        signOut = all.first(where: MeLayout.isSignOut)
        delete = all.first(where: MeLayout.isDelete)
        func entry(_ key: String, id: String, title: String) -> SettingsEntry? {
            all.first { $0.key == key && $0.path != nil }.flatMap { row in row.path.map { SettingsEntry(id: id, title: title, path: $0, detail: row.detail) } }
        }
        account = [
            entry("profile", id: "settings.profile", title: "Profile"),
        ].compactMap { $0 }
        coaching = [
            entry("homeCourts", id: "settings.homeCourts", title: "Home courts"),
            entry("coachGap", id: "settings.coachGap", title: "Time between lessons"),
            entry("cancelRules", id: "settings.cancelRules", title: "Cancellation rules"),
        ].compactMap { $0 }
        privacy = [Item.visibility]
        general = [
            entry("notifications", id: "me.notifications", title: "Notifications").map(Item.link),
            entry("calendarSync", id: "me.calendarSync", title: "Calendar sync").map(Item.link),
        ].compactMap { $0 }
        let settingsRows = page.groups.first { $0.key == "settings" }?.rows ?? []
        let parentalRow = all.first { $0.key == "parentalControls" && $0.path != nil } ?? all.first { $0.key == "addChild" && $0.path != nil }
        parentalControls = parentalRow.flatMap { row in row.path.map { SettingsEntry(id: "me.parentalControls", title: "Parental controls", path: Self.familyListPath($0), detail: row.detail) } }
        let start = all.first { $0.key == "start" && !placed.contains("start") }
        var seen = placed.union(["start"])
        var rest: [MePage.Row] = []
        for row in settingsRows where !MeLayout.isSignOut(row) && !MeLayout.isDelete(row) && !Self.handled.contains(row.key) && !Self.coachingKeys.contains(row.key) {
            if seen.insert(row.key).inserted { rest.append(row) }
        }
        top = (start.map { [$0] } ?? []) + rest.filter { $0.key == "addChild" } + rest.filter { $0.key != "addChild" }
    }
}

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
    public let settings: SettingsLayout

    public static func hittingStandsAlone(visibleKeys: [String]) -> Bool {
        visibleKeys.contains("hitting") && !visibleKeys.contains("lessons")
    }

    public static func isSignOut(_ row: MePage.Row) -> Bool { row.action == "signOut" }
    public static func isDelete(_ row: MePage.Row) -> Bool { row.key == "delete" }

    public init(_ page: MePage) {
        let all = page.groups.flatMap(\.rows)
        profile = all.first { $0.key == "profile" }
        share = all.first { $0.action == "share" }?.share
        var blocks: [Block] = []
        var seen = Set<String>()
        for group in page.groups where group.key != "settings" {
            let rows = group.rows.filter { row in
                !Self.isSignOut(row) && !Self.isDelete(row) && row.action != "share" && row.key != "start"
                    && row.key != "profile" && !SettingsLayout.handled.contains(row.key) && seen.insert(row.key).inserted
            }
            if rows.isEmpty { continue }
            let heading = group.heading ?? (group.key == "family" ? group.title : nil)
            blocks.append(Block(key: group.key, heading: heading, rows: rows))
        }
        self.blocks = blocks
        settings = SettingsLayout(page, placed: seen)
    }

    /// Build-72 Me order: Students · Lessons · Hitting · Money · (rest) — family/progress/settings keep their slots.
    public static func meRowRank(_ key: String) -> Int {
        switch key {
        case "share": -1
        case "players", "students": 0
        case "lessons": 1
        case "hitting": 2
        case "money": 3
        default: 4
        }
    }

    public static let coachingKeys: Set<String> = ["students", "players", "lessons", "hitting"]

    /// Stable row-key order for a Me page: reshuffles ONLY when a coaching row is present,
    /// otherwise returns the server order untouched (family/player/non-provider pages).
    public static func orderedRowKeys(_ keys: [String]) -> [String] {
        guard keys.contains(where: { coachingKeys.contains($0) }) else { return keys }
        return keys.enumerated()
            .sorted { (meRowRank($0.element), $0.offset) < (meRowRank($1.element), $1.offset) }
            .map(\.element)
    }

    public var rootBlocks: [Block] {
        func rank(_ block: Block) -> Int {
            switch block.key {
            case "money": 0
            case "family": 2
            default: 1
            }
        }
        return blocks.enumerated().sorted { rank($0.element) != rank($1.element) ? rank($0.element) < rank($1.element) : $0.offset < $1.offset }.map(\.element)
    }

    public static let helpCenter: [(title: String, text: String)] = [
        ("Bookings", "Find lessons on Calendar. Open a lesson for changes and cancellations."),
        ("Payments", "Find money paid and received in Me → Money."),
    ]

    public static func legalURLs(base: URL) -> [(title: String, url: URL)] {
        [("Terms", base.appending(path: "terms")), ("Privacy", base.appending(path: "privacy"))]
    }
}
