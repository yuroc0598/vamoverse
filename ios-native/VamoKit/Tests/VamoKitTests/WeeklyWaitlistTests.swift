import Foundation
import Testing
@testable import VamoKit

struct WeeklyWaitlistTests {
    static func quote(_ players: String) throws -> OrderQuote {
        try VamoJSON.decoder().decode(OrderQuote.self, from: Data("""
            {"playersText":"","lines":[],"feeText":null,"totalText":"$160","totalCents":16000,"players":[\(players)],"ask":null,"notes":null,"repeatText":null,"repeatVersion":"v9"}
            """.utf8))
    }

    static let priya = """
        {"playerId":"ply_priya","name":"Priya Nair","status":"full","reason":null,"lessons":3,"dates":[
          {"sessionId":"ses_dec2","startsAt":"2026-12-02T18:00:00.000Z","priceCents":4000,"status":"book"},
          {"sessionId":"ses_dec9","startsAt":"2026-12-09T18:00:00.000Z","priceCents":4000,"status":"wait"},
          {"sessionId":"ses_dec16","startsAt":"2026-12-16T18:00:00.000Z","priceCents":4000,"status":"book"}]}
        """

    @Test func bookAndWaitLines() throws {
        let quote = try Self.quote(Self.priya)
        #expect(quote.repeatVersion == "v9")
        let lines = SeriesBooking.weeklyLines(quote: quote, playerIds: ["ply_priya"], spotsLeft: ["ses_dec9": 0], timeZone: "America/Los_Angeles", selfPlayerId: "ply_self")
        #expect(lines?.map(\.text) == ["You book Dec 2 and Dec 16.", "Dec 9 is full, so you join the waitlist for that one."])
    }

    @Test func mixedDateBlamesRoom() throws {
        let quote = try Self.quote(Self.priya)
        let lines = SeriesBooking.weeklyLines(quote: quote, playerIds: ["ply_priya"], spotsLeft: ["ses_dec9": 1], timeZone: "America/Los_Angeles", selfPlayerId: "ply_self")
        #expect(lines?.map(\.text) == ["You book Dec 2 and Dec 16.", "Dec 9 doesn't have room for both, so you join the waitlist for that one."])
    }

    @Test func bookedDatesGetAlreadyOnLines() throws {
        let quote = try Self.quote("""
            {"playerId":"ply_self","name":"Dave Kim","status":"ok","reason":null,"lessons":1,"dates":[
              {"sessionId":"ses_dec2","startsAt":"2026-12-02T18:00:00.000Z","priceCents":4000,"status":"booked"},
              {"sessionId":"ses_dec9","startsAt":"2026-12-09T18:00:00.000Z","priceCents":4000,"status":"book"}]}
            """)
        let lines = SeriesBooking.weeklyLines(quote: quote, playerIds: ["ply_self"], spotsLeft: [:], timeZone: "America/Los_Angeles", selfPlayerId: "ply_self")
        #expect(lines?.map(\.text) == ["You book Dec 9.", "You're already booked on Dec 2."])
    }

    static func child(_ first: String, _ dates: [(day: String, hour: Int, status: String)], id: Bool = true) -> String {
        let listed = dates.map { date in
            let session = id ? "\"ses_\(date.day)_\(date.hour)\"" : "null"
            return "{\"sessionId\":\(session),\"startsAt\":\"2026-12-\(date.day)T\(date.hour):00:00.000Z\",\"priceCents\":3000,\"status\":\"\(date.status)\"}"
        }
        return "{\"playerId\":\"ply_\(first.lowercased())\",\"name\":\"\(first) Kim\",\"status\":\"ok\",\"reason\":null,\"lessons\":\(dates.count),\"dates\":[\(listed.joined(separator: ","))]}"
    }

    static func said(_ children: [String], picked: [String], spots: [String: Int] = [:], me: String = "ply_dave") throws -> [String] {
        let lines = SeriesBooking.weeklyLines(quote: try quote(children.joined(separator: ",")), playerIds: picked, spotsLeft: spots, timeZone: "America/Los_Angeles", selfPlayerId: me)
        return lines?.map(\.text) ?? []
    }

    @Test func twoChildrenShareADate() throws {
        let leo = Self.child("Leo", [("06", 18, "book"), ("13", 18, "booked")])
        let mia = Self.child("Mia", [("06", 18, "book"), ("13", 18, "book")])
        let words = ["You book Dec 6, and Dec 13 for Mia.", "Leo is already booked on Dec 13."]
        #expect(try Self.said([leo, mia], picked: ["ply_leo", "ply_mia"]) == words)
        #expect(try Self.said([mia, leo], picked: ["ply_mia", "ply_leo"]) == words)
        #expect(try Self.said([leo, mia], picked: ["ply_leo"]) == ["You book Dec 6.", "Leo is already booked on Dec 13."])
        #expect(try Self.said([leo, mia], picked: ["ply_mia"]) == ["You book Dec 6 and Dec 13."])
    }

    @Test func everyDateForEverybody() throws {
        let days: [(day: String, hour: Int, status: String)] = [("06", 18, "book"), ("13", 18, "book")]
        let all = ["Leo", "Mia", "Noah"].map { Self.child($0, days) }
        #expect(try Self.said(Array(all.prefix(2)), picked: ["ply_leo", "ply_mia"]) == ["You book Dec 6 and Dec 13."])
        #expect(try Self.said(all, picked: ["ply_leo", "ply_mia", "ply_noah"]) == ["You book Dec 6 and Dec 13."])
        let unnamed = ["Leo", "Mia"].map { Self.child($0, days, id: false) }
        #expect(try Self.said(unnamed, picked: ["ply_leo", "ply_mia"]) == ["You book Dec 6 and Dec 13."])
    }

    @Test func eachPersonTheirOwnDates() throws {
        let dave = Self.child("Dave", [("06", 18, "book")])
        let leo = Self.child("Leo", [("13", 18, "book"), ("20", 18, "book")])
        #expect(try Self.said([dave, leo], picked: ["ply_dave", "ply_leo"]) == ["You book Dec 6 for me, and Dec 13 and Dec 20 for Leo."])
        let mia = Self.child("Mia", [("06", 18, "book"), ("20", 18, "book")])
        let noah = Self.child("Noah", [("06", 18, "book"), ("13", 18, "book"), ("20", 18, "book")])
        #expect(try Self.said([leo, mia, noah], picked: ["ply_leo", "ply_mia", "ply_noah"]) == ["You book Dec 20, Dec 6 for Mia and Noah, and Dec 13 for Leo and Noah."])
    }

    @Test func theWaitlistForTwo() throws {
        let leo = Self.child("Leo", [("06", 18, "book"), ("13", 18, "wait")])
        let mia = Self.child("Mia", [("06", 18, "book"), ("13", 18, "wait")])
        let picked = ["ply_leo", "ply_mia"]
        #expect(try Self.said([leo, mia], picked: picked, spots: ["ses_13_18": 0]) == ["You book Dec 6.", "Dec 13 is full, so you join the waitlist for that one."])
        #expect(try Self.said([leo, mia], picked: picked, spots: ["ses_13_18": 1]) == ["You book Dec 6.", "Dec 13 doesn't have room for both, so you join the waitlist for that one."])
        let split = Self.child("Mia", [("06", 18, "book"), ("13", 18, "booked")])
        #expect(try Self.said([leo, split], picked: picked) == ["You book Dec 6.", "Dec 13 for Leo is full, so you join the waitlist for that one.", "Mia is already booked on Dec 13."])
        let three = [leo, mia, Self.child("Noah", [("13", 18, "wait")])]
        #expect(try Self.said(three, picked: picked + ["ply_noah"], spots: ["ses_13_18": 2]) == ["You book Dec 6 for Leo and Mia.", "Dec 13 doesn't have room for everyone, so you join the waitlist for that one."])
    }

    @Test func twoSessionsOnOneDayNameTheirTime() throws {
        let leo = Self.child("Leo", [("16", 18, "book"), ("16", 20, "book")])
        #expect(try Self.said([leo], picked: ["ply_leo"]) == ["You book Dec 16 at 10 AM and 12 PM."])
        let mia = Self.child("Mia", [("16", 20, "book")])
        #expect(try Self.said([leo, mia], picked: ["ply_leo", "ply_mia"]) == ["You book Dec 16 at 12 PM, and Dec 16 at 10 AM for Leo."])
    }

    @Test func theNoticeNamesADateOnceForTwoChildren() throws {
        let dates = try Self.quote([Self.child("Leo", [("06", 18, "book"), ("13", 18, "wait")]), Self.child("Mia", [("06", 18, "book"), ("13", 18, "wait")])].joined(separator: ",")).players?.flatMap { $0.dates ?? [] } ?? []
        let notice = SeriesBooking.doneToast(booked: dates.filter { $0.status == "book" }, waitlisted: dates.filter { $0.status == "wait" }, timeZone: "America/Los_Angeles")
        #expect(notice == "Booked Dec 6. On the waitlist for Dec 13, at no charge.")
    }

    @Test func joinerStaysOxfordLess() {
        #expect(SeriesBooking.joinDateLabels(["Dec 2", "Dec 16", "Dec 23"]) == "Dec 2, Dec 16 and Dec 23")
        #expect(SeriesBooking.joinDateLabels(["Dec 2", "Dec 9 at 6 PM and 8 PM", "Dec 16"]) == "Dec 2, Dec 9 at 6 PM and 8 PM, and Dec 16")
    }

    @Test func doneToast() throws {
        let quote = try Self.quote(Self.priya)
        let dates = quote.players?.first?.dates ?? []
        let booked = dates.filter { $0.status == "book" }
        let waitlisted = dates.filter { $0.status == "wait" }
        #expect(SeriesBooking.doneToast(booked: booked, waitlisted: waitlisted, timeZone: "America/Los_Angeles") == "Booked Dec 2 and Dec 16. On the waitlist for Dec 9, at no charge.")
    }
}
