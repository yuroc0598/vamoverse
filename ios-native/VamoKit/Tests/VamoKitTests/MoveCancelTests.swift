import Foundation
import Testing
@testable import VamoKit

struct MoveCancelTests {
    static let quote = """
    { "version": "v_c1",
      "players": [
        { "playerId": "ply_noah", "name": "Noah Kim", "bookingId": "bkg_noah",
          "money": { "freeUntil": "2026-12-04T22:00:00.000Z", "freeBecause": "rule",
            "paidCents": 5500, "lateFeeCents": 0, "cardFeeKeptCents": 0, "prepaidUsed": false,
            "back": { "totalCents": 5680, "lines": [{ "way": "card", "method": null, "priceCents": 5500, "cardFeeCents": 180, "lessons": 0 }] } } },
        { "playerId": "ply_leo", "name": "Leo Kim", "bookingId": "bkg_leo",
          "money": { "freeUntil": "2026-12-04T22:00:00.000Z", "freeBecause": "rule",
            "paidCents": 5500, "lateFeeCents": 0, "cardFeeKeptCents": 0, "prepaidUsed": false,
            "back": { "totalCents": 5680, "lines": [{ "way": "card", "method": null, "priceCents": 5500, "cardFeeCents": 180, "lessons": 0 }] } } }],
      "together": { "freeUntil": "2026-12-04T22:00:00.000Z", "freeBecause": "rule",
        "paidCents": 11000, "lateFeeCents": 0, "cardFeeKeptCents": 0, "prepaidUsed": false,
        "back": { "totalCents": 11360, "lines": [{ "way": "card", "method": null, "priceCents": 11000, "cardFeeCents": 360, "lessons": 0 }] } } }
    """

    @Test func quoteDecodes() throws {
        let quote = try VamoJSON.decoder().decode(CancelQuote.self, from: Data(Self.quote.utf8))
        #expect(quote.version == "v_c1")
        #expect(quote.players.count == 2)
        let noah = try #require(quote.players.first)
        #expect(noah.name == "Noah Kim")
        #expect(noah.money.isFree)
        #expect(noah.money.back.totalCents == 5680)
        #expect(VamoFormat.money(noah.money.back.totalCents) == "$56.80")
        #expect(quote.together?.back.totalCents == 11360)
        #expect(VamoFormat.money(quote.together?.back.totalCents ?? 0) == "$113.60")
    }

    @Test func cancelQuestionCopyMatchesTheMock() throws {
        let quote = try VamoJSON.decoder().decode(CancelQuote.self, from: Data(Self.quote.utf8))
        let zone = "America/Los_Angeles"
        let noah = try #require(quote.players.first)
        let back = MoveMoneyText.text(back: noah.money.back, coachFirst: "Alex", done: false)
        #expect(MoveCopy.firstName("Noah Kim") == "Noah")
        #expect(MoveCancelCopy.cancelSpotTitle(name: "Noah", sessionTitle: "Junior Development (10–14)") == "Cancel Noah’s spot in Junior Development (10–14)?")
        let termsNow = try #require(VamoJSON.parseDate("2026-12-03T20:00:00.000Z"))
        #expect(MoveCancelCopy.freeTerms(freeUntil: noah.money.freeUntil, timeZone: zone, back: back, now: termsNow) == "Free to cancel until Fri 2 PM. $56.80 goes back to your card ($55 + $1.80 card fee).")
        #expect(MoveCancelCopy.movedTerms(coachFirst: "Alex", back: "$36.36 goes back to your card ($35 + $1.36 card fee).") == "Alex moved this, so cancelling is free until it starts. $36.36 goes back to your card ($35 + $1.36 card fee).")
        #expect(MoveCancelCopy.seesThis(coachFirst: "Alex") == "Alex sees this.")
        #expect(MoveCancelCopy.spotCancelled(name: "Noah", others: ["Leo"], coachFirst: "Alex") == "Noah’s spot cancelled. Leo is still booked. Alex is told.")
        #expect(MoveCancelCopy.staysBooked(names: ["Noah"]) == "Noah stays booked.")
    }

    @Test func cantMakeItPrefillsTheFittingReason() {
        #expect(MoveReasonList.prefill(changesTime: true, changesPlace: false).key == "new_time_doesnt_work")
        #expect(MoveReasonList.prefill(changesTime: false, changesPlace: true).key == "new_place_doesnt_work")
        #expect(MoveReasonList.label(key: "sick") == "Sick")
        #expect(MoveReasonList.label(key: "new_time_doesnt_work") == "New time doesn’t work")
        #expect(MoveReasonList.ordered.count == 6)
    }

    @Test func cancelInputCarriesVersionPlayersAndReason() throws {
        let input = CancelBookingInput(bookingId: "bkg_noah", playerIds: ["ply_noah"], version: "v_c1", reasonKey: "sick", note: "Flu")
        let data = try VamoJSON.encoder().encode(input)
        let json = try #require(String(data: data, encoding: .utf8))
        #expect(json.contains("\"version\":\"v_c1\""))
        #expect(json.contains("\"playerIds\":[\"ply_noah\"]"))
        #expect(json.contains("\"reasonKey\":\"sick\""))
        #expect(json.contains("\"note\":\"Flu\""))
    }

    @Test func okAndCantPayloadsCarryVersionAndPlayers() throws {
        let ok = MoveOkInput(changeId: "chg_1", version: "v_a1", playerIds: ["ply_noah"])
        let okJson = try #require(String(data: VamoJSON.encoder().encode(ok), encoding: .utf8))
        #expect(okJson.contains("\"version\":\"v_a1\""))
        #expect(okJson.contains("\"playerIds\":[\"ply_noah\"]"))
        let cant = MoveCantMakeItInput(changeId: "chg_1", version: "v_a1", playerIds: ["ply_noah"], reasonKey: "new_time_doesnt_work")
        let cantJson = try #require(String(data: VamoJSON.encoder().encode(cant), encoding: .utf8))
        #expect(cantJson.contains("\"reasonKey\":\"new_time_doesnt_work\""))
    }

    static func money(_ json: String) throws -> CancelMoney {
        try VamoJSON.decoder().decode(CancelMoney.self, from: Data(json.utf8))
    }

    @Test func lateCardTableMatchesPayNote() throws {
        let money = try Self.money("""
        { "freeUntil": "2026-12-01T02:00:00.000Z", "freeBecause": null,
          "paidCents": 9300, "lateFeeCents": 4500, "cardFeeKeptCents": 300, "prepaidUsed": false,
          "windowHours": 24,
          "back": { "totalCents": 4500, "lines": [{ "way": "card", "method": null, "priceCents": 4500, "cardFeeCents": 0, "lessons": 0 }] } }
        """)
        let scope = MoveCancelScope(kind: "lesson", coachFirst: "Alex", timeZone: "America/Los_Angeles", sessionTitle: "Private lesson", count: 1)
        let q = MoveCancelTable.question(money: money, scope: scope)
        #expect(q.rule == "It’s less than 24 hours away.")
        #expect(q.lines == [
            MoveCancelLine(label: "Paid", value: "$93"),
            MoveCancelLine(label: "Late fee", value: "$45"),
            MoveCancelLine(label: "Card fee", value: "$3 · not given back"),
            MoveCancelLine(label: "Back to your card", value: "$45"),
        ])
        #expect(q.button == "Cancel and get $45 back")
        #expect(MoveCancelTable.title(scope: scope) == "Cancel this lesson?")
    }

    @Test func lateClaimTableMatchesPayNote() throws {
        let money = try Self.money("""
        { "freeUntil": "2026-12-01T02:00:00.000Z", "freeBecause": null,
          "paidCents": 9000, "lateFeeCents": 4500, "cardFeeKeptCents": 0, "prepaidUsed": false,
          "windowHours": 24,
          "back": { "totalCents": 4500, "lines": [{ "way": "if_arrived", "method": "zelle", "priceCents": 4500, "cardFeeCents": 0, "lessons": 0 }] } }
        """)
        let scope = MoveCancelScope(kind: "lesson", coachFirst: "Alex", timeZone: "America/Los_Angeles", sessionTitle: "Private lesson", count: 1)
        let q = MoveCancelTable.question(money: money, scope: scope)
        #expect(q.lines == [
            MoveCancelLine(label: "Reported by Zelle", value: "$90 · waiting for Alex"),
            MoveCancelLine(label: "Late fee", value: "$45"),
            MoveCancelLine(label: "Alex sends back, if it arrived", value: "$45"),
        ])
        #expect(q.button == "Cancel with a $45 late fee")
    }

    @Test func campTogetherTableMatchesPayNote() throws {
        let money = try Self.money("""
        { "freeUntil": "2026-12-14T17:00:00.000Z", "freeBecause": null,
          "paidCents": 15465, "lateFeeCents": 3750, "cardFeeKeptCents": 234, "prepaidUsed": false,
          "windowHours": 24, "feePercent": 50, "remainingBillCents": 26250,
          "back": { "totalCents": 11481, "lines": [{ "way": "card", "method": null, "priceCents": 11481, "cardFeeCents": 0, "lessons": 0 }] } }
        """)
        #expect(money.remainingBillCents == 26250)
        #expect(money.feePercent == 50)
    }

    @Test func freeNotChargedSentenceNamesTheChargeDate() throws {
        let money = try Self.money("""
        { "freeUntil": "2026-12-01T23:00:00.000Z", "freeBecause": "rule",
          "paidCents": 0, "lateFeeCents": 0, "cardFeeKeptCents": 0, "prepaidUsed": false,
          "back": { "totalCents": 0, "lines": [{ "way": "not_charged", "method": null, "priceCents": 9300, "cardFeeCents": 0, "lessons": 0 }] } }
        """)
        let now = try #require(VamoJSON.parseDate("2026-11-30T20:00:00.000Z"))
        let scope = MoveCancelScope(kind: "lesson", coachFirst: "Alex", timeZone: "America/Los_Angeles", now: now, sessionTitle: "Private lesson", count: 1)
        let q = MoveCancelTable.question(money: money, scope: scope)
        #expect(q.rule == "Free to cancel until Tue 3 PM.")
        #expect(q.sentence == "Nothing was paid, and the card charge on Tue, Dec 1 at 3 PM won’t happen.")
        #expect(q.button == "Cancel lesson")
    }

    @Test func latePrepaidRuleAndButtonMatchPayNote() throws {
        let money = try Self.money("""
        { "freeUntil": "2026-12-01T02:00:00.000Z", "freeBecause": null,
          "paidCents": 0, "lateFeeCents": 0, "cardFeeKeptCents": 0, "prepaidUsed": true,
          "windowHours": 24,
          "back": { "totalCents": 0, "lines": [] } }
        """)
        let scope = MoveCancelScope(kind: "lesson", coachFirst: "Alex", timeZone: "America/Los_Angeles", sessionTitle: "Private lesson", count: 1)
        let q = MoveCancelTable.question(money: money, scope: scope)
        #expect(q.rule == "It’s less than 24 hours away, so cancelling now uses up this prepaid lesson. Nothing else is charged.")
        #expect(q.lines.isEmpty)
        #expect(q.button == "Cancel and use up the lesson")
    }

    @Test func perChildLinesMatchPayNote() throws {
        let quote = try VamoJSON.decoder().decode(CancelQuote.self, from: Data(Self.quote.utf8))
        let zone = "America/Los_Angeles"
        let noah = try #require(quote.players.first)
        let now = try #require(VamoJSON.parseDate("2026-11-20T20:00:00.000Z"))
        #expect(MoveCancelTable.childLine(name: "Noah", money: noah.money, timeZone: zone, now: now) == "Noah: free until Fri, Dec 4 at 2 PM · $56.80 back.")
    }

    @Test func whatChangedNamesCampStartFreeEndAndGeneric() throws {
        let zone = "America/Los_Angeles"
        let fresh = try Self.money("""
        { "freeUntil": null, "freeBecause": null,
          "paidCents": 7731, "lateFeeCents": 7500, "cardFeeKeptCents": 231, "prepaidUsed": false,
          "started": true,
          "back": { "totalCents": 0, "lines": [{ "way": "card", "method": null, "priceCents": 0, "cardFeeCents": 0, "lessons": 0 }] } }
        """)
        let old = try Self.money("""
        { "freeUntil": "2026-12-21T17:00:00.000Z", "freeBecause": "rule",
          "paidCents": 7731, "lateFeeCents": 0, "cardFeeKeptCents": 0, "prepaidUsed": false,
          "started": false,
          "back": { "totalCents": 7731, "lines": [{ "way": "card", "method": null, "priceCents": 7500, "cardFeeCents": 231, "lessons": 0 }] } }
        """)
        #expect(MoveWhatChanged.line(old: old, fresh: fresh, kind: "camp", timeZone: zone) == "The camp has started. Nothing was cancelled. The refund is now $0.")
        #expect(MoveWhatChanged.line(old: old, fresh: fresh, kind: "tournament", timeZone: zone) == "The tournament has started. Nothing was cancelled. The refund is now $0.")
        let late = try Self.money("""
        { "freeUntil": "2026-12-01T23:00:00.000Z", "freeBecause": null,
          "paidCents": 9000, "lateFeeCents": 4500, "cardFeeKeptCents": 0, "prepaidUsed": false,
          "started": false,
          "back": { "totalCents": 4500, "lines": [{ "way": "card", "method": null, "priceCents": 4500, "cardFeeCents": 0, "lessons": 0 }] } }
        """)
        let wasFree = try Self.money("""
        { "freeUntil": "2026-12-01T23:00:00.000Z", "freeBecause": "rule",
          "paidCents": 9000, "lateFeeCents": 0, "cardFeeCents": 0, "prepaidUsed": false,
          "started": false,
          "back": { "totalCents": 9000, "lines": [{ "way": "card", "method": null, "priceCents": 9000, "cardFeeCents": 0, "lessons": 0 }] } }
        """)
        #expect(MoveWhatChanged.line(old: wasFree, fresh: late, kind: "lesson", timeZone: zone) == "Free cancelling ended Tue, Dec 1 at 3 PM. Nothing was cancelled. The refund is now $45.")
        #expect(MoveWhatChanged.line(old: late, fresh: late, kind: "lesson", timeZone: zone) == "This booking changed in the meantime. Nothing was cancelled.")
        let unpaidLate = try Self.money("""
        { "freeUntil": "2026-12-01T23:00:00.000Z", "freeBecause": null,
          "paidCents": 0, "lateFeeCents": 4500, "cardFeeKeptCents": 0, "prepaidUsed": false,
          "started": false,
          "back": { "totalCents": 0, "lines": [] } }
        """)
        let unpaidFree = try Self.money("""
        { "freeUntil": "2026-12-01T23:00:00.000Z", "freeBecause": "rule",
          "paidCents": 0, "lateFeeCents": 0, "cardFeeKeptCents": 0, "prepaidUsed": false,
          "started": false,
          "back": { "totalCents": 0, "lines": [] } }
        """)
        #expect(MoveWhatChanged.line(old: unpaidFree, fresh: unpaidLate, kind: "lesson", timeZone: zone) == "Free cancelling ended Tue, Dec 1 at 3 PM. Nothing was cancelled.")
    }

    @Test func noFeeRuleNamesFreeUntilItStarts() throws {
        let money = try Self.money("""
        { "freeUntil": null, "freeBecause": "no_fee",
          "paidCents": 0, "lateFeeCents": 0, "cardFeeKeptCents": 0, "prepaidUsed": false,
          "back": { "totalCents": 0, "lines": [] } }
        """)
        let scope = MoveCancelScope(kind: "lesson", coachFirst: "Alex", timeZone: "America/Los_Angeles", sessionTitle: "Private lesson", count: 1)
        #expect(MoveCancelTable.question(money: money, scope: scope).rule == "Free to cancel until it starts.")
    }

    @Test func prepaidFlowNineLinesMatch() {
        #expect(MoveCancelCopy.prepaidUsedLine(count: 1, left: 5) == "1 prepaid lesson used · 5 left")
        #expect(MoveCancelCopy.prepaidBackLine(count: 1, left: 6) == "1 prepaid lesson is back · 6 left.")
    }

    @Test func bothTitlesNameBothChildren() {
        let both = MoveCancelScope(kind: "group", coachFirst: "Alex", timeZone: "America/Los_Angeles", playerName: "Noah", playerNames: ["Noah", "Leo"], sessionTitle: "Group lesson", count: 2, isTogether: true)
        #expect(MoveCancelTable.title(scope: both) == "Cancel Noah and Leo’s spots in the group lesson?")
        let one = MoveCancelScope(kind: "group", coachFirst: "Alex", timeZone: "America/Los_Angeles", playerName: "Noah", playerNames: ["Noah"], sessionTitle: "Group lesson", count: 1)
        #expect(MoveCancelTable.title(scope: one) == "Cancel Noah’s spot in the group lesson?")
        let selfScope = MoveCancelScope(kind: "group", coachFirst: "Alex", timeZone: "America/Los_Angeles", playerName: "Dave", playerNames: ["Dave"], isSelf: true, sessionTitle: "3.5 Doubles Clinic", count: 1)
        #expect(MoveCancelTable.title(scope: selfScope) == "Cancel your spot in 3.5 Doubles Clinic?")
    }

    @Test func freePrepaidReportedAndUnpaidMatchPayNote() throws {
        let zone = "America/Los_Angeles"
        let scope = MoveCancelScope(kind: "lesson", coachFirst: "Alex", timeZone: zone, sessionTitle: "Private lesson", count: 1)
        let prepaid = try Self.money("""
        { "freeUntil": "2026-12-01T23:00:00.000Z", "freeBecause": "rule",
          "paidCents": 0, "lateFeeCents": 0, "cardFeeKeptCents": 0, "prepaidUsed": false,
          "back": { "totalCents": 0, "lines": [{ "way": "prepaid", "method": null, "priceCents": 0, "cardFeeCents": 0, "lessons": 1 }] } }
        """)
        #expect(MoveCancelTable.question(money: prepaid, scope: scope).sentence == "You get the prepaid lesson back.")
        let reported = try Self.money("""
        { "freeUntil": "2026-12-01T23:00:00.000Z", "freeBecause": "rule",
          "paidCents": 0, "lateFeeCents": 0, "cardFeeKeptCents": 0, "prepaidUsed": false,
          "back": { "totalCents": 9000, "lines": [{ "way": "if_arrived", "method": "venmo", "priceCents": 9000, "cardFeeCents": 0, "lessons": 0 }] } }
        """)
        #expect(MoveCancelTable.question(money: reported, scope: scope).sentence == "If Alex already has the $90, it comes back.")
        let unpaid = try Self.money("""
        { "freeUntil": "2026-12-01T23:00:00.000Z", "freeBecause": "rule",
          "paidCents": 0, "lateFeeCents": 0, "cardFeeKeptCents": 0, "prepaidUsed": false,
          "back": { "totalCents": 0, "lines": [] } }
        """)
        #expect(MoveCancelTable.question(money: unpaid, scope: scope).sentence == "You haven’t paid, so there’s nothing to refund.")
    }

    @Test func movedOrNoFeeNotChargedStaysDateless() throws {
        let zone = "America/Los_Angeles"
        let scope = MoveCancelScope(kind: "lesson", coachFirst: "Alex", timeZone: zone, sessionTitle: "Private lesson", count: 1)
        for because in ["coach_moved", "no_fee"] {
            let money = try Self.money("""
            { "freeUntil": "2026-12-01T23:00:00.000Z", "freeBecause": "\(because)",
              "paidCents": 0, "lateFeeCents": 0, "cardFeeKeptCents": 0, "prepaidUsed": false,
              "back": { "totalCents": 0, "lines": [{ "way": "not_charged", "method": null, "priceCents": 9300, "cardFeeCents": 0, "lessons": 0 }] } }
            """)
            #expect(MoveCancelTable.question(money: money, scope: scope).sentence == "Nothing was paid, and the card won’t be charged.")
        }
    }

    @Test func campBillFirstLineNamesTheDay() throws {
        let start = try #require(VamoJSON.parseDate("2026-12-23T17:00:00.000Z"))
        let end = try #require(VamoJSON.parseDate("2026-12-23T23:00:00.000Z"))
        let money = try Self.money("""
        { "freeUntil": "2026-12-14T17:00:00.000Z", "freeBecause": null,
          "paidCents": 7500, "lateFeeCents": 3750, "cardFeeKeptCents": 0, "prepaidUsed": false,
          "windowHours": 24, "feePercent": 50, "started": false, "remainingBillCents": 26250,
          "back": { "totalCents": 3750, "lines": [{ "way": "off_bill", "method": null, "priceCents": 3750, "cardFeeCents": 0, "lessons": 0 }] } }
        """)
        let scope = MoveCancelScope(kind: "camp", coachFirst: "Alex", timeZone: "America/Los_Angeles", dayStartsAt: start, dayEndsAt: end, sessionTitle: "Winter Junior Camp", count: 1)
        let q = MoveCancelTable.question(money: money, scope: scope)
        #expect(q.rule == "Free cancelling ended Mon, Dec 14 at 9 AM. Alex keeps half of this day’s price.")
        #expect(q.lines == [
            MoveCancelLine(label: "For Wed, Dec 23", value: "$75"),
            MoveCancelLine(label: "Late fee", value: "$37.50"),
            MoveCancelLine(label: "Comes off your bill", value: "$37.50"),
            MoveCancelLine(label: "Remaining camp bill", value: "$262.50 before card fee"),
        ])
        #expect(q.button == "Cancel with a $37.50 late fee")
    }

    @Test func meanwhileLinesMatchPayNote() {
        #expect(MoveCancelCopy.alreadyCancelled(noun: "lesson") == "This lesson was already cancelled. Nothing changed.")
        #expect(MoveCancelCopy.alreadyCancelled(noun: "class") == "This class was already cancelled. Nothing changed.")
        #expect(MoveCancelCopy.startedMeanwhile(coachFirst: "Alex") == "It has started, so it can’t be cancelled here. Message Alex instead.")
    }

    @Test func cutoffFollowsDistanceAndKind() throws {
        let zone = "America/Los_Angeles"
        let day = try #require(VamoJSON.parseDate("2026-12-01T23:00:00.000Z"))
        let sameDay = try #require(VamoJSON.parseDate("2026-12-01T20:00:00.000Z"))
        #expect(MoveWhen.cutoff(day, timeZone: zone, kind: "lesson", now: sameDay) == "today 3 PM")
        let eve = try #require(VamoJSON.parseDate("2026-11-30T20:00:00.000Z"))
        #expect(MoveWhen.cutoff(day, timeZone: zone, kind: "lesson", now: eve) == "Tue 3 PM")
        let far = try #require(VamoJSON.parseDate("2026-11-20T20:00:00.000Z"))
        #expect(MoveWhen.cutoff(day, timeZone: zone, kind: "lesson", now: far) == "Tue, Dec 1 at 3 PM")
        #expect(MoveWhen.cutoff(day, timeZone: zone, kind: "camp", now: eve) == "Tue, Dec 1 at 3 PM")
    }

    @Test func freeCashAtCourtSaysNothingToPay() throws {
        let money = try Self.money("""
        { "freeUntil": "2026-12-01T23:00:00.000Z", "freeBecause": "rule",
          "paidCents": 0, "lateFeeCents": 0, "cardFeeKeptCents": 0, "prepaidUsed": false,
          "back": { "totalCents": 0, "lines": [] } }
        """)
        let scope = MoveCancelScope(kind: "lesson", coachFirst: "Alex", timeZone: "America/Los_Angeles", payMethod: "cash", sessionTitle: "Private lesson", count: 1)
        #expect(MoveCancelTable.question(money: money, scope: scope).sentence == "Nothing to pay.")
    }

    @Test func menuRuleLinePorts() throws {
        let zone = "America/Los_Angeles"
        let free = try Self.money("""
        { "freeUntil": "2026-12-02T23:00:00.000Z", "freeBecause": "window",
          "paidCents": 0, "lateFeeCents": 0, "cardFeeKeptCents": 0, "prepaidUsed": false,
          "back": { "totalCents": 0, "lines": [] } }
        """)
        let now = ISO8601DateFormatter().date(from: "2026-12-01T00:00:00Z")!
        #expect(MoveCancelCopy.menuRuleLine(money: free, coachFirst: "Alex", timeZone: zone, kind: "lesson", now: now) == "Free to cancel until Wed 3 PM.")
        let moved = try Self.money("""
        { "freeUntil": null, "freeBecause": "coach_moved",
          "paidCents": 0, "lateFeeCents": 0, "cardFeeKeptCents": 0, "prepaidUsed": false,
          "back": { "totalCents": 0, "lines": [] } }
        """)
        #expect(MoveCancelCopy.menuRuleLine(money: moved, coachFirst: "Alex", timeZone: zone, kind: "lesson", now: now) == "Alex moved this, so cancelling is free until it starts.")
        let late = try Self.money("""
        { "freeUntil": "2026-12-01T02:00:00.000Z", "freeBecause": null,
          "paidCents": 9300, "lateFeeCents": 4500, "cardFeeKeptCents": 300, "prepaidUsed": false,
          "windowHours": 24,
          "back": { "totalCents": 4500, "lines": [] } }
        """)
        #expect(MoveCancelCopy.menuRuleLine(money: late, coachFirst: "Alex", timeZone: zone, kind: "lesson", now: now) == "It’s less than 24 hours away. Alex charges $45 to cancel now.")
        #expect(MoveCancelCopy.cantMakeItTitle == "Can’t make it?")
    }

    @Test func unpaidBillDayNamesOwed() throws {
        let money = try Self.money("""
        { "freeUntil": "2026-12-14T17:00:00.000Z", "freeBecause": null,
          "paidCents": 0, "owedCents": 15000, "lateFeeCents": 7500, "cardFeeKeptCents": 0, "prepaidUsed": false,
          "remainingBillCents": 22500,
          "back": { "totalCents": 7500, "lines": [{ "way": "off_bill", "method": null, "priceCents": 7500, "cardFeeCents": 0, "lessons": 0 }] } }
        """)
        let scope = MoveCancelScope(kind: "camp", coachFirst: "Alex", timeZone: "America/Los_Angeles", sessionTitle: "Winter Junior Camp", count: 1, forLabel: "Dec 23", takesCards: true)
        let q = MoveCancelTable.question(money: money, scope: scope)
        #expect(q.lines == [
            MoveCancelLine(label: "For Dec 23", value: "$150"),
            MoveCancelLine(label: "Late fee", value: "$75"),
            MoveCancelLine(label: "Comes off your bill", value: "$75"),
            MoveCancelLine(label: "Remaining camp bill", value: "$225 before card fee"),
        ])
    }

    @Test func unpaidLastDayNamesTheFee() throws {
        let money = try Self.money("""
        { "freeUntil": "2026-12-14T17:00:00.000Z", "freeBecause": null,
          "paidCents": 0, "owedCents": 15000, "lateFeeCents": 7500, "cardFeeKeptCents": 0, "prepaidUsed": false,
          "remainingBillCents": 7500,
          "back": { "totalCents": 7500, "lines": [{ "way": "off_bill", "method": null, "priceCents": 7500, "cardFeeCents": 0, "lessons": 0 }] } }
        """)
        let scope = MoveCancelScope(kind: "camp", coachFirst: "Alex", timeZone: "America/Los_Angeles", sessionTitle: "Winter Junior Camp", count: 1, forLabel: "Dec 23", takesCards: true)
        let q = MoveCancelTable.question(money: money, scope: scope)
        #expect(q.lines.contains(MoveCancelLine(label: "Late fee", value: "$75")))
        #expect(q.lines.contains(MoveCancelLine(label: "Remaining camp bill", value: "$75 before card fee")))
    }

    @Test func childLineComesOffTheBill() throws {
        let zone = "America/Los_Angeles"
        let off = try Self.money("""
        { "freeUntil": "2026-12-14T17:00:00.000Z", "freeBecause": null,
          "paidCents": 0, "owedCents": 7500, "lateFeeCents": 3750, "cardFeeKeptCents": 0, "prepaidUsed": false,
          "back": { "totalCents": 3750, "lines": [{ "way": "off_bill", "method": null, "priceCents": 3750, "cardFeeCents": 0, "lessons": 0 }] } }
        """)
        #expect(MoveCancelTable.childLine(name: "Noah", money: off, timeZone: zone) == "Noah: free cancelling ended Mon, Dec 14 at 9 AM · $37.50 comes off your bill.")
        let paid = try Self.money("""
        { "freeUntil": "2026-12-14T17:00:00.000Z", "freeBecause": null,
          "paidCents": 7500, "lateFeeCents": 3750, "cardFeeKeptCents": 0, "prepaidUsed": false,
          "back": { "totalCents": 3750, "lines": [{ "way": "card", "method": null, "priceCents": 3750, "cardFeeCents": 0, "lessons": 0 }] } }
        """)
        #expect(MoveCancelTable.childLine(name: "Noah", money: paid, timeZone: zone) == "Noah: free cancelling ended Mon, Dec 14 at 9 AM · $37.50 back.")
    }

    @Test func movedDaySaysSoWithAWindow() throws {
        let money = try Self.money("""
        { "freeUntil": "2026-12-23T17:00:00.000Z", "freeBecause": "coach_moved",
          "paidCents": 0, "lateFeeCents": 0, "cardFeeKeptCents": 0, "prepaidUsed": false,
          "back": { "totalCents": 0, "lines": [] } }
        """)
        let scope = MoveCancelScope(kind: "camp", coachFirst: "Alex", timeZone: "America/Los_Angeles", sessionTitle: "Winter Junior Camp", count: 1)
        #expect(MoveCancelTable.question(money: money, scope: scope).rule == "Alex moved this, so cancelling is free until it starts.")
    }

    static func campScope(day: Bool = false) -> MoveCancelScope {
        MoveCancelScope(kind: "camp", coachFirst: "Alex", timeZone: "America/Los_Angeles", now: Date(timeIntervalSince1970: 1796080800),
                        dayStartsAt: day ? Date(timeIntervalSince1970: 1796421600) : nil, sessionTitle: "Winter Junior Camp", count: 1,
                        forLabel: day ? nil : "Dec 21 and Dec 23")
    }

    @Test func unpaidLateCampGetsTheBillQuestion() throws {
        let money = try Self.money("""
        { "freeUntil": "2026-12-10T02:00:00.000Z", "freeBecause": null,
          "paidCents": 0, "owedCents": 15000, "lateFeeCents": 7500, "cardFeeKeptCents": 0, "prepaidUsed": false,
          "windowHours": 168, "feePercent": 50, "remainingBillCents": 22500,
          "back": { "totalCents": 7500, "lines": [{ "way": "off_bill", "method": null, "priceCents": 7500, "cardFeeCents": 0, "lessons": 0 }] } }
        """)
        let q = MoveCancelTable.question(money: money, scope: Self.campScope())
        #expect(q.rule.contains("Alex keeps half of the price."))
        #expect(q.lines.map(\.label) == ["For Dec 21 and Dec 23", "Late fee", "Comes off your bill", "Remaining camp bill"])
        #expect(q.lines.map(\.value) == ["$150", "$75", "$75", "$225 before card fee"])
        #expect(q.button == "Cancel with a $75 late fee")
    }

    @Test func unpaidLateTournamentGetsTheBillQuestion() throws {
        let money = try Self.money("""
        { "freeUntil": "2026-12-10T02:00:00.000Z", "freeBecause": null,
          "paidCents": 0, "owedCents": 15000, "lateFeeCents": 7500, "cardFeeKeptCents": 0, "prepaidUsed": false,
          "windowHours": 168, "feePercent": 50, "remainingBillCents": 22500,
          "back": { "totalCents": 7500, "lines": [{ "way": "off_bill", "method": null, "priceCents": 7500, "cardFeeCents": 0, "lessons": 0 }] } }
        """)
        let scope = MoveCancelScope(kind: "tournament", coachFirst: "Alex", timeZone: "America/Los_Angeles", now: Date(timeIntervalSince1970: 1796080800), sessionTitle: "Fremont Open", count: 1)
        let q = MoveCancelTable.question(money: money, scope: scope)
        #expect(q.rule.contains("Alex keeps half of the price."))
        #expect(q.lines.last?.label == "Remaining tournament bill")
        #expect(q.button == "Cancel with a $75 late fee")
    }

    @Test func theShareOfAWholeSignupComesFromTheAmounts() throws {
        func rule(owed: Int, late: Int, percent: Int = 50, way: String = "off_bill", paid: Int = 0) throws -> String {
            let money = try Self.money("""
            { "freeUntil": "2026-12-16T17:00:00.000Z", "freeBecause": null,
              "paidCents": \(paid), "owedCents": \(owed), "lateFeeCents": \(late), "cardFeeKeptCents": 0, "prepaidUsed": false,
              "windowHours": 168, "feePercent": \(percent), "remainingBillCents": 0,
              "back": { "totalCents": \(owed - late), "lines": [{ "way": "\(way)", "method": null, "priceCents": \(owed - late), "cardFeeCents": 0, "lessons": 0 }] } }
            """)
            return CampWholeCancel.question(money: money, coachFirst: "Alex", timeZone: "America/Los_Angeles", now: Date(timeIntervalSince1970: 1797800000)).rule
        }
        let ended = "Free cancelling ended Wed, Dec 16 at 9 AM."
        #expect(try rule(owed: 15000, late: 7500) == "\(ended) Alex keeps half of the price.")
        #expect(try rule(owed: 15000, late: 3750) == "\(ended) Alex keeps 25% of the price.")
        #expect(try rule(owed: 30000, late: 11250) == "\(ended) Alex keeps 38% of the price.")
        #expect(try rule(owed: 15000, late: 3750, way: "coach_sends", paid: 15000) == "\(ended) Alex keeps 25% of the price.")
        #expect(try rule(owed: 15000, late: 3750, way: "if_arrived") == "\(ended) Alex keeps 25% of the price.")
        #expect(try rule(owed: 15000, late: 15000, percent: 100) == "\(ended) Alex keeps the full price.")
        #expect(try rule(owed: 15000, late: 7500, percent: 100) == "\(ended) Alex keeps half of the price.")
    }

    @Test func oneDayKeepsTheWordsForTheDay() throws {
        let money = try Self.money("""
        { "freeUntil": "2026-12-16T17:00:00.000Z", "freeBecause": null,
          "paidCents": 0, "owedCents": 7500, "lateFeeCents": 3750, "cardFeeKeptCents": 0, "prepaidUsed": false,
          "windowHours": 168, "feePercent": 50,
          "back": { "totalCents": 3750, "lines": [{ "way": "off_bill", "method": null, "priceCents": 3750, "cardFeeCents": 0, "lessons": 0 }] } }
        """)
        #expect(MoveCancelTable.question(money: money, scope: Self.campScope(day: true)).rule.hasSuffix("Alex keeps half of this day’s price."))
    }

    @Test func fullFeeCampKeepsTheButton() throws {
        let money = try Self.money("""
        { "freeUntil": "2026-12-10T02:00:00.000Z", "freeBecause": null,
          "paidCents": 0, "owedCents": 15000, "lateFeeCents": 15000, "cardFeeKeptCents": 0, "prepaidUsed": false,
          "windowHours": 168, "feePercent": 100, "remainingBillCents": 15000,
          "back": { "totalCents": 0, "lines": [{ "way": "off_bill", "method": null, "priceCents": 0, "cardFeeCents": 0, "lessons": 0 }] } }
        """)
        let q = MoveCancelTable.question(money: money, scope: Self.campScope())
        #expect(q.lines.map(\.value).contains("$0"))
        #expect(q.button == "Cancel with a $150 late fee")
    }

    @Test func timelyUnpaidCampNamesWhatIsLeft() throws {
        let money = try Self.money("""
        { "freeUntil": "2027-01-15T02:00:00.000Z", "freeBecause": "window",
          "paidCents": 0, "owedCents": 15000, "lateFeeCents": 0, "cardFeeKeptCents": 0, "prepaidUsed": false,
          "windowHours": 168, "feePercent": 50, "remainingBillCents": 15000,
          "back": { "totalCents": 15000, "lines": [{ "way": "off_bill", "method": null, "priceCents": 15000, "cardFeeCents": 0, "lessons": 0 }] } }
        """)
        #expect(MoveCancelTable.question(money: money, scope: Self.campScope()).sentence == "$150 comes off your bill. $150 is left to pay.")
        #expect(MoveCancelTable.question(money: money, scope: Self.campScope(day: true)).sentence == "$150 comes off your bill. $150 is left to pay.")
    }

    @Test func reportedCampKeepsTheCampRule() throws {
        let money = try Self.money("""
        { "freeUntil": "2026-12-10T02:00:00.000Z", "freeBecause": null,
          "paidCents": 0, "owedCents": 15000, "lateFeeCents": 7500, "cardFeeKeptCents": 0, "prepaidUsed": false,
          "windowHours": 168, "feePercent": 50,
          "back": { "totalCents": 7500, "lines": [{ "way": "if_arrived", "method": "venmo", "priceCents": 7500, "cardFeeCents": 0, "lessons": 0 }] } }
        """)
        let q = MoveCancelTable.question(money: money, scope: Self.campScope())
        #expect(q.rule.contains("Alex keeps half of the price."))
        #expect(q.lines.first?.label == "Reported by Venmo")
        #expect(q.button == "Cancel with a $75 late fee")
    }

    @Test func aReportedCampNamesThePartThatIsCancelled() throws {
        let money = try Self.money("""
        { "freeUntil": "2026-12-10T02:00:00.000Z", "freeBecause": null,
          "paidCents": 0, "owedCents": 7500, "reportedCents": 15000, "lateFeeCents": 3750, "cardFeeKeptCents": 0, "prepaidUsed": false,
          "windowHours": 168, "feePercent": 50,
          "back": { "totalCents": 3750, "lines": [{ "way": "if_arrived", "method": "venmo", "priceCents": 3750, "cardFeeCents": 0, "lessons": 0 }] } }
        """)
        let q = MoveCancelTable.question(money: money, scope: Self.campScope())
        #expect(q.lines == [
            MoveCancelLine(label: "Reported by Venmo", value: "$150 · waiting for Alex"),
            MoveCancelLine(label: "For Dec 21 and Dec 23", value: "$75"),
            MoveCancelLine(label: "Late fee", value: "$37.50"),
            MoveCancelLine(label: "Alex sends back, if it arrived", value: "$37.50"),
        ])
    }
}
