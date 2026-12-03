import Foundation
import Testing
@testable import VamoKit

struct StudentOrderTests {
    private func client(_ name: String, id: String? = nil, status: String = "active", upcoming: Int = 0, next: String? = nil, last: String? = nil, omitNext: Bool = false) throws -> Client {
        let nextJSON = omitNext ? "" : #","nextSessionAt":\(next.map { "\"\($0)\"" } ?? "null")"#
        let json = #"{"playerId":"\#(id ?? name)","playerName":"\#(name)","photoUrl":null,"junior":false,"age":null,"upcomingText":null,"contactName":"\#(name)","contactUsername":null,"ratingText":null,"whoText":null,"status":"\#(status)","notes":null,"upcoming":\#(upcoming),"lastSessionAt":\#(last.map { "\"\($0)\"" } ?? "null")\#(nextJSON),"owedCents":0}"#
        return try VamoJSON.decoder().decode(Client.self, from: Data(json.utf8))
    }

    private func names(_ clients: [Client]) -> [String] { StudentOrder.sorted(clients).map(\.playerName) }

    @Test func decodesWithAndWithoutTheNextLessonField() throws {
        #expect(try client("Ana", upcoming: 1, next: "2026-12-05T18:00:00.000Z").nextSessionAt != nil)
        #expect(try client("Ana", upcoming: 1, next: nil).nextSessionAt == nil)
        #expect(try client("Ana", upcoming: 1, omitNext: true).nextSessionAt == nil)
    }

    @Test func soonestNextLessonComesFirst() throws {
        let later = try client("Ana", upcoming: 1, next: "2026-12-09T18:00:00.000Z")
        let sooner = try client("Zed", upcoming: 2, next: "2026-12-04T09:00:00.000Z")
        let middle = try client("Bea", upcoming: 1, next: "2026-12-06T09:00:00.000Z")
        #expect(names([later, sooner, middle]) == ["Zed", "Bea", "Ana"])
    }

    @Test func peopleWithANextLessonPrecedeEveryoneWithOnlyPastLessons() throws {
        let past = try client("Ann", last: "2026-12-01T18:00:00.000Z")
        let upcoming = try client("Zoe", upcoming: 1, next: "2026-12-20T18:00:00.000Z")
        #expect(names([past, upcoming]) == ["Zoe", "Ann"])
    }

    @Test func pastLessonsAreOrderedMostRecentFirstThenNeverPlayedByName() throws {
        let old = try client("Old", last: "2026-10-01T18:00:00.000Z")
        let recent = try client("Recent", last: "2026-11-28T18:00:00.000Z")
        let never2 = try client("Zack")
        let never1 = try client("Abby")
        #expect(names([old, never2, recent, never1]) == ["Recent", "Old", "Abby", "Zack"])
    }

    @Test func ties_breakByNameThenId() throws {
        let when = "2026-12-05T18:00:00.000Z"
        let b = try client("bea", id: "p2", upcoming: 1, next: when)
        let a = try client("Ana", id: "p1", upcoming: 1, next: when)
        let a2 = try client("Ana", id: "p0", upcoming: 1, next: when)
        #expect(StudentOrder.sorted([b, a, a2]).map(\.playerId) == ["p0", "p1", "p2"])
    }

    @Test func archivedStudentsNeverCountAsHavingANextLesson() throws {
        let archived = try client("Arch", status: "archived", upcoming: 3, next: "2026-12-04T09:00:00.000Z", last: "2026-11-01T18:00:00.000Z")
        let active = try client("Zed", upcoming: 1, next: "2026-12-30T09:00:00.000Z")
        #expect(names([archived, active]) == ["Zed", "Arch"])
        #expect(StudentOrder.hasNextLesson(archived) == false)
    }

    @Test func withoutTheNextLessonDateUpcomingStudentsFallBackToNameOrder() throws {
        let zed = try client("Zed", upcoming: 1, omitNext: true)
        let ann = try client("Ann", upcoming: 1, omitNext: true)
        let dated = try client("Mid", upcoming: 1, next: "2026-12-04T09:00:00.000Z")
        #expect(names([zed, ann, dated]) == ["Mid", "Ann", "Zed"])
    }

    @Test func emptyInputStaysEmpty() {
        #expect(StudentOrder.sorted([]).isEmpty)
    }
}
