import Foundation
import Testing
@testable import VamoKit

struct LessonFiltersTests {
    private static func item(_ id: String, kind: String = "private", type: String = "offering", lessonType: String?, startYear: Int?) throws -> LessonItem {
        var object: [String: Any] = ["type": type, "id": id, "title": id, "kind": kind, "kindLabel": "Lesson", "summary": "s", "priceText": "$1", "cancelText": "c"]
        if let lessonType { object["lessonType"] = lessonType } else { object["lessonType"] = NSNull() }
        if let startYear { object["startYear"] = startYear } else { object["startYear"] = NSNull() }
        return try JSONDecoder().decode(LessonItem.self, from: JSONSerialization.data(withJSONObject: object))
    }

    @Test func theWireFieldsDecodeAndAnOlderServerWithoutThemStillDecodes() throws {
        let with = try Self.item("a", lessonType: "group", startYear: 2025)
        #expect(with.lessonType == "group" && with.startYear == 2025)
        let nulls = try Self.item("b", lessonType: nil, startYear: nil)
        #expect(nulls.lessonType == nil && nulls.startYear == nil)
        let old = try JSONDecoder().decode(LessonItem.self, from: Data(#"{"type":"offering","id":"c","title":"c","kind":"private","kindLabel":"Private lesson","summary":"s","priceText":"$1","cancelText":"c"}"#.utf8))
        #expect(old.lessonType == nil && old.startYear == nil)
    }

    @Test func theChipsAreTheR5LabelsInOrderAndTheWireValuesMatchTheServer() {
        #expect(LessonTypeFilter.allCases.map(\.label) == ["All", "Private", "Group", "Camps & events"])
        #expect(LessonTypeFilter.allCases.map(\.rawValue) == ["all", "private", "group", "camps"])
        #expect(LessonFilters.currentGroup == "Current lesson type" && LessonFilters.pastGroup == "Past lesson year")
        #expect(LessonFilters.noCurrent == "No current lessons in this filter." && LessonFilters.noPast == "No past lessons in this year.")
        #expect(LessonYearFilter.all.label == "All" && LessonYearFilter.year(2025).label == "2025")
    }

    @Test func currentFiltersByTheRealTypeAndAllKeepsEveryRowIncludingUnclassifiedOnes() throws {
        let rows = [
            try Self.item("p", lessonType: "private", startYear: 2026),
            try Self.item("g", kind: "semi_private", lessonType: "group", startYear: 2026),
            try Self.item("c", kind: "camp", type: "event", lessonType: "camps", startYear: 2026),
            try Self.item("t", kind: "match", type: "event", lessonType: "camps", startYear: 2026),
            try Self.item("h", kind: "hitting", lessonType: nil, startYear: 2026),
        ]
        #expect(LessonFilters.current(rows, type: .privateLesson).map(\.id) == ["p"])
        #expect(LessonFilters.current(rows, type: .group).map(\.id) == ["g"])
        #expect(LessonFilters.current(rows, type: .camps).map(\.id) == ["c", "t"])
        #expect(LessonFilters.current(rows, type: .all).map(\.id) == ["p", "g", "c", "t", "h"])
        #expect(LessonFilters.current([rows[0]], type: .group).isEmpty, "an empty chip stays empty, never falls back to All")
    }

    @Test func pastYearsAreTheRealStartYearsNewestFirstOnceEachAndAYearFiltersItsRows() throws {
        let rows = [
            try Self.item("x", lessonType: "private", startYear: 2025),
            try Self.item("y", lessonType: "group", startYear: 2026),
            try Self.item("z", lessonType: "camps", startYear: 2025),
            try Self.item("n", lessonType: "private", startYear: nil),
        ]
        #expect(LessonFilters.years(rows) == [2026, 2025])
        #expect(LessonFilters.past(rows, year: .year(2025)).map(\.id) == ["x", "z"])
        #expect(LessonFilters.past(rows, year: .year(2026)).map(\.id) == ["y"])
        #expect(LessonFilters.past(rows, year: .year(2024)).isEmpty)
        #expect(LessonFilters.past(rows, year: .all).map(\.id) == ["x", "y", "z", "n"])
        #expect(LessonFilters.years([]).isEmpty)
    }
}
