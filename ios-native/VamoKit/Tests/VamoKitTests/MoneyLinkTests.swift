import Foundation
import Testing
@testable import VamoKit

struct MoneyLinkTests {
    @Test func theSummaryLinkIsNeverProducedByParsingAnyPath() {
        let paths = ["/money", "/money#how", "/money#venmo", "/money#zelle", "/money#cash", "/money#card", "/money/how-i-get-paid", "/settings/getting-paid", "/settings/payouts", "vamoverse://money"]
        for path in paths {
            let parsed = AppLink.parse(path)
            for host in [MoneyHost.money(month: nil), .money(month: "2026-11"), .payments] {
                #expect(parsed != AppLink.howIGetPaid(from: host))
                #expect(parsed != AppLink.howIGetPaidEditor(from: host))
            }
        }
    }

    @Test func theInAppSummaryAndEditorKeepTheTrackingKeyAndNameOfEveryHostTheyAreOpenedFrom() {
        let hosts: [MoneyHost] = [.money(month: nil), .money(month: "2026-11"), .payments]
        for host in hosts {
            let origin = host.link
            let before = origin.activityScreen
            let summary = AppLink.howIGetPaid(from: host)
            let editor = AppLink.howIGetPaidEditor(from: host)
            let summaryPath = summary.path
            let editorPath = editor.path
            let originPath = origin.path
            #expect(summaryPath == originPath)
            #expect(editorPath == originPath)
            let summaryScreen = summary.activityScreen
            let editorScreen = editor.activityScreen
            #expect(summaryScreen.name == before.name && summaryScreen.props == before.props)
            #expect(editorScreen.name == before.name && editorScreen.props == before.props)
        }
    }

    @Test func theHostTypesMapToTheExistingLinks() {
        let plain = MoneyHost.money(month: nil).link
        let month = MoneyHost.money(month: "2026-11").link
        let payments = MoneyHost.payments.link
        #expect(plain == AppLink.money(month: nil))
        #expect(month == AppLink.money(month: "2026-11"))
        #expect(payments == AppLink.payments)
    }

    @Test func theProviderPaymentsHostKeepsItsOwnScreenNameNotMoney() {
        let payments = AppLink.payments.activityScreen
        let money = AppLink.money(month: nil).activityScreen
        let summary = AppLink.howIGetPaid(from: .payments).activityScreen
        let editor = AppLink.howIGetPaidEditor(from: .payments).activityScreen
        #expect(payments.name != money.name)
        #expect(summary.name == payments.name)
        #expect(editor.name == payments.name)
    }

    @Test func theMonthHostKeepsTheMoneyNameAndTheMonthPath() {
        let month = AppLink.money(month: "2026-11")
        let summary = AppLink.howIGetPaid(from: .money(month: "2026-11"))
        let monthPath = month.path
        let summaryPath = summary.path
        #expect(summaryPath == monthPath)
        #expect(summary.activityScreen.name == month.activityScreen.name)
        #expect(monthPath != AppLink.money(month: nil).path)
    }

    @Test func theRealGettingPaidAndPayoutsRoutesKeepTheirOwnActivityScreens() {
        let money = AppLink.money(month: nil).activityScreen
        let gettingPaid = AppLink.gettingPaid.activityScreen
        let payouts = AppLink.payouts(returned: false).activityScreen
        #expect(gettingPaid.name != money.name)
        #expect(payouts.name != money.name)
        #expect(gettingPaid.name != payouts.name)
    }

    @Test func theExistingEditorAndPayoutsRoutesAreUnchanged() {
        let gettingPaid = AppLink.gettingPaid.path
        let payouts = AppLink.payouts(returned: false).path
        #expect(gettingPaid == "/settings/getting-paid")
        #expect(payouts == "/settings/payouts")
        let deepLink = AppLink.parse("/settings/getting-paid")
        let card = AppLink.parse("/money#card")
        #expect(deepLink == AppLink.gettingPaid)
        #expect(card == AppLink.payouts(returned: false))
    }

    @Test func theSummaryRowsPushByValueSoEveryLinkOnTheStackIsPathTracked() {
        let card = HowIGetPaid.link(for: "card")
        #expect(card == HowIGetPaid.Link.payouts)
        let venmo = HowIGetPaid.link(for: "venmo")
        #expect(venmo == HowIGetPaid.Link.none)
    }
}
