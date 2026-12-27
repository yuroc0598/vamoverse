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
        #expect(StudentFact.last(date, timeZone: zone, hitting: true) == "Last session: Nov 12")
    }

    @Test func anEmptyUpcomingListSaysNoUpcomingLessonsNotThatNothingWasBooked() {
        #expect(StudentFact.noUpcoming == "No upcoming lessons.")
        #expect(StudentFact.noSessionsYet == "No sessions yet.")
    }

    private func detail(mutating change: (inout [String: Any]) -> Void) throws -> ClientDetail {
        let fixture = try #require(FixtureTests.fixtures.first { $0.file == "clients.get.coach.json" })
        var body = try #require(try JSONSerialization.jsonObject(with: fixture.data) as? [String: Any])
        change(&body)
        return try FixtureTests.decode(JSONSerialization.data(withJSONObject: body), as: ClientDetail.self)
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

    @Test func kindsAndGroupChatsDecodeAndTolerateTheirAbsence() throws {
        let full = try detail {
            $0["lessons"] = [["sessionId": "s1", "title": "Cardio", "whenText": "Mon", "statusLabel": NSNull(), "kind": "group"]]
            $0["camps"] = [["eventId": "e1", "registrationId": NSNull(), "title": "Open", "dateText": "Dec 12", "statusLabel": NSNull(), "kind": "tournament"]]
            $0["groupChats"] = [["threadId": "t1", "title": "Saturday drill crew", "kind": "adult_group"]]
            $0["addableGroupChats"] = [["threadId": "t2", "title": "Holiday Junior Open"]]
        }
        #expect(full.lessons.first?.kind == "group")
        #expect(full.camps.first?.kind == "tournament")
        #expect(full.groupChats?.map(\.threadId) == ["t1"])
        #expect(full.addableGroupChats?.map(\.title) == ["Holiday Junior Open"])
        let bare = try detail { $0["groupChats"] = nil; $0["addableGroupChats"] = nil }
        #expect(bare.groupChats == nil && bare.addableGroupChats == nil)
    }

    @Test func theUnpaidRowCarriesTheReportedTextBesideTheDay() throws {
        let row = try VamoJSON.decoder().decode(ClientDetail.NotPaid.Row.self, from: Data("""
{"bookingId":"b1","registrationId":null,"title":"Private lesson","whenText":"Tue, Dec 1","reportedText":"Ken says it’s paid","amountCents":9000,"markPaidConfirm":null,"markPaidMethods":null,"markPaidMethod":null,"markPaidLabel":null}
""".utf8))
        #expect(row.reportedText == "Ken says it’s paid")
        let bare = try VamoJSON.decoder().decode(ClientDetail.NotPaid.Row.self, from: Data("""
{"bookingId":"b2","registrationId":null,"title":"Private lesson","whenText":"Tue, Dec 1","amountCents":9000,"markPaidConfirm":null,"markPaidMethods":null,"markPaidMethod":null,"markPaidLabel":null}
""".utf8))
        #expect(bare.reportedText == nil)
    }

    @Test func campAndTournamentDaysDecodeWithEventIdAndOldAnswersStillWork() throws {
        let rows = try VamoJSON.decoder().decode([ClientDetail.ComingUp.Row].self, from: Data("""
[{"sessionId":"ses_18705a104fe747b7a7a16d7d5f5bcd22","eventId":null,"bookingId":"bkg_62d2696b5b19467fb57c5bdb4d8a0f63","kind":"group","title":"Clinic","whenText":"Fri, Dec 25 · 6:00 PM – 7:00 PM","statusLabel":"Booked","paymentText":null,"amountCents":0,"markPaidConfirm":null,"markPaidMethods":[],"markPaidMethod":null},{"sessionId":"evd_6c166ed210554999bc12f36b1bcf0ddf","eventId":"evt_624645822ba44a0f8ca85b37a85dc24d","bookingId":null,"kind":"camp","title":"Winter Junior Camp","whenText":"Sat, Dec 26 · 9:00 AM – 12:00 PM","statusLabel":"Signed up","paymentText":null,"amountCents":0,"markPaidConfirm":null,"markPaidMethods":[],"markPaidMethod":null},{"sessionId":"evd_8ced5b82e9954366bf25fd1d13ec2b81","eventId":"evt_624645822ba44a0f8ca85b37a85dc24d","bookingId":null,"kind":"camp","title":"Winter Junior Camp","whenText":"Sun, Dec 27 · 9:00 AM – 12:00 PM","statusLabel":"Signed up","paymentText":null,"amountCents":0,"markPaidConfirm":null,"markPaidMethods":[],"markPaidMethod":null}]
""".utf8))
        #expect(rows.count == 3 && rows[0].eventId == nil)
        let days = rows.filter { $0.kind == "camp" }
        #expect(days.count == 2 && days.allSatisfy { $0.eventId == "evt_624645822ba44a0f8ca85b37a85dc24d" && $0.amountCents == 0 && $0.markPaidConfirm == nil && $0.markPaidMethods == [] })
        #expect(Set(days.map(\.id)).count == 2, "two days of one camp keep distinct ids")
        let tournament = try VamoJSON.decoder().decode(ClientDetail.ComingUp.Row.self, from: Data("""
{"sessionId":"evd_f935aa1b2c3d","eventId":"evt_18df00112233","bookingId":null,"kind":"tournament","title":"Holiday Junior Open","whenText":"Sat, Dec 12 · 8:30 AM – 2:30 PM","statusLabel":"Signed up","paymentText":null,"amountCents":0,"markPaidConfirm":null,"markPaidMethods":[],"markPaidMethod":null}
""".utf8))
        #expect(tournament.kind == "tournament" && tournament.eventId == "evt_18df00112233" && tournament.id == "evd_f935aa1b2c3d")
        let lesson = try VamoJSON.decoder().decode(ClientDetail.Lesson.self, from: Data("""
{"sessionId":"evd_8ced5b82e9954366bf25fd1d13ec2b81","eventId":null,"title":"Winter Junior Camp","whenText":"Sun, Dec 27 · 9:00 AM – 12:00 PM","statusLabel":"Signed up","kind":"camp"}
""".utf8))
        #expect(lesson.eventId == nil && lesson.kind == "camp")
        let old = try VamoJSON.decoder().decode(ClientDetail.ComingUp.Row.self, from: Data("""
{"sessionId":"ses_1a2b3c4d","bookingId":"b9","kind":"lesson","title":"Private lesson","whenText":"Tue, Dec 1 · 4:00 PM","statusLabel":null,"paymentText":null,"methodText":null,"amountCents":9000,"markPaidConfirm":"Mark Ana paid?","markPaidMethods":null,"markPaidMethod":null,"markPaidLabel":null}
""".utf8))
        #expect(old.eventId == nil && old.markPaidConfirm == "Mark Ana paid?")
    }
}