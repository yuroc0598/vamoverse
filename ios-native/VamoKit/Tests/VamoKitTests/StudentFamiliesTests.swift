import Foundation
import Testing
@testable import VamoKit

struct StudentFamiliesTests {
    private static func client(_ id: String, _ name: String, junior: Bool, age: Int?, contact: String, handle: String?, rating: String?, next: String?, last: String?, owed: Int = 0, contactId: String? = nil, groups: String? = nil, lastEnded: String? = nil, kinds: [String]? = nil) -> Client {
        let nextField = next.map { #","nextSessionAt":"\#($0)""# } ?? #","nextSessionAt":null"#
        let lastField = last.map { #""\#($0)""# } ?? "null"
        let lastEndedField = lastEnded.map { #","lastEndedAt":"\#($0)""# } ?? ""
        let kindsField = kinds.map { #","kinds":[\#( $0.map { "\"\($0)\"" }.joined(separator: ","))]"# } ?? ""
        let json = #"{"playerId":"\#(id)","playerName":"\#(name)","photoUrl":null,"junior":\#(junior),"age":\#(age.map(String.init) ?? "null"),"upcomingText":null,"contactName":"\#(contact)","contactUsername":\#(handle.map { "\"\($0)\"" } ?? "null"),"contactUserId":\#(contactId.map { "\"\($0)\"" } ?? "null"),"ratingText":\#(rating.map { "\"\($0)\"" } ?? "null"),"whoText":null,"groups":\#(groups ?? "null")\#(kindsField),"status":"active","notes":null,"upcoming":1,"lastSessionAt":\#(lastField)\#(lastEndedField)\#(nextField),"owedCents":\#(owed)}"#
        return try! VamoJSON.decoder().decode(Client.self, from: Data(json.utf8))
    }

    private static let roster: [Client] = [
        client("noah", "Noah Kim", junior: true, age: 13, contact: "Dave Kim", handle: "dave", rating: "UTR 4.5", next: "2026-12-02T00:30:00.000Z", last: "2026-11-28T20:00:00.000Z", owed: 9000, contactId: "usr_dave", groups: #"[{"offeringId":"jd","title":"Junior Dev","kind":"group"}]"#),
        client("leo", "Leo Kim", junior: true, age: 9, contact: "Dave Kim", handle: "dave", rating: "Beginner", next: "2026-12-04T03:00:00.000Z", last: "2026-11-29T20:00:00.000Z", contactId: "usr_dave", groups: #"[{"offeringId":"jd","title":"Junior Dev","kind":"group"}]"#),
        client("ethan", "Ethan Ito", junior: true, age: 12, contact: "Ken Ito", handle: "ken", rating: "UTR 4.2", next: "2026-12-02T00:30:00.000Z", last: "2026-11-26T20:00:00.000Z", contactId: "usr_ken"),
        client("ben", "Ben Ito", junior: true, age: 7, contact: "Ken Ito", handle: "ken", rating: "Beginner", next: "2026-12-06T17:00:00.000Z", last: "2026-11-29T20:00:00.000Z", contactId: "usr_ken"),
        client("ava", "Ava Patel", junior: true, age: 11, contact: "Priya Patel", handle: "priya", rating: "UTR 3.8", next: "2026-12-02T00:30:00.000Z", last: "2026-11-26T20:00:00.000Z", contactId: "usr_priya"),
        client("maya", "Maya Chen", junior: false, age: nil, contact: "Maya Chen", handle: nil, rating: "NTRP 3.5", next: nil, last: "2026-11-23T20:00:00.000Z")
    ]

    private static let businessNow = VamoJSON.parseDate("2026-12-01T00:00:00.000Z")!

    @Test func siblingsShareOneFamilyHeaderAndALoneStudentHasNone() {
        let groups = StudentFamilies.groups(Self.roster, now: Self.businessNow)
        let headers = groups.compactMap(\.header)
        #expect(Set(headers) == ["Kim family · Noah 13, Leo 9 · parent Dave", "Ito family · Ethan 12, Ben 7 · parent Ken"] && headers.count == 2)
        #expect(groups.map(\.clients.count).reduce(0, +) == 6)
        #expect(groups.first { $0.clients.first?.playerId == "ava" }?.header == nil && groups.first { $0.clients.first?.playerId == "maya" }?.header == nil)
        #expect(groups.first { $0.clients.contains { $0.playerId == "noah" } }?.clients.map(\.playerId) == ["noah", "leo"], "members keep the next-lesson order")
    }

    @Test func familiesJoinOnlyOnTheStableContactIdNeverOnNameOrHandle() {
        let a = Self.client("a1", "Sam Lee", junior: true, age: 10, contact: "Chris Lee", handle: "chris", rating: nil, next: nil, last: nil, contactId: "usr_1")
        let b = Self.client("b1", "Pat Lee", junior: true, age: 8, contact: "Chris Lee", handle: "chris", rating: nil, next: nil, last: nil, contactId: "usr_2")
        #expect(StudentFamilies.groups([a, b], now: Self.businessNow).count == 2 && StudentFamilies.groups([a, b], now: Self.businessNow).allSatisfy { $0.header == nil }, "two unrelated guardians with the same display name and handle are not one family")
        let sibling = Self.client("a2", "Kit Lee", junior: true, age: 6, contact: "Chris Lee", handle: "other", rating: nil, next: nil, last: nil, contactId: "usr_1")
        let joined = StudentFamilies.groups([a, sibling], now: Self.businessNow)
        #expect(joined.count == 1 && joined[0].header == "Lee family · Kit 6, Sam 10 · parent Chris", "the same confirmed id joins siblings even when the handle differs")
        let noIdA = Self.client("c1", "Ann Fox", junior: true, age: 9, contact: "Bo Fox", handle: "bo", rating: nil, next: nil, last: nil)
        let noIdB = Self.client("c2", "Al Fox", junior: true, age: 7, contact: "Bo Fox", handle: "bo", rating: nil, next: nil, last: nil)
        #expect(StudentFamilies.groups([noIdA, noIdB], now: Self.businessNow).count == 2, "rows without a stable id stay ungrouped")
        #expect(StudentFamilies.key(noIdA).hasPrefix("solo:") && StudentFamilies.key(a) == "family:usr_1")
    }

    @Test func theFiltersSelectAllAndSearchStillNarrows() {
        #expect(StudentFamilies.Filter.allCases.map(\.label) == ["All", "Not back in 30+ days"])
        #expect(StudentFamilies.shown(Self.roster, filter: .all, query: "ito", now: Self.businessNow).flatMap(\.clients).map(\.playerId).sorted() == ["ben", "ethan"])
        #expect(StudentFamilies.shown(Self.roster, filter: .all, query: "", now: Self.businessNow).flatMap(\.clients).count == 6)
    }

    @Test func theGroupChipsListEachGroupOnceAndFilterToMembers() {
        #expect(StudentFamilies.groupChips(Self.roster, now: Self.businessNow).map(\.id) == ["jd"])
        #expect(StudentFamilies.groupChips(Self.roster, now: Self.businessNow).map(\.title) == ["Junior Dev"])
        #expect(StudentFamilies.shown(Self.roster, filter: .all, groupId: "jd", query: "", now: Self.businessNow).flatMap(\.clients).map(\.playerId).sorted() == ["leo", "noah"])
        #expect(StudentFamilies.shown(Self.roster, filter: .all, groupId: "nope", query: "", now: Self.businessNow).isEmpty)
        #expect(Self.roster.first { $0.playerId == "maya" }?.groups == nil, "rows without the key decode to no groups")
    }

    @Test func theKindChipsListOnlyOfferedTypesInOrderAndFilterToMembers() {
        let roster = [
            Self.client("p1", "Pam Ann", junior: false, age: nil, contact: "Pam Ann", handle: nil, rating: nil, next: nil, last: nil, kinds: ["private"]),
            Self.client("g1", "Gus Ann", junior: false, age: nil, contact: "Gus Ann", handle: nil, rating: nil, next: nil, last: nil, kinds: ["group", "camp"]),
            Self.client("n1", "Ned Ann", junior: false, age: nil, contact: "Ned Ann", handle: nil, rating: nil, next: nil, last: nil)
        ]
        #expect(StudentFamilies.offeredKinds(roster) == ["private", "group", "camp"], "union in kind order, unoffered hitting hidden")
        #expect(StudentFamilies.kindLabel("private") == "Private" && StudentFamilies.kindLabel("group") == "Groups" && StudentFamilies.kindLabel("camp") == "Camps" && StudentFamilies.kindLabel("hitting") == "Hitting")
        #expect(StudentFamilies.shown(roster, filter: .all, query: "", kind: "private", now: Self.businessNow).flatMap(\.clients).map(\.playerId) == ["p1"])
        #expect(StudentFamilies.shown(roster, filter: .all, query: "", kind: "camp", now: Self.businessNow).flatMap(\.clients).map(\.playerId) == ["g1"])
        #expect(StudentFamilies.shown(roster, filter: .all, query: "", kind: "hitting", now: Self.businessNow).isEmpty)
        #expect(StudentFamilies.shown(roster, filter: .all, query: "", kind: nil, now: Self.businessNow).flatMap(\.clients).count == 3)
        #expect(roster.first { $0.playerId == "n1" }?.kinds == nil, "rows without the key decode to no kinds")
    }

    @Test func aFamilyOfOneKeepsNoHeaderEvenWhenTheQueryLeavesOneSibling() {
        let one = StudentFamilies.shown(Self.roster, filter: .all, query: "noah", now: Self.businessNow)
        #expect(one.count == 1 && one[0].header == nil)
    }

    @Test func theTwoFactLinesAreProfileThenNextAndLast() {
        let noah = Self.roster[0]
        #expect(StudentFamilies.profileLine(noah) == "13 · UTR 4.5" && StudentFamilies.profileLine(Self.roster[5]) == "NTRP 3.5")
        #expect(StudentFamilies.scheduleLine(noah, timeZone: "America/Los_Angeles", now: Self.businessNow) == "Next: Tue Dec 1, 4:30 PM")
        #expect(StudentFamilies.scheduleLine(Self.roster[5], timeZone: "America/Los_Angeles", now: Self.businessNow) == "Last lesson: Nov 23")
        #expect(StudentFamilies.scheduleLine(Self.roster[5], timeZone: "America/Los_Angeles", hitting: true, now: Self.businessNow) == "Last session: Nov 23")
    }

    @Test func theRosterSubtitleShowsNextAndLastWithNoneYetFallbacks() {
        let tz = "America/Los_Angeles"
        let now = Self.businessNow
        let ken = Self.client("ken", "Ken Ito", junior: false, age: nil, contact: "Ken Ito", handle: nil, rating: nil, next: "2026-12-10T02:00:00.000Z", last: "2026-11-20T20:00:00.000Z", lastEnded: "2026-11-26T04:00:00.000Z")
        #expect(ken.lastEndedAt != nil, "the server field decodes when present")
        #expect(StudentFamilies.scheduleLine(ken, timeZone: tz, now: now) == "Next: Wed Dec 9, 6:00 PM", "lastEndedAt wins over lastSessionAt")
        let sarah = Self.client("sarah", "Sarah Lin", junior: false, age: nil, contact: "Sarah Lin", handle: nil, rating: nil, next: "2026-12-10T02:00:00.000Z", last: nil)
        #expect(sarah.lastEndedAt == nil, "the field tolerates an absent key")
        #expect(StudentFamilies.scheduleLine(sarah, timeZone: tz, now: now) == "Next: Wed Dec 9, 6:00 PM")
        let quinn = Self.client("quinn", "Quinn Park", junior: false, age: nil, contact: "Quinn Park", handle: nil, rating: nil, next: "2026-12-11T02:00:00.000Z", last: nil)
        let robin = Self.client("robin", "Robin Diaz", junior: false, age: nil, contact: "Robin Diaz", handle: nil, rating: nil, next: "2026-12-11T02:00:00.000Z", last: nil)
        #expect(StudentFamilies.scheduleLine(quinn, timeZone: tz, now: now) == "Next: Thu Dec 10, 6:00 PM")
        #expect(StudentFamilies.scheduleLine(robin, timeZone: tz, now: now) == "Next: Thu Dec 10, 6:00 PM")
        let nobody = Self.client("pat", "Pat Fox", junior: false, age: nil, contact: "Pat Fox", handle: nil, rating: nil, next: nil, last: nil)
        #expect(StudentFamilies.scheduleLine(nobody, timeZone: tz, now: now) == nil)
        #expect(StudentFact.text(ken, timeZone: tz, now: now) == "Next: Wed Dec 9, 6:00 PM")
    }

    @Test func theImportCountLineReadsReadyRepeatedAlreadyAndMissing() throws {
        #expect(ImportCountLine.line(ready: 1, repeated: 1, already: 0, missing: 1) == "1 ready · 1 repeated · 1 missing a name, or a valid number or email")
        #expect(ImportCountLine.line(ready: 0, repeated: 0, already: 1, missing: 0) == "0 ready · 1 already invited")
        #expect(ImportCountLine.line(ready: 3, repeated: 0, already: 0, missing: 0) == "3 ready")
        #expect(ImportCountLine.saveLabel(ready: 3) == "Save 3 invites" && ImportCountLine.saveLabel(ready: 1) == "Save 1 invite" && ImportCountLine.saveLabel(ready: 0) == "Save invites")
        #expect(ImportCountLine.savedToast(added: 3) == "Saved 3 invites. Send them when you’re ready.")
        #expect(ImportCountLine.savedToast(added: 1) == "Saved 1 invite. Send them when you’re ready.")
        let preview = try VamoJSON.decoder().decode(ImportPreview.self, from: Data(#"{"rows":[{"name":"Kate","email":null,"phone":"1"},{"name":"Kate","email":null,"phone":"1"}],"skipped":["no-number"],"ready":1,"repeated":1,"already":0}"#.utf8))
        #expect(preview.ready == 1 && preview.rows.count == 2)
        #expect(ImportCountLine.line(ready: preview.ready, repeated: preview.repeated, already: preview.already, missing: preview.skipped.count) == "1 ready · 1 repeated · 1 missing a name, or a valid number or email")
    }

    @Test func lapsedMeansNoUpcomingAndALastSessionOlderThan30Days() {
        let now = ISO8601DateFormatter().date(from: "2026-11-30T00:00:00Z")!
        let olivia = Self.client("olivia", "Olivia Martinez", junior: false, age: 29, contact: "Olivia Martinez", handle: nil, rating: "NTRP 3.5", next: nil, last: "2026-10-14T18:00:00.000Z")
        #expect(StudentFamilies.isLapsed(olivia, now: now), "47 days since the last lesson with nothing upcoming")
        #expect(!StudentFamilies.isLapsed(Self.roster[5], now: now), "Maya's last lesson was 7 days ago")
        #expect(!StudentFamilies.isLapsed(Self.roster[0], now: now), "Noah has a next lesson")
        let never = Self.client("new", "New Kid", junior: true, age: 8, contact: "Ann Fox", handle: nil, rating: nil, next: nil, last: nil)
        #expect(!StudentFamilies.isLapsed(never, now: now), "no last session means not lapsed")
        #expect(StudentFamilies.scheduleLine(olivia, timeZone: "America/Los_Angeles", now: now) == "Last lesson: Oct 14")
        #expect(StudentFamilies.shown(Self.roster + [olivia], filter: .lapsed, query: "", now: now).flatMap(\.clients).map(\.playerId) == ["olivia"])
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
        for token in ["if (item.lessonType ?? item.kind) == \"private\", let name = session.account?.displayName {", "Avatar(name: name, photoUrl: nil, size: 32)", "} else {", "HStack(alignment: .top, spacing: 8) {"] {
            #expect(screen.contains(token), "\(token)")
        }
    }

    @Test(.enabled(if: !((try? String(contentsOf: StudentFamiliesTests.directory.appendingPathComponent("CrewScreen.swift"), encoding: .utf8)) ?? "").isEmpty)) func theStudentsScreenUsesTheGroupsFiltersAndTwoLines() {
        let screen = (try? String(contentsOf: Self.directory.appendingPathComponent("CrewScreen.swift"), encoding: .utf8)) ?? ""
        for token in ["let groups = StudentFamilies.shown(data.clients, filter: filter, groupId: groupId, query: search, kind: kindFilter)", "chip(\"All\", id: \"students.filter.all\"", "chip(StudentFamilies.kindLabel(kind), id: \"students.filter.\\(kind)\"", "let kinds = StudentFamilies.offeredKinds(data.clients)", ".accessibilityIdentifier(\"students.more\")", "} header: { SageCopy {\n                        if let header = group.header {", ".accessibilityIdentifier(\"students.family\")", "StudentFamilies.scheduleLine(client, timeZone: timeZone, hitting: hitting) ?? StudentFact.text(client, timeZone: timeZone)"] {
            #expect(screen.contains(token), "\(token)")
        }
        #expect(screen.contains("Text(header).font(.subheadline.weight(.bold))"), "frame 34 family headers read bold, not section-caption gray")
        #expect(!screen.contains("students.filter.notPaid") && !screen.contains("Not paid"), "no Not paid chip anywhere on Students")
    }
}
