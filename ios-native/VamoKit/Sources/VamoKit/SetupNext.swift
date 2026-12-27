import Foundation

public struct SetupNext: Equatable, Sendable {
    public let userId: String
    public let parent: Bool
    public let plays: Bool
    public let goals: [String]
    public let kids: [String]

    public static let meetPeople = "Meet people to play with"
    public static let compete = "Compete in tournaments"

    public enum Row: String, CaseIterable, Sendable {
        case coaches, camps, players, tournaments, groups

        public var start: FindStart {
            switch self {
            case .coaches: .coaches
            case .camps: .camps
            case .players: .partners
            case .tournaments: .tournaments
            case .groups: .groups
            }
        }
    }

    public init(userId: String, parent: Bool, plays: Bool, goals: [String], kids: [String]) {
        self.userId = userId
        self.parent = parent
        self.plays = plays
        self.goals = goals
        self.kids = kids.compactMap { $0.split(separator: " ").first.map(String.init) }
    }

    public var rows: [Row] {
        Row.allCases.filter { row in
            switch row {
            case .coaches: parent || plays
            case .camps: parent
            case .players: plays && goals.contains(Self.meetPeople)
            case .tournaments: plays && goals.contains(Self.compete)
            case .groups: plays
            }
        }
    }

    public var campsHint: String {
        let (key, text) = switch kids.count {
        case 0: ("nextCampsHintNone", "See camps.")
        case 1: ("nextCampsHint", "See camps for {kid}.")
        default: ("nextCampsHintMany", "Explore dates and age groups.")
        }
        return Labels.shared.onboardingCopy(key, ["kid": kids.first ?? ""], fallback: text)
    }
}
