import Foundation
import Testing
@testable import VamoKit

struct ConfirmAllTotalsTests {
    private func decode(_ json: String) throws -> BookingDetail.ConfirmAll {
        try JSONDecoder().decode(BookingDetail.ConfirmAll.self, from: Data(json.utf8))
    }

    @Test func nilPreferredSingleMethodResolvesItsEntry() throws {
        let all = try decode("""
        {"count":5,"allLabel":"Confirm all 5 lessons","oneLabel":"Confirm Dec 3 only",
         "subtotalCents":45000,"feeCents":0,"totalCents":45000,"method":null,"even":true,"unitCents":9000,
         "series":[{"method":"venmo","totalCents":45000,"feeCents":0,"unitCents":9000,"even":true}]}
        """)
        #expect(all.count == 5)
        let entry = all.series?.first(where: { $0.method == "venmo" })
        #expect(entry?.totalCents == 45000)
        #expect(entry?.unitCents == 9000)
    }

    @Test func methodSwitchResolvesThatMethodsQuote() throws {
        let all = try decode("""
        {"count":2,"allLabel":"Confirm all 2 lessons","oneLabel":"Confirm one",
         "subtotalCents":12000,"feeCents":0,"totalCents":12000,"method":"cash","even":true,"unitCents":6000,
         "series":[{"method":"card","totalCents":13000,"feeCents":1000,"unitCents":6500,"even":true},
                   {"method":"venmo","totalCents":12000,"feeCents":0,"unitCents":6000,"even":true},
                   {"method":"cash","totalCents":12000,"feeCents":0,"unitCents":6000,"even":true}]}
        """)
        #expect(all.series?.first(where: { $0.method == "card" })?.totalCents == 13000)
        #expect(all.series?.first(where: { $0.method == "cash" })?.totalCents == 12000)
    }

    @Test func unevenSeriesCarriesTotalOnly() throws {
        let all = try decode("""
        {"count":2,"allLabel":"Confirm all 2 lessons","oneLabel":"Confirm one",
         "subtotalCents":15000,"feeCents":0,"totalCents":15000,"method":"venmo","even":false,"unitCents":null,
         "series":[{"method":"venmo","totalCents":15000,"feeCents":0,"unitCents":null,"even":false}]}
        """)
        let entry = all.series?.first(where: { $0.method == "venmo" })
        #expect(entry?.even == false)
        #expect(entry?.unitCents == nil)
        #expect(entry?.totalCents == 15000)
    }

    @Test func oldResponseWithoutTotalsStillDecodes() throws {
        let all = try decode("""
        {"count":5,"allLabel":"Confirm all 5 lessons","oneLabel":"Confirm Dec 3 only"}
        """)
        #expect(all.count == 5)
        #expect(all.series == nil)
        #expect(all.totalCents == nil)
    }
}
