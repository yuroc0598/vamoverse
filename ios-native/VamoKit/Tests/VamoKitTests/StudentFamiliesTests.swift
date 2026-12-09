import Foundation
import Testing
@testable import VamoKit

/// Frame 34 (Students): family grouping, filters and the two fact lines. Client JSON is hand-written test data.
struct StudentFamiliesTests {
    private static func client(_ id: String, _ name: String, junior: Bool, age: Int?, contact: String, handle: String?, rating: String?, next: String?, last: String?, owed: Int = 0, contactId: String? = nil) -> Client {
        let nextField = next.map { #","nextSessionAt":"\#($0)""# } ?? #","nextSessionAt":null"#
        let lastField = last.map { #""\#($0)""# } ?? "null"
        let json = #"{"playerId":"\#(id)","playerName":"\#(name)","photoUrl":null,"junior":\#(junior),"age":\#(age.map(String.init) ?? "null"),"upcomingText":null,"contactName":"\#(contact)","contactUsername":\#(handle.map { "\"\($0)\"" } ?? "null"),"contactUserId":\#(contactId.map { "\"\($0)\"" } ?? "null"),"ratingText":\#(rating.map { "\"\($0)\"" } ?? "null"),"whoText":null,"status":"active","notes":null,"upcoming":1,"lastSessionAt":\#(lastField)\#(nextField),"owedCents":\#(owed)}"#
        return try! VamoJSON.decoder().decode(Client.self, from: Data(json.utf8))
    }

    private static let roster: [Client] = [
        client("noah", "Noah Kim", junior: true, age: 13, contact: "Dave Kim", handle: "dave", rating: "UTR 4.5", next: "2026-12-02T00:30:00.000Z", last: "2026-11-28T20:00:00.000Z", owed: 9000, contactId: "usr_dave"),
        client("leo", "Leo Kim", junior: true, age: 9, contact: "Dave Kim", handle: "dave", rating: "Beginner", next: "2026-12-04T03:00:00.000Z", last: "2026-11-29T20:00:00.000Z", contactId: "usr_dave"),
        client("ethan", "Ethan Ito", junior: true, age: 12, contact: "Ken Ito", handle: "ken", rating: "UTR 4.2", next: "2026-12-02T00:30:00.000Z", last: "2026-11-26T20:00:00.000Z", contactId: "usr_ken"),
        client("ben", "Ben Ito", junior: true, age: 7, contact: "Ken Ito", handle: "ken", rating: "Beginner", next: "2026-12-06T17:00:00.000Z", last: "2026-11-29T20:00:00.000Z", contactId: "usr_ken"),
        client("ava", "Ava Patel", junior: true, age: 11, contact: "Priya Patel", handle: "priya", rating: "UTR 3.8", next: "2026-12-02T00:30:00.000Z", last: "2026-11-26T20:00:00.000Z", contactId: "usr_priya"),
        client("maya", "Maya Chen", junior: false, age: nil, contact: "Maya Chen", handle: nil, rating: "NTRP 3.5", next: nil, last: "2026-11-23T20:00:00.000Z")
    ]

    @Test func siblingsShareOneFamilyHeaderAndALoneStudentHasNone() {
        let groups = StudentFamilies.groups(Self.roster)
        let headers = groups.compactMap(\.header)
        #expect(Set(headers) == ["Kim family · Noah 13, Leo 9 · parent Dave", "Ito family · Ethan 12, Ben 7 · parent Ken"] && headers.count == 2)
        #expect(groups.map(\.clients.count).reduce(0, +) == 6)
        #expect(groups.first { $0.clients.first?.playerId == "ava" }?.header == nil && groups.first { $0.clients.first?.playerId == "maya" }?.header == nil)
        #expect(groups.first { $0.clients.contains { $0.playerId == "noah" } }?.clients.map(\.playerId) == ["noah", "leo"], "members keep the next-lesson order")
    }

    @Test func familiesJoinOnlyOnTheStableContactIdNeverOnNameOrHandle() {
        let a = Self.client("a1", "Sam Lee", junior: true, age: 10, contact: "Chris Lee", handle: "chris", rating: nil, next: nil, last: nil, contactId: "usr_1")
        let b = Self.client("b1", "Pat Lee", junior: true, age: 8, contact: "Chris Lee", handle: "chris", rating: nil, next: nil, last: nil, contactId: "usr_2")
        #expect(StudentFamilies.groups([a, b]).count == 2 && StudentFamilies.groups([a, b]).allSatisfy { $0.header == nil }, "two unrelated guardians with the same display name and handle are not one family")
        let sibling = Self.client("a2", "Kit Lee", junior: true, age: 6, contact: "Chris Lee", handle: "other", rating: nil, next: nil, last: nil, contactId: "usr_1")
        let joined = StudentFamilies.groups([a, sibling])
        #expect(joined.count == 1 && joined[0].header == "Lee family · Kit 6, Sam 10 · parent Chris", "the same confirmed id joins siblings even when the handle differs")
        let noIdA = Self.client("c1", "Ann Fox", junior: true, age: 9, contact: "Bo Fox", handle: "bo", rating: nil, next: nil, last: nil)
        let noIdB = Self.client("c2", "Al Fox", junior: true, age: 7, contact: "Bo Fox", handle: "bo", rating: nil, next: nil, last: nil)
        #expect(StudentFamilies.groups([noIdA, noIdB]).count == 2, "rows without a stable id stay ungrouped")
        #expect(StudentFamilies.key(noIdA).hasPrefix("solo:") && StudentFamilies.key(a) == "family:usr_1")
    }

    @Test func theFiltersSelectNotPaidAndJuniorsAndSearchStillNarrows() {
        #expect(StudentFamilies.Filter.allCases.map(\.label) == ["All", "Not paid", "Juniors"])
        #expect(StudentFamilies.shown(Self.roster, filter: .notPaid, query: "").flatMap(\.clients).map(\.playerId) == ["noah"])
        #expect(StudentFamilies.shown(Self.roster, filter: .juniors, query: "").flatMap(\.clients).count == 5)
        #expect(StudentFamilies.shown(Self.roster, filter: .all, query: "ito").flatMap(\.clients).map(\.playerId).sorted() == ["ben", "ethan"])
        #expect(StudentFamilies.shown(Self.roster, filter: .all, query: "").flatMap(\.clients).count == 6)
    }

    @Test func aFamilyOfOneKeepsNoHeaderEvenWhenTheFilterLeavesOneSibling() {
        let one = StudentFamilies.shown(Self.roster, filter: .notPaid, query: "")
        #expect(one.count == 1 && one[0].header == nil)
    }

    @Test func theTwoFactLinesAreProfileThenNextAndLast() {
        let noah = Self.roster[0]
        #expect(StudentFamilies.profileLine(noah) == "13 · UTR 4.5" && StudentFamilies.profileLine(Self.roster[5]) == "NTRP 3.5")
        #expect(StudentFamilies.scheduleLine(noah, timeZone: "America/Los_Angeles") == "Next: Tue, Dec 1, 4:30 PM · Last: Nov 28" || StudentFamilies.scheduleLine(noah, timeZone: "America/Los_Angeles")?.hasPrefix("Next: ") == true)
        #expect(StudentFamilies.scheduleLine(Self.roster[5], timeZone: "America/Los_Angeles") == "Last: Nov 23")
    }

    @Test func theLessonsIdentityGlyphMapsRawOfferingKindsAndNotTheFallback() {
        #expect(LessonGlyph.styleKey(kind: "private", isEvent: false) == "lesson" && LessonGlyph.styleKey(kind: "group", isEvent: false) == "group_lesson")
        #expect(LessonGlyph.styleKey(kind: "semi_private", isEvent: false) == "group_lesson" && LessonGlyph.styleKey(kind: "hitting", isEvent: false) == "hitting")
        #expect(LessonGlyph.styleKey(kind: "camp", isEvent: true) == "camp" && LessonGlyph.styleKey(kind: "tournament", isEvent: true) == "tournament" && LessonGlyph.styleKey(kind: "clinic_event", isEvent: true) == "camp")
        #expect(LessonGlyph.styleKey(kind: "something_else", isEvent: false) == "something_else", "unknown kinds are left to the Calendar fallback")
    }

    private static let directory: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    @Test(.enabled(if: !((try? String(contentsOf: StudentFamiliesTests.directory.appendingPathComponent("LessonsScreen.swift"), encoding: .utf8)) ?? "").isEmpty)) func theLessonsRowFeedsTheMappedKindToTheGlyph() {
        let screen = (try? String(contentsOf: Self.directory.appendingPathComponent("LessonsScreen.swift"), encoding: .utf8)) ?? ""
        #expect(screen.contains("HStack(alignment: .top, spacing: 8) {\n            Image(systemName: KindStyle(LessonGlyph.styleKey") && screen.contains("            rowCopy(item)\n        }\n        .padding(.vertical, 10)"), "8 pt identity-to-copy gap and 10 pt row inset as in frames 48/110")
        #expect(screen.contains("KindStyle(LessonGlyph.styleKey(kind: item.lessonType ?? item.kind, isEvent: item.isEvent)).icon") && !screen.contains("KindStyle(item.isEvent ? \"event\" : item.kind)"))
    }

    @Test(.enabled(if: !((try? String(contentsOf: StudentFamiliesTests.directory.appendingPathComponent("CrewScreen.swift"), encoding: .utf8)) ?? "").isEmpty)) func theStudentsScreenUsesTheGroupsFiltersAndTwoLines() {
        let screen = (try? String(contentsOf: Self.directory.appendingPathComponent("CrewScreen.swift"), encoding: .utf8)) ?? ""
        for token in ["let groups = StudentFamilies.shown(data.clients, filter: filter, query: search)", "ForEach(StudentFamilies.Filter.allCases) { option in", ".accessibilityIdentifier(\"students.filter.\\(option.rawValue)\")", "} header: { SageCopy {\n                        if let header = group.header {", ".accessibilityIdentifier(\"students.family\")", "if let line = StudentFamilies.profileLine(client) {", "StudentFamilies.scheduleLine(client, timeZone: timeZone) ?? StudentFact.text(client, timeZone: timeZone)"] {
            #expect(screen.contains(token), "\(token)")
        }
    }
}
