import Foundation
import Testing
@testable import VamoKit

struct StudentOrderTests {
    enum Next { case absent, null, at(String) }

    private func client(_ name: String, id: String? = nil, status: String = "active", upcoming: Int = 0, next: Next = .absent, last: String? = nil) throws -> Client {
        let nextJSON: String
        switch next {
        case .absent: nextJSON = ""
        case .null: nextJSON = #","nextSessionAt":null"#
        case .at(let when): nextJSON = #","nextSessionAt":"\#(when)""#
        }
        let lastJSON = last.map { "\"\($0)\"" } ?? "null"
        let json = #"{"playerId":"\#(id ?? name)","playerName":"\#(name)","photoUrl":null,"junior":false,"age":null,"upcomingText":null,"contactName":"\#(name)","contactUsername":null,"ratingText":null,"whoText":null,"status":"\#(status)","notes":null,"upcoming":\#(upcoming),"lastSessionAt":\#(lastJSON)\#(nextJSON),"owedCents":0}"#
        return try VamoJSON.decoder().decode(Client.self, from: Data(json.utf8))
    }

    private static let businessNow = VamoJSON.parseDate("2026-12-01T00:00:00.000Z")!

    private func names(_ clients: [Client]) -> [String] { StudentOrder.sorted(clients, now: Self.businessNow).map(\.playerName) }

    @Test func aPresentDateAnExplicitNullAndAMissingKeyDecodeDifferently() throws {
        #expect(try client("Ana", upcoming: 1, next: .at("2026-12-05T18:00:00.000Z")).nextSession == .at(Date(timeIntervalSince1970: 1_796_493_600)))
        #expect(try client("Ana", upcoming: 1, next: .null).nextSession == .noUpcoming)
        #expect(try client("Ana", upcoming: 1, next: .absent).nextSession == .notSent)
    }

    @Test func theEarliestFutureStartComesFirstEvenWhenNamesRunTheOtherWay() throws {
        let latest = try client("Ann", upcoming: 1, next: .at("2026-12-09T18:00:00.000Z"))
        let soonest = try client("Zed", upcoming: 2, next: .at("2026-12-04T09:00:00.000Z"))
        let middle = try client("Mia", upcoming: 1, next: .at("2026-12-06T09:00:00.000Z"))
        #expect(names([latest, soonest, middle]) == ["Zed", "Mia", "Ann"])
        #expect(names([soonest, middle, latest]) == ["Zed", "Mia", "Ann"])
    }

    @Test func aTournamentOnlyStudentWithAnExplicitNullSortsWithThePastDespiteTheUpcomingCount() throws {
        let tournamentOnly = try client("Aaron", upcoming: 1, next: .null, last: "2026-10-01T18:00:00.000Z")
        let lesson = try client("Zoe", upcoming: 1, next: .at("2026-12-20T18:00:00.000Z"))
        let recent = try client("Mia", next: .null, last: "2026-11-28T18:00:00.000Z")
        #expect(names([tournamentOnly, lesson, recent]) == ["Zoe", "Mia", "Aaron"])
        #expect(StudentOrder.hasNextLesson(tournamentOnly, now: Self.businessNow) == false)
    }

    @Test func aTournamentOnlyStudentWhoNeverPlayedSortsAfterEveryoneWithAPastLesson() throws {
        let tournamentOnly = try client("Aaron", upcoming: 1, next: .null)
        let played = try client("Zed", next: .null, last: "2026-09-01T18:00:00.000Z")
        #expect(names([tournamentOnly, played]) == ["Zed", "Aaron"])
    }

    @Test func aMissingKeyFallsBackToTheLegacyCountOnly() throws {
        let legacyUpcoming = try client("Zed", upcoming: 2, next: .absent)
        let legacyPast = try client("Ann", upcoming: 0, next: .absent, last: "2026-11-01T18:00:00.000Z")
        #expect(names([legacyPast, legacyUpcoming]) == ["Zed", "Ann"])
        #expect(StudentOrder.hasNextLesson(legacyUpcoming, now: Self.businessNow))
        #expect(StudentOrder.hasNextLesson(legacyPast, now: Self.businessNow) == false)
    }

    @Test func datedStudentsPrecedeLegacyOnesAndLegacyOnesKeepNameOrder() throws {
        let zed = try client("Zed", upcoming: 1, next: .absent)
        let ann = try client("Ann", upcoming: 1, next: .absent)
        let dated = try client("Mid", upcoming: 1, next: .at("2026-12-04T09:00:00.000Z"))
        #expect(names([zed, ann, dated]) == ["Mid", "Ann", "Zed"])
    }

    @Test func peopleWithANextLessonPrecedeEveryoneWithOnlyPastLessons() throws {
        let past = try client("Ann", next: .null, last: "2026-12-01T18:00:00.000Z")
        let upcoming = try client("Zoe", upcoming: 1, next: .at("2026-12-20T18:00:00.000Z"))
        #expect(names([past, upcoming]) == ["Zoe", "Ann"])
    }

    @Test func pastLessonsAreOrderedMostRecentFirstThenNeverPlayedByName() throws {
        let old = try client("Old", next: .null, last: "2026-10-01T18:00:00.000Z")
        let recent = try client("Recent", next: .null, last: "2026-11-28T18:00:00.000Z")
        let never2 = try client("Zack", next: .null)
        let never1 = try client("Abby", next: .null)
        #expect(names([old, never2, recent, never1]) == ["Recent", "Old", "Abby", "Zack"])
    }

    @Test func ties_breakByNameThenId() throws {
        let when = "2026-12-05T18:00:00.000Z"
        let b = try client("bea", id: "p2", upcoming: 1, next: .at(when))
        let a = try client("Ana", id: "p1", upcoming: 1, next: .at(when))
        let a2 = try client("Ana", id: "p0", upcoming: 1, next: .at(when))
        #expect(StudentOrder.sorted([b, a, a2], now: Self.businessNow).map(\.playerId) == ["p0", "p1", "p2"])
    }

    @Test func archivedStudentsNeverCountAsHavingANextLesson() throws {
        let archived = try client("Arch", status: "archived", upcoming: 3, next: .at("2026-12-04T09:00:00.000Z"), last: "2026-11-01T18:00:00.000Z")
        let active = try client("Zed", upcoming: 1, next: .at("2026-12-30T09:00:00.000Z"))
        #expect(names([archived, active]) == ["Zed", "Arch"])
        #expect(StudentOrder.hasNextLesson(archived, now: Self.businessNow) == false)
    }

    @Test func emptyInputStaysEmpty() {
        #expect(StudentOrder.sorted([]).isEmpty)
    }

    @Test func theFactLineReadsNextForAnUpcomingLessonAndLastLessonOtherwise() throws {
        let zone = "America/Los_Angeles"
        let upcoming = try client("Ann", upcoming: 1, next: .at("2026-12-08T00:00:00.000Z"), last: "2026-11-01T18:00:00.000Z")
        #expect(StudentFact.text(upcoming, timeZone: zone, now: Self.businessNow) == "Next: Mon Dec 7, 4:00 PM")
        let past = try client("Zed", next: .null, last: "2026-11-12T18:30:00.000Z")
        #expect(StudentFact.text(past, timeZone: zone, now: Self.businessNow) == "Last lesson: Nov 12")
    }

    @Test func theFactLineNeverInventsADate() throws {
        let zone = "America/Los_Angeles"
        #expect(StudentFact.text(try client("Ann", next: .null), timeZone: zone, now: Self.businessNow) == nil)
        #expect(StudentFact.text(try client("Zed", upcoming: 2, next: .absent), timeZone: zone, now: Self.businessNow) == nil)
        let archived = try client("Arch", status: "archived", upcoming: 3, next: .at("2026-12-04T09:00:00.000Z"), last: "2026-11-01T18:00:00.000Z")
        #expect(StudentFact.text(archived, timeZone: zone, now: Self.businessNow) == "Last lesson: Nov 1")
    }

    private func person(_ name: String, contact: String? = nil, username: String? = nil) throws -> Client {
        let json = #"{"playerId":"\#(name)","playerName":"\#(name)","photoUrl":null,"junior":false,"age":null,"upcomingText":null,"contactName":"\#(contact ?? name)","contactUsername":\#(username.map { "\"\($0)\"" } ?? "null"),"ratingText":null,"whoText":null,"status":"active","notes":null,"upcoming":0,"lastSessionAt":null,"nextSessionAt":null,"owedCents":0}"#
        return try VamoJSON.decoder().decode(Client.self, from: Data(json.utf8))
    }

    @Test func searchMatchesNameContactAndUsernamePrefixLikeTheWebList() throws {
        let leo = try person("Leo Kim", contact: "Dave Kim", username: "davekim")
        let maya = try person("Maya Chen", username: "mayachen")
        let all = [leo, maya]
        #expect(StudentSearch.filter(all, query: "").map(\.playerName) == ["Leo Kim", "Maya Chen"])
        #expect(StudentSearch.filter(all, query: "  ").count == 2)
        #expect(StudentSearch.filter(all, query: "LEO").map(\.playerName) == ["Leo Kim"])
        #expect(StudentSearch.filter(all, query: "dave").map(\.playerName) == ["Leo Kim"])
        #expect(StudentSearch.filter(all, query: "ayac").isEmpty)
        #expect(StudentSearch.filter(all, query: "mayac").map(\.playerName) == ["Maya Chen"])
        #expect(StudentSearch.filter(all, query: "aya").map(\.playerName) == ["Maya Chen"])
        #expect(StudentSearch.filter(all, query: "ayachen").isEmpty)
        #expect(StudentSearch.filter(all, query: "davek").map(\.playerName) == ["Leo Kim"])
    }

    @Test func nameAndContactNameEachMatchBySubstringOnTheirOwnAndTheUsernameNeverDoes() throws {
        let zed = try person("Zed Park", contact: "Quinn Ito", username: "zp")
        let all = [zed]
        #expect(StudentSearch.filter(all, query: "d pa").map(\.playerName) == ["Zed Park"])
        #expect(StudentSearch.filter(all, query: "inn").map(\.playerName) == ["Zed Park"])
        #expect(StudentSearch.filter(all, query: "n it").map(\.playerName) == ["Zed Park"])
        #expect(StudentSearch.filter(all, query: "zp").map(\.playerName) == ["Zed Park"])
        #expect(StudentSearch.filter(all, query: "p").map(\.playerName) == ["Zed Park"])
        #expect(StudentSearch.filter(all, query: "xyz").isEmpty && StudentSearch.filter(all, query: "@park").isEmpty && StudentSearch.filter(all, query: "@inn").isEmpty)
        let bare = try person("Ann Lee", contact: "Bo Ray", username: "annl")
        #expect(StudentSearch.filter([bare], query: "ann").count == 1 && StudentSearch.filter([bare], query: "ray").count == 1 && StudentSearch.filter([bare], query: "nnl").isEmpty)
    }

    @Test func anAtQueryMatchesTheUsernameByPrefixOnly() throws {
        let leo = try person("Leo Kim", contact: "Dave Kim", username: "davekim")
        let dave = try person("Dave Ito", username: "ito")
        #expect(StudentSearch.filter([leo, dave], query: "@dave").map(\.playerName) == ["Leo Kim"])
        #expect(StudentSearch.filter([leo, dave], query: "@kim").isEmpty)
        #expect(StudentSearch.filter([leo, dave], query: "@").count == 2)
        #expect(StudentSearch.filter([try person("No Handle")], query: "@a").isEmpty)
    }

    @Test func theDetailLastLessonUsesTheSameDateAsTheRosterFact() throws {
        let zone = "America/Los_Angeles"
        let last = try client("Zed", next: .null, last: "2026-11-12T18:30:00.000Z")
        let date = try #require(last.lastSessionAt)
        #expect(StudentFact.last(date, timeZone: zone) == StudentFact.text(last, timeZone: zone))
        #expect(StudentFact.last(date, timeZone: zone) == "Last lesson: Nov 12")
        #expect(StudentFact.last(try #require(Date(timeIntervalSince1970: 1_796_083_200) as Date?), timeZone: "Pacific/Kiritimati") == "Last lesson: Dec 1")
    }

    @Test func anEmptyUpcomingListSaysNoUpcomingLessonsNotThatNothingWasBooked() {
        #expect(StudentFact.noUpcoming == "No upcoming lessons.")
    }

    private func detail(mutating change: (inout [String: Any]) -> Void) throws -> ClientDetail {
        let fixture = try #require(FixtureTests.fixtures.first { $0.file == "clients.get.coach.json" })
        var envelope = try #require(try JSONSerialization.jsonObject(with: fixture.data) as? [String: Any])
        var body = try #require(envelope["data"] as? [String: Any])
        change(&body)
        envelope["data"] = body
        return try FixtureTests.decode(JSONSerialization.data(withJSONObject: envelope), as: ClientDetail.self)
    }

    @Test func aDetailWithUpcomingLessonsAndALastLessonDecodesBoth() throws {
        let both = try detail { $0["lastSessionAt"] = "2026-11-12T18:30:00.000Z" }
        #expect(both.comingUp != nil)
        #expect(both.lastSessionAt == Date(timeIntervalSince1970: 1_794_508_200))
    }

    @Test func aDetailWithOnlyALastLessonHasNoUpcomingAndKeepsTheDate() throws {
        let lastOnly = try detail { $0["comingUp"] = NSNull(); $0["lessons"] = [Any](); $0["lastSessionAt"] = "2026-11-12T18:30:00.000Z" }
        #expect(lastOnly.comingUp == nil && lastOnly.lessons.isEmpty)
        #expect(lastOnly.lastSessionAt != nil)
    }

    @Test func aDetailWithNoHistoryHasNoDateAndSoNothingToShow() throws {
        let none = try detail { $0["comingUp"] = NSNull(); $0["lessons"] = [Any](); $0["lastSessionAt"] = NSNull() }
        #expect(none.comingUp == nil && none.lessons.isEmpty && none.lastSessionAt == nil)
        let absent = try detail { $0["lastSessionAt"] = nil }
        #expect(absent.lastSessionAt == nil)
    }
}
