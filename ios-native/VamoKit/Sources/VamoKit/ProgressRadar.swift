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
    public let strongest: String?
    public let needsWork: String?
}

extension Call where Input == ProgressInput, Output == PlayerProgress { public static var getProgress: Self { .init(.getProgress) } }

extension Call where Input == ProgressSetLevelInput, Output == PlayerProgress { public static var setProgressLevel: Self { .init(.setProgressLevel) } }

public enum ProgressRadar {
    public static let sectionTitle = "PROGRESS"
    public static let setLevelsTitle = "Set levels"
    public static let rings = 5

    public static func point(index: Int, count: Int, fraction: Double, radius: Double, centerX: Double, centerY: Double) -> (x: Double, y: Double) {
        let angle = -Double.pi / 2 + 2 * Double.pi * Double(index) / Double(max(count, 1))
        return (centerX + cos(angle) * radius * fraction, centerY + sin(angle) * radius * fraction)
    }

    public static func fraction(tier: Int?) -> Double {
        guard let tier else { return 0 }
        return Double(min(max(tier, 0), rings)) / Double(rings)
    }

    public static func fractions(_ axes: [PlayerProgress.Axis]) -> [Double] { axes.map { fraction(tier: $0.tier) } }

    public static func heading(_ axis: PlayerProgress.Axis) -> String { axis.tier.map { "\(axis.label) \($0)" } ?? axis.label }

    public static func lessonsLine(_ axis: PlayerProgress.Axis, hitting: Bool = false) -> String? {
        guard axis.lessons > 0 else { return nil }
        if hitting { return axis.lessons == 1 ? "1 session" : "\(axis.lessons) sessions" }
        return axis.lessons == 1 ? "1 lesson" : "\(axis.lessons) lessons"
    }

    public static func accessibilitySummary(_ axes: [PlayerProgress.Axis], hitting: Bool = false) -> String {
        axes.map { axis in "\(axis.label), \(axis.tier.map { "level \($0)" } ?? "no level yet"), \(lessonsLine(axis, hitting: hitting) ?? (hitting ? "No sessions yet" : "No lessons yet"))" }.joined(separator: "; ")
    }

    public static func hasAnyLevel(_ axes: [PlayerProgress.Axis]) -> Bool { axes.contains { $0.tier != nil || $0.lessons > 0 } }

    public static func summary(axes: [PlayerProgress.Axis]) -> (strong: PlayerProgress.Axis, weak: PlayerProgress.Axis)? {
        let tiered = axes.filter { $0.tier != nil }
        guard let maxTier = tiered.map({ $0.tier ?? 0 }).max(),
              let minTier = tiered.map({ $0.tier ?? 0 }).min(),
              maxTier != minTier,
              let strong = tiered.first(where: { ($0.tier ?? 0) == maxTier }),
              let weak = tiered.last(where: { ($0.tier ?? 0) == minTier }) else { return nil }
        return (strong, weak)
    }

    public static func showsProgress(axes: [PlayerProgress.Axis], hasHistory: Bool, hasComingUp: Bool) -> Bool {
        hasAnyLevel(axes) || hasHistory || hasComingUp
    }

    public static func replacing(_ progress: PlayerProgress, with updated: PlayerProgress) -> PlayerProgress { updated }
}
