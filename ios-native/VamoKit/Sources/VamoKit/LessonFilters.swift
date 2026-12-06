import Foundation

public enum LessonTypeFilter: String, CaseIterable, Identifiable, Sendable {
    case all
    case privateLesson = "private"
    case group
    case camps

    public var id: String { rawValue }

    public var label: String {
        switch self {
        case .all: return "All"
        case .privateLesson: return "Private"
        case .group: return "Group"
        case .camps: return "Camps & events"
        }
    }
}

public enum LessonYearFilter: Hashable, Sendable {
    case all
    case year(Int)

    public var label: String {
        switch self {
        case .all: return LessonFilters.allYears
        case .year(let value): return String(value)
        }
    }
}

public enum LessonFilters {
    public static let currentGroup = "Current lesson type"
    public static let pastGroup = "Past lesson year"
    public static let allYears = "All"
    public static let noCurrent = "No current lessons in this filter."
    public static let noPast = "No past lessons in this year."

    public static func current(_ items: [LessonItem], type: LessonTypeFilter) -> [LessonItem] {
        type == .all ? items : items.filter { $0.lessonType == type.rawValue }
    }

    public static func years(_ past: [LessonItem]) -> [Int] {
        Array(Set(past.compactMap(\.startYear))).sorted(by: >)
    }

    public static func past(_ items: [LessonItem], year: LessonYearFilter) -> [LessonItem] {
        switch year {
        case .all: return items
        case .year(let value): return items.filter { $0.startYear == value }
        }
    }
}
