import Foundation
import Testing
@testable import VamoKit

struct SeriesBookingTests {
    private func session(_ id: String, starts: String, ends: String, capacity: Int = 8, taken: Int = 6, price: Int = 4000, min: Double? = 3.0, max: Double? = 4.0, system: String? = "ntrp") throws -> SessionView {
        var level = ""
        if min != nil || max != nil {
            let lo = min.map { String(describing: $0) } ?? "null"
            let hi = max.map { String(describing: $0) } ?? "null"
            let sys = system.map { "\"" + $0 + "\"" } ?? "null"
            level = ",\"levelMin\":" + lo + ",\"levelMax\":" + hi + ",\"levelSystem\":" + sys
        }
        return try VamoJSON.decoder().decode(SessionView.self, from: Data("""
            {"id":"\(id)","offeringId":"off_1","providerId":"pro_1","providerSlug":"alex","providerName":"Alex Rivera",
             "kind":"group","title":"3.5 Doubles Clinic","audience":"adults","startsAt":"\(starts)","endsAt":"\(ends)",
             "timezone":"America/Los_Angeles","capacity":\(capacity),"priceCents":\(price),"methods":["card","venmo"],
             "acceptsCredits":true,"status":"scheduled","seatsTaken":\(taken),"waitlistCount":0,"cancelWindowHours":24,
             "lateCancelFeePct":0,"noShowFeePct":0\(level)}
            """.utf8))
    }

    private func header() throws -> SeriesHeader {
        try VamoJSON.decoder().decode(SeriesHeader.self, from: Data("""
            {"id":"off_1","title":"3.5 Doubles Clinic","kind":"group","timezone":"America/Los_Angeles","providerName":"Alex Rivera"}
            """.utf8))
    }

    private func dec(_ day: Int, _ time: String) -> String { "2026-12-\(String(format: "%02d", day))T\(time):00.000Z" }

    private func four() throws -> [SessionView] {
        [
            try session("s1", starts: dec(10, "02:00"), ends: dec(10, "03:00")),
            try session("s2", starts: dec(10, "04:00"), ends: dec(10, "05:00")),
            try session("s3", starts: dec(17, "02:00"), ends: dec(17, "03:00")),
            try session("s4", starts: dec(24, "02:00"), ends: dec(24, "03:00")),
        ]
    }

    @Test func datesLineGroupsTwoSessionsOnOneDay() throws {
        #expect(SeriesBooking.datesLine(try four()) == "You book Dec 9 at 6 PM and 8 PM, Dec 16, and Dec 23.")
        let two = [try session("a", starts: dec(10, "02:00"), ends: dec(10, "03:00")),
                   try session("b", starts: dec(17, "02:00"), ends: dec(17, "03:00"))]
        #expect(SeriesBooking.datesLine(two) == "You book Dec 9 and Dec 16.")
        #expect(SeriesWords.dayList(["Dec 9", "Dec 16"]) == "Dec 9 and Dec 16")
    }

    @Test func justLineNamesThePickedDateAndRange() throws {
        let day = try session("s0", starts: dec(3, "02:00"), ends: dec(3, "03:30"))
        #expect(SeriesBooking.justLine(day) == "Just Wed, Dec 2 · 6–7:30 PM.")
    }

    @Test func chipTitleAddsTheTimeOnlyOnTwoSessionDays() throws {
        let days = SeriesBooking.days(try four())
        #expect(SeriesBooking.chipTitle(days[0][0], dayCount: days[0].count) == "Wed, Dec 9 · 6 PM")
        #expect(SeriesBooking.chipTitle(days[1][0], dayCount: days[1].count) == "Wed, Dec 16")
    }

    @Test func headerLinesMatchTheApprovedClassWords() throws {
        let lines = try SeriesBooking.headerLines(series: header(), sessions: four())
        #expect(lines?.kind == "Group lesson · weekly · up to 8 players")
        #expect(lines?.price == "$40 per player")
        #expect(lines?.coach == "Alex Rivera · Wednesdays 6–7 PM")
        let biweekly = [try session("a", starts: dec(3, "02:00"), ends: dec(3, "03:00")),
                        try session("b", starts: dec(17, "02:00"), ends: dec(17, "03:00"))]
        #expect(SeriesBooking.headerLines(series: try header(), sessions: biweekly)?.kind == "Group lesson · up to 8 players")
    }

    @Test func levelLineKeepsNTRPDecimalsAndCountsSpots() throws {
        #expect(SeriesBooking.levelLine(try session("s", starts: dec(3, "02:00"), ends: dec(3, "03:00"))) == "Level NTRP 3.0–4.0 · 2 of 8 spots left.")
        #expect(SeriesBooking.levelLine(try session("f", starts: dec(3, "02:00"), ends: dec(3, "03:00"), taken: 8)) == "Level NTRP 3.0–4.0 · Full.")
        #expect(SeriesBooking.levelLine(try session("o", starts: dec(3, "02:00"), ends: dec(3, "03:00"), taken: 7)) == "Level NTRP 3.0–4.0 · 1 of 8 spots left.")
        #expect(SeriesBooking.levelLine(try session("n", starts: dec(3, "02:00"), ends: dec(3, "03:00"), min: nil, max: nil, system: nil)) == "2 of 8 spots left.")
        #expect(SeriesBooking.levelLine(try session("u", starts: dec(3, "02:00"), ends: dec(3, "03:00"), min: 3, max: 6, system: "utr")) == "Level UTR 3–6 · 2 of 8 spots left.")
    }

    @Test func spotsAndLevelSplitForPageRows() throws {
        #expect(SeriesBooking.spotsLine(capacity: 8, taken: 6) == "2 of 8 spots left")
        #expect(SeriesBooking.spotsLine(capacity: 8, taken: 8) == "Full")
        #expect(SeriesBooking.levelName(system: "ntrp", min: 3.0, max: 4.0) == "NTRP 3.0–4.0")
        #expect(SeriesBooking.levelName(system: nil, min: nil, max: nil) == nil)
    }

    @Test func untilDateIsTheLastDay() throws {
        #expect(SeriesBooking.untilDate(try four()) == "2026-12-23")
    }

    @Test func timesLinePricesPerLesson() throws {
        #expect(SeriesBooking.timesLine(unitCents: 4000, count: 4, kind: "group") == "$40 per lesson × 4")
        #expect(SeriesBooking.timesLine(unitCents: 5500, count: 4, kind: "hitting") == "$55 per session × 4")
    }

    @Test func myWordsFollowTheMockStates() throws {
        #expect(SeriesWords.state(for: [.init(playerId: "me", playerName: "Priya Nair", status: "confirmed")], myPlayerId: "me") == "Already booked")
        #expect(SeriesWords.state(for: [.init(playerId: "kid", playerName: "Noah Kim", status: "confirmed")], myPlayerId: "me") == "Noah is in")
        #expect(SeriesWords.state(for: [.init(playerId: "a", playerName: "Noah Kim", status: "confirmed"), .init(playerId: "b", playerName: "Leo Kim", status: "confirmed")], myPlayerId: "me") == "Noah and Leo are in")
        #expect(SeriesWords.state(for: [.init(playerId: "kid", playerName: "Noah Kim", status: "waitlisted")], myPlayerId: "me") == "On the waitlist · Noah")
        #expect(SeriesWords.state(for: [.init(playerId: "me", playerName: "Priya Nair", status: "invited")], myPlayerId: "me") == "Invited")
        #expect(SeriesWords.state(for: [.init(playerId: "kid", playerName: "Noah Kim", status: "offered")], myPlayerId: "me") == "A spot opened for Noah")
        #expect(SeriesWords.state(for: [.init(playerId: "me", playerName: "Priya Nair", status: "requested")], myPlayerId: "me") == "Asked")
        #expect(SeriesWords.state(for: [.init(playerId: "kid", playerName: "Noah Kim", status: "requested")], myPlayerId: "me") == "Noah asked")
        #expect(SeriesWords.state(for: [], myPlayerId: "me") == nil)
        #expect(SeriesWords.legacy(mine: "booked", child: nil) == "You’re booked")
        #expect(SeriesWords.legacy(mine: "booked", child: "Noah") == "Noah is in")
        #expect(SeriesWords.legacy(mine: "waitlisted", child: "Noah") == "On the waitlist")
        #expect(SeriesWords.legacy(mine: "invited", child: nil) == "Invited")
        #expect(SeriesWords.legacy(mine: "offered", child: nil) == "A spot opened for you")
        #expect(SeriesWords.legacy(mine: "offered", child: "Noah") == "A spot opened for Noah")
        #expect(SeriesWords.legacy(mine: "requested", child: nil) == nil)
        #expect(SeriesWords.legacy(mine: nil, child: nil) == nil)
    }

    @Test func hourFormatsDropEmptyMinutes() throws {
        #expect(VamoFormat.hourTime(try session("s", starts: dec(3, "02:00"), ends: dec(3, "03:00")).startsAt, timeZone: "America/Los_Angeles") == "6 PM")
        #expect(VamoFormat.hourRange(start: try session("s", starts: dec(3, "02:00"), ends: dec(3, "03:30")).startsAt, end: try session("s", starts: dec(3, "02:00"), ends: dec(3, "03:30")).endsAt, timeZone: "America/Los_Angeles") == "6–7:30 PM")
        #expect(VamoFormat.pluralWeekday(try session("s", starts: dec(3, "02:00"), ends: dec(3, "03:00")).startsAt, timeZone: "America/Los_Angeles") == "Wednesdays")
        #expect(VamoFormat.dayString(try session("s", starts: dec(3, "02:00"), ends: dec(3, "03:00")).startsAt, timeZone: "America/Los_Angeles") == "2026-12-02")
    }

    @Test func weeklyQuoteDecodesAskPlayersAndNotes() throws {
        let quote = try VamoJSON.decoder().decode(OrderQuote.self, from: Data("""
            {"playersText":"Noah","lines":[{"label":"Noah","amountText":"$120"}],"feeText":null,
             "totalText":"$120","totalCents":12000,
             "players":[{"playerId":"ply_1","name":"Noah Kim","status":"full","reason":null,"lessons":3}],
             "ask":{"text":"Some dates are full for Noah. Book the rest and put Noah on the waitlist for those?",
              "label":"Book Noah","playerIds":["ply_1"],"waitlistPlayerIds":["ply_1",null],"requestPlayerIds":[]},
             "notes":["Noah is already booked on Dec 2."],"repeatText":"Every Wednesday until Dec 23 · 4 lessons"}
            """.utf8))
        #expect(quote.totalCents == 12000)
        #expect(quote.players?.first?.lessons == 3)
        #expect(quote.ask?.label == "Book Noah")
        #expect(quote.ask?.waitlistPlayerIds == ["ply_1"])
        #expect(quote.notes == ["Noah is already booked on Dec 2."])
        #expect(quote.repeatText == "Every Wednesday until Dec 23 · 4 lessons")
    }
}
