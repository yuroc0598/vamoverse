import Foundation

public struct FindStart: Equatable, Hashable, Sendable {
    public let players: Bool
    public let role: PlayersRole
    public let what: FindWhat
    public let onlyChild: Bool

    public static let coaches = FindStart(players: true, role: .coach)
    public static let camps = FindStart(what: .camp, onlyChild: true)
    public static let groups = FindStart(what: .group)
    public static let partners = FindStart(players: true, role: .player)
    public static let tournaments = FindStart(what: .tournament)

    private static let kinds: [String: FindWhat] = ["private": .privateLesson, "group": .group, "hitting": .hitting, "camp": .camp, "tournament": .tournament]

    public init(players: Bool = false, role: PlayersRole = .all, what: FindWhat = .all, onlyChild: Bool = false) {
        self.players = players
        self.role = role
        self.what = what
        self.onlyChild = onlyChild
    }

    public init?(query: [String: String]) {
        if query["tab"] == "players" {
            self.init(players: true, role: PlayersRole.allCases.first { $0.apiValue == query["role"] } ?? .all)
            return
        }
        let what = query["what"].flatMap { Self.kinds[$0] } ?? .all
        let onlyChild = query["for"] == "child"
        guard what != .all || onlyChild else { return nil }
        self.init(what: what, onlyChild: onlyChild)
    }

    public var path: String {
        if players { return "/find" + AppLink.query(["tab": "players", "role": role.apiValue]) }
        return "/find" + AppLink.query(["what": Self.kinds.first { $0.value == what }?.key, "for": onlyChild ? "child" : nil])
    }
}

extension FindFilters {
    public mutating func pickOnlyChild(_ viewer: FindViewer) {
        if viewer.children.count == 1, let only = viewer.children.first { toggleChild(only.id) } else { forEveryone = viewer.isGuardian }
    }
}
