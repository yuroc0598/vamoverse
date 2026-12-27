import Foundation
import Testing
@testable import VamoKit

struct FormattingTests {
    struct Vector: Decodable {
        let args: [JSONValue]
        let out: JSONValue
    }

    struct Vectors: Decodable {
        struct Cases: Decodable { let cases: [Vector] }
        let formatMoney: [Vector]
        let priceLabel: [Vector]
        let levelLabel: [Vector]
        let seatsLabel: [Vector]
        let coachSeatsLabel: [Vector]
        let policyLabel: [Vector]
        let certificationLabel: [Vector]
        let monthLabel: [Vector]
        let ratingLabel: [Vector]
        let levelLimitLabel: [Vector]
        let eventDateRange: [Vector]
        let refundRuleLabel: [Vector]
        let ageRangeLabel: [Vector]
        let priceFromLabel: [Vector]
        let formatDateTime: [Vector]
        let formatDate: Cases
        let formatTime: [Vector]
        let formatDayHeading: [Vector]
        let formatSessionRange: [Vector]
    }

    static let vectors: Vectors = {
        struct File: Decodable { let vectors: Vectors }
        let data = try! Data(contentsOf: Labels.resourceURL!)
        return try! JSONDecoder().decode(File.self, from: data).vectors
    }()

    func int(_ value: JSONValue) -> Int {
        guard case .number(let n) = value else { Issue.record("not a number: \(value)"); return 0 }
        return Int(n)
    }

    func double(_ value: JSONValue) -> Double? {
        if case .number(let n) = value { return n }
        return nil
    }

    func string(_ value: JSONValue) -> String? {
        if case .string(let s) = value { return s }
        return nil
    }

    func strings(_ value: JSONValue) -> [String] {
        guard case .array(let items) = value else { Issue.record("not an array: \(value)"); return [] }
        return items.compactMap(string)
    }

    func date(_ value: JSONValue) -> Date {
        VamoJSON.parseDate(string(value)!)!
    }

    @Test func money() {
        for v in Self.vectors.formatMoney { #expect(VamoFormat.money(int(v.args[0])) == string(v.out), "\(v.args)") }
    }

    @Test func priceFillRoundTrips() {
        #expect(MoneyParse.dollars(6250) == "62.50")
        #expect(MoneyParse.cents("62.50") == 6250)
        #expect(MoneyParse.dollars(4500) == "45")
        for cents in [1, 99, 100, 101, 6250, 10000, 12345] {
            #expect(MoneyParse.cents(MoneyParse.dollars(cents)) == cents, "\(cents)")
        }
    }

    @Test func zoneShortNamesTheCoast() {
        #expect(VamoFormat.zoneShort("America/Los_Angeles") == "Pacific")
        #expect(VamoFormat.zoneShort("America/New_York") == "Eastern")
        #expect(VamoFormat.zoneShort("America/Chicago") == "Central")
    }

    @Test func weekdayMonthDayTime() {
        let when = VamoJSON.parseDate("2026-12-10T02:00:00.000Z")!
        #expect(VamoFormat.weekdayMonthDayTime(when, timeZone: "America/Los_Angeles") == "Wed Dec 9, 6:00 PM")
    }

    @Test func ratingShortOmitsTheSource() {
        #expect(VamoFormat.ratingShort(Rating(system: "ntrp", value: 3.5, source: "self_reported")) == "NTRP 3.5")
        #expect(VamoFormat.levelShortSummary(ratings: [Rating(system: "utr", value: 11.2, source: "verified")], tier: nil) == "utr 11.2")
        #expect(VamoFormat.levelShortFirst(ratings: [Rating(system: "utr", value: 10.5, source: "verified"), Rating(system: "ntrp", value: 5, source: "self_reported")], tier: nil) == "utr 10.5")
        #expect(VamoFormat.levelShortFirst(ratings: nil, tier: "intermediate") == Labels.shared.tier("intermediate"))
    }

    @Test func priceLabels() {
        for v in Self.vectors.priceLabel {
            #expect(VamoFormat.priceLabel(cents: int(v.args[0]), methods: strings(v.args[1])) == string(v.out), "\(v.args)")
        }
    }

    @Test func levelLabels() {
        for v in Self.vectors.levelLabel {
            let label = VamoFormat.levelLabel(system: string(v.args[0]), min: double(v.args[1]), max: double(v.args[2]))
            #expect(label == string(v.out), "\(v.args)")
        }
    }

    @Test func seatsLabels() {
        for v in Self.vectors.seatsLabel {
            #expect(VamoFormat.seatsLabel(taken: int(v.args[0]), capacity: int(v.args[1]), waitlist: int(v.args[2])) == string(v.out), "\(v.args)")
        }
    }

    @Test func coachSeatsLabels() {
        #expect(!Self.vectors.coachSeatsLabel.isEmpty)
        for v in Self.vectors.coachSeatsLabel {
            #expect(VamoFormat.coachSeatsLabel(taken: int(v.args[0]), capacity: int(v.args[1]), waitlist: int(v.args[2]), invited: int(v.args[3])) == string(v.out), "\(v.args)")
        }
    }

    @Test func certificationLabels() {
        #expect(!Self.vectors.certificationLabel.isEmpty)
        for v in Self.vectors.certificationLabel {
            let c = v.args[0]
            let level = c["level"].flatMap(string)
            let expires = c["expiresOn"].flatMap(string)
            #expect(VamoFormat.certificationLabel(name: string(c["name"]!)!, level: level, yearEarned: int(c["yearEarned"]!), expiresOn: expires) == string(v.out), "\(v.args)")
        }
    }

    @Test func ratingAndLevelLimitLabels() throws {
        #expect(!Self.vectors.ratingLabel.isEmpty && !Self.vectors.levelLimitLabel.isEmpty)
        for v in Self.vectors.ratingLabel {
            let r = Rating(system: string(v.args[0]["system"]!)!, value: double(v.args[0]["value"]!)!, source: string(v.args[0]["source"]!)!)
            #expect(VamoFormat.ratingLabel(r) == string(v.out), "\(v.args)")
        }
        for v in Self.vectors.levelLimitLabel {
            var tiers: [String]?
            if case .array(let items) = v.args[3] { tiers = items.compactMap(string) }
            let label = VamoFormat.levelLimitLabel(system: string(v.args[0]), min: double(v.args[1]), max: double(v.args[2]), tiers: tiers)
            #expect(label == string(v.out), "\(v.args)")
        }
    }

    @Test func eventLabels() {
        for v in Self.vectors.eventDateRange { #expect(VamoFormat.eventDateRange(string(v.args[0])!, string(v.args[1])!) == string(v.out), "\(v.args)") }
        for v in Self.vectors.refundRuleLabel { #expect(VamoFormat.refundRuleLabel(fullRefundDaysBefore: int(v.args[0]), lateRefundPct: int(v.args[1])) == string(v.out), "\(v.args)") }
        for v in Self.vectors.ageRangeLabel {
            #expect(VamoFormat.ageRangeLabel(min: double(v.args[0]).map { Int($0) }, max: double(v.args[1]).map { Int($0) }) == string(v.out), "\(v.args)")
        }
        for v in Self.vectors.priceFromLabel { #expect(VamoFormat.priceFromLabel(cents: int(v.args[0]), methods: strings(v.args[1])) == string(v.out), "\(v.args)") }
    }

    @Test func monthLabels() {
        #expect(!Self.vectors.monthLabel.isEmpty)
        for v in Self.vectors.monthLabel { #expect(VamoFormat.monthLabel(string(v.args[0])!) == string(v.out), "\(v.args)") }
    }

    @Test func policyLabels() {
        for v in Self.vectors.policyLabel {
            #expect(VamoFormat.policyLabel(windowHours: int(v.args[0]), lateFeePct: int(v.args[1]), noShowPct: int(v.args[2])) == string(v.out), "\(v.args)")
        }
    }

    @Test func datesAndTimesInTheSessionTimeZone() {
        let v = Self.vectors
        #expect(v.formatSessionRange.count >= 40)
        for c in v.formatDateTime { #expect(VamoFormat.dateTime(date(c.args[0]), timeZone: string(c.args[1])!) == string(c.out), "\(c.args)") }
        for c in v.formatDate.cases { #expect(VamoFormat.date(date(c.args[0]), timeZone: string(c.args[1])!) == string(c.out), "\(c.args)") }
        for c in v.formatTime { #expect(VamoFormat.time(date(c.args[0]), timeZone: string(c.args[1])!) == string(c.out), "\(c.args)") }
        for c in v.formatDayHeading { #expect(VamoFormat.dayHeading(date(c.args[0]), timeZone: string(c.args[1])!) == string(c.out), "\(c.args)") }
        for c in v.formatSessionRange {
            let range = VamoFormat.sessionRange(start: date(c.args[0]), end: date(c.args[1]), timeZone: string(c.args[2])!)
            #expect(range == string(c.out), "\(c.args)")
        }
    }

    @Test func labelMapsFallBackToTheRawKeyLikeTheWeb() {
        let labels = Labels.shared
        #expect(labels.offeringKind("group") == "Group lesson")
        #expect(labels.bookingStatus("held") == "Pay to keep your spot")
        #expect(labels.rosterStatus("requested") == .init(label: "Asking to join", variant: "warning"))
        #expect(labels.rosterPayment("none") == "")
        #expect(labels.bookingStatus("brand_new") == "brand_new")
        #expect(labels.weekdays.count == 7)
    }
}
