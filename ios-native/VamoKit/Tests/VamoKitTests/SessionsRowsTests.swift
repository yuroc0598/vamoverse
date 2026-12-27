import Testing
@testable import VamoKit
import Foundation

private func offered(_ id: String, kind: String = "private", counterpart: String? = "Alex Rivera", total: Int = 5000, start: String = "2026-12-18T17:00:00.000Z", end: String = "2026-12-18T18:00:00.000Z") throws -> OfferedSession {
    let cp = counterpart.map { "\"counterpart\":\"\($0)\"," } ?? ""
    let json = """
    {"id":"\(id)","offeringId":"off_1","title":"Paid hitting","kind":"\(kind)","startsAt":"\(start)","endsAt":"\(end)","timezone":"America/Los_Angeles","totalCents":\(total),\(cp)"bookingAmountCents":5000}
    """
    return try APIClient.decode(Data(json.utf8), status: 200, label: "offered")
}

struct SessionsRowsTests {
    @Test func offeredDecodesWithLiveBookerOrNull() throws {
        let solo = try offered("s1")
        #expect(solo.isOneToOne && solo.counterpart == "Alex Rivera" && solo.hasIncome)
        #expect(solo.bookingAmountCents == 5000 && solo.totalCents == 5000)
        let group = try offered("s2", kind: "group", counterpart: nil, total: 12000)
        #expect(!group.isOneToOne && group.counterpart == nil && group.hasIncome)
        let free = try offered("s3", counterpart: nil, total: 0)
        #expect(!free.hasIncome)
        #expect(try offered("s4", kind: "hitting").isOneToOne)
    }

    @Test func timeRangeFormats() {
        let zone = TimeZone(identifier: "America/Los_Angeles")!
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = zone
        func at(_ h: Int, _ m: Int = 0) -> Date { cal.date(from: DateComponents(year: 2026, month: 12, day: 18, hour: h, minute: m))! }
        #expect(SessionsRows.timeRange(start: at(9), end: at(10), timeZone: zone) == "9–10 AM")
        #expect(SessionsRows.timeRange(start: at(14), end: at(15), timeZone: zone) == "2–3 PM")
        #expect(SessionsRows.timeRange(start: at(11), end: at(13), timeZone: zone) == "11 AM–1 PM")
        #expect(SessionsRows.timeRange(start: at(9, 30), end: at(10), timeZone: zone) == "9:30–10 AM")
        let line = SessionsRows.detailLine(start: at(9), end: at(10), timeZone: zone, prefix: "Next:")
        #expect(line == "Next: Fri, Dec 18 · 9–10 AM")
        #expect(SessionsRows.detailLine(start: at(16), end: at(17), timeZone: zone) == "Fri, Dec 18 · 4–5 PM")
    }

    @Test func priceFreeRemovesAmounts() {
        #expect(SessionsRows.priceFree("Sun, Fri · 4:00 – 5:00 PM · $90") == "Sun, Fri · 4:00 – 5:00 PM")
        #expect(SessionsRows.priceFree("$1,200 total") == "total")
        #expect(SessionsRows.priceFree("Free cancellation") == "Free cancellation")
        #expect(!SessionsRows.priceFree("4:30 PM · $90 · 1 kid").contains("$"))
    }

    @Test func serviceLabels() {
        #expect(SessionsRows.serviceLabel(kind: "hitting") == "Paid hitting")
        #expect(SessionsRows.serviceLabel(kind: "private") == "Private lesson")
    }

    @Test func serviceLabelCoversAllFourKinds() {
        #expect(SessionsRows.serviceLabel(kind: "hitting") == "Paid hitting")
        #expect(SessionsRows.serviceLabel(kind: "private") == "Private lesson")
        #expect(SessionsRows.serviceLabel(kind: "semi_private") == "Group lesson")
        #expect(SessionsRows.serviceLabel(kind: "group") == "Group lesson")
    }
}
