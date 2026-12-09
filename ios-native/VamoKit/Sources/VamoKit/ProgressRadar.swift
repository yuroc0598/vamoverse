import Foundation

public struct ProgressInput: Encodable, Sendable, Equatable {
    public let playerId: String
    public init(playerId: String) { self.playerId = playerId }
}

public struct ProgressSetLevelInput: Encodable, Sendable, Equatable {
    public let playerId: String
    public let skill: String
    public let tier: Int
    public init(playerId: String, skill: String, tier: Int) { self.playerId = playerId; self.skill = skill; self.tier = tier }
}

/// `progress.get` / `progress.setLevel` (existing server commands; the same Progress shape lessons.past carries as `levels`).
public struct PlayerProgress: Decodable, Sendable, Equatable {
    public struct Axis: Decodable, Sendable, Equatable, Identifiable {
        public let skill: String
        public let label: String
        public let tier: Int?
        public let tierLabel: String
        public let setByText: String?
        public let lessons: Int
        public let lessonsText: String
        public var id: String { skill }

        public init(skill: String, label: String, tier: Int?, tierLabel: String, setByText: String? = nil, lessons: Int, lessonsText: String) {
            self.skill = skill; self.label = label; self.tier = tier; self.tierLabel = tierLabel; self.setByText = setByText; self.lessons = lessons; self.lessonsText = lessonsText
        }
    }

    public struct Tier: Decodable, Sendable, Equatable, Identifiable {
        public let tier: Int
        public let label: String
        public var id: Int { tier }
    }

    public let title: String?
    public let axes: [Axis]
    public let tiers: [Tier]
    public let canSetLevel: Bool
}

extension Command where Input == ProgressInput, Output == PlayerProgress {
    public static var progressGet: Self { .init("progress.get") }
}

extension Command where Input == ProgressSetLevelInput, Output == PlayerProgress {
    public static var progressSetLevel: Self { .init("progress.setLevel") }
}

public enum ProgressRadar {
    public static let sectionTitle = "PROGRESS"
    public static let setLevelsTitle = "Set levels"
    public static let rings = 5

    /// The unit-circle point of axis `index` of `count`, starting at the top and going clockwise, at `fraction` of the radius.
    public static func point(index: Int, count: Int, fraction: Double, radius: Double, centerX: Double, centerY: Double) -> (x: Double, y: Double) {
        let angle = -Double.pi / 2 + 2 * Double.pi * Double(index) / Double(max(count, 1))
        return (centerX + cos(angle) * radius * fraction, centerY + sin(angle) * radius * fraction)
    }

    /// Fraction of the radius for a tier (1...5 over the five rings); an unset skill sits at the center.
    public static func fraction(tier: Int?) -> Double {
        guard let tier else { return 0 }
        return Double(min(max(tier, 0), rings)) / Double(rings)
    }

    public static func fractions(_ axes: [PlayerProgress.Axis]) -> [Double] { axes.map { fraction(tier: $0.tier) } }

    /// "Forehand 4" style heading and the lesson count line under it.
    public static func heading(_ axis: PlayerProgress.Axis) -> String { axis.tier.map { "\(axis.label) \($0)" } ?? axis.label }

    public static func accessibilitySummary(_ axes: [PlayerProgress.Axis]) -> String {
        axes.map { axis in "\(axis.label), \(axis.tier.map { "level \($0)" } ?? "no level yet"), \(axis.lessonsText)" }.joined(separator: "; ")
    }

    public static func hasAnyLevel(_ axes: [PlayerProgress.Axis]) -> Bool { axes.contains { $0.tier != nil || $0.lessons > 0 } }

    public static func replacing(_ progress: PlayerProgress, with updated: PlayerProgress) -> PlayerProgress { updated }
}
