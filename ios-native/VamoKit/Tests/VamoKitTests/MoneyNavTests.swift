import Foundation
import Testing
@testable import VamoKit

struct MoneyNavTests {
    @Test func aProviderWithNothingToPayHasOnlyYouGetPaidSoNoSelectorShows() {
        let shown = MoneyNav.showsPicker(isProvider: true, pays: false)
        #expect(shown == false)
    }

    @Test func aProviderWhoAlsoPaysKeepsTheYouGetPaidAndYouPaySelector() {
        let shown = MoneyNav.showsPicker(isProvider: true, pays: true)
        #expect(shown)
    }

    @Test func aNonProviderNeverGetsTheSelector() {
        let withPayments = MoneyNav.showsPicker(isProvider: false, pays: true)
        let without = MoneyNav.showsPicker(isProvider: false, pays: false)
        #expect(withPayments == false)
        #expect(without == false)
    }

    @Test func everyHowYouGetPaidDeepLinkStillOpensTheExistingEditor() {
        for link in ["/money#how", "/money#venmo", "/money#zelle", "/money#cash", "/settings/getting-paid"] {
            let destination = AppLink.parse(link)
            #expect(destination == .gettingPaid)
        }
        let card = AppLink.parse("/money#card")
        #expect(card == .payouts(returned: false))
    }
}
