import Foundation
import Testing
@testable import VamoKit

struct HowIGetPaidTests {
    private func paid(venmo: String? = "alex-rivera", venmoQr: String? = nil, zelle: String? = "alex@example.test", zelleQr: String? = nil, cash: Bool = true, card: Bool = true, ready: Bool = true, extra: String = "") throws -> GetPaid {
        func s(_ v: String?) -> String { v.map { "\"\($0)\"" } ?? "null" }
        let json = #"""
        {"venmoHandle":\#(s(venmo)),"venmoQr":\#(s(venmoQr)),"zelleQr":\#(s(zelleQr)),"zelleContact":\#(s(zelle)),"takesCash":\#(cash),
         "methodChoices":[{"value":"venmo","allowed":\#(venmo != nil),"reason":null,"message":null},{"value":"card","allowed":\#(card),"reason":\#(card ? "null" : "\"payouts_not_connected\""),"message":null}],
         "methods":[
           {"method":"venmo","on":\#(venmo != nil),"summary":\#(s(venmo.map { "@\($0)" } ?? "Not set")),"hasQr":\#(venmoQr != nil),"reason":null},
           {"method":"zelle","on":\#(zelle != nil || zelleQr != nil),"summary":\#(s(zelle ?? (zelleQr != nil ? "QR code only" : "Not set"))),"hasQr":\#(zelleQr != nil),"reason":null},
           {"method":"card","on":\#(card),"summary":\#(s(card ? "Payouts connected" : "Payouts not connected")),"hasQr":false,"reason":\#(card ? "null" : "\"payouts_not_connected\"")},
           {"method":"cash","on":\#(cash),"summary":\#(s(cash ? "On" : "Off")),"hasQr":false,"reason":null}\#(extra)],
         "ready":\#(ready)}
        """#
        return try VamoJSON.decoder().decode(GetPaid.self, from: Data(json.utf8))
    }

    @Test func decodesTheProviderPayHowGetShape() throws {
        let value = try paid()
        #expect(value.methods.map(\.method) == ["venmo", "zelle", "card", "cash"])
        #expect(value.payHow.venmoHandle == "alex-rivera" && value.payHow.zelleContact == "alex@example.test")
        #expect(value.takesCash && value.ready)
        #expect(value.payHow.methodChoices.map(\.value) == ["venmo", "card"])
    }

    @Test func rowsFollowTheTourOrderAndTitlesWithTheServersSummaries() throws {
        let rows = HowIGetPaid.rows(try paid())
        #expect(rows.map(\.title) == ["Venmo", "Zelle", "Card", "Cash at court"])
        #expect(rows.map(\.summary) == ["@alex-rivera", "alex@example.test", "Payouts connected", "Cash at court"])
        let allOn = rows.allSatisfy { $0.on }
        #expect(allOn)
    }

    @Test func cashOnReadsCashAtCourtPerFrame46() throws {
        let rows = HowIGetPaid.rows(try paid())
        #expect(rows.first { $0.id == "cash" }?.summary == "Cash at court")
    }

    @Test func offMethodsKeepTheServersWordingAndNeverInventAnything() throws {
        let rows = HowIGetPaid.rows(try paid(venmo: nil, zelle: nil, cash: false, card: false))
        #expect(rows.map(\.summary) == ["Not set", "Not set", "Payouts not connected", "Off"])
        #expect(rows.allSatisfy { !$0.on && $0.qr == nil })
    }

    @Test func aQrIsShownOnlyWhenTheServerSaysItHasOneAndSendsItsContent() throws {
        let with = HowIGetPaid.rows(try paid(venmoQr: "https://venmo.example.test/u/alex", zelleQr: "zelle-payload"))
        #expect(with[0].qr == "https://venmo.example.test/u/alex" && with[1].qr == "zelle-payload")
        #expect(with[2].qr == nil && with[3].qr == nil)
        let without = HowIGetPaid.rows(try paid())
        #expect(without.allSatisfy { $0.qr == nil })
        let m1 = try paid(zelle: nil, zelleQr: "x")
        #expect(HowIGetPaid.rows(m1)[1].summary == "QR code only")
    }

    @Test func theSetupStampIsNotEligibilityAndNeverChangesTheRows() throws {
        let stamped = HowIGetPaid.rows(try paid(ready: true))
        let unstamped = HowIGetPaid.rows(try paid(ready: false))
        #expect(stamped == unstamped)
        let m2 = try paid(ready: false)
        #expect(m2.ready == false)
    }

    @Test func aMethodTheServerAddsLaterStillDecodesAndIsTitledPlainly() throws {
        let rows = HowIGetPaid.rows(try paid(extra: #",{"method":"check","on":false,"summary":"Off","hasQr":false,"reason":null}"#))
        #expect(rows.count == 5 && rows[4].title == "Check" && rows[4].summary == "Off" && rows[4].qr == nil)
    }

    @Test func theSubtitleListsOnlyEnabledMethodsInOrderWithCashShortened() throws {
        let m3 = try paid()
        #expect(HowIGetPaid.subtitle(m3) == "Venmo · Zelle · Card · Cash")
        let m4 = try paid(venmo: nil, cash: false, card: false)
        #expect(HowIGetPaid.subtitle(m4) == "Zelle")
        let m5 = try paid(venmo: nil, zelle: nil, cash: true, card: false)
        #expect(HowIGetPaid.subtitle(m5) == "Cash")
    }

    @Test func noMethodsOnlyAppearsForAConfirmedEmptyResult() throws {
        #expect(HowIGetPaid.subtitle(nil) == nil)
        let m6 = try paid(venmo: nil, zelle: nil, cash: false, card: false)
        #expect(HowIGetPaid.subtitle(m6) == "No methods")
    }

    @Test func detailRowsKeepCashAtCourtWhileTheSubtitleSaysCash() throws {
        let m7 = try paid()
        #expect(HowIGetPaid.rows(m7).map(\.title).last == "Cash at court")
        #expect(HowIGetPaid.subtitleTitle(for: "cash") == "Cash")
        #expect(HowIGetPaid.title(for: "cash") == "Cash at court")
    }

    @Test func onlyCardLinksToPayoutsAndVenmoZelleShareOneEditLink() throws {
        let rows = HowIGetPaid.rows(try paid())
        #expect(rows.map { HowIGetPaid.link(for: $0.id) } == [.none, .none, .payouts, .none])
        #expect(HowIGetPaid.showsSharedEdit(rows))
        #expect(HowIGetPaid.editMethodsTitle == "Edit payment methods")
        let onlyCardCash = rows.filter { ["card", "cash"].contains($0.id) }
        #expect(HowIGetPaid.showsSharedEdit(onlyCardCash) == false)
        #expect(HowIGetPaid.link(for: "check") == .none)
    }

    @Test func aPayerShapedAnswerWithoutTheProviderFieldsDoesNotDecode() {
        let json = #"{"venmoHandle":"x","venmoQr":null,"zelleQr":null,"zelleContact":null,"methodChoices":[]}"#
        let decoded = try? VamoJSON.decoder().decode(GetPaid.self, from: Data(json.utf8))
        #expect(decoded == nil)
    }

    @Test func theEntryAndTheReadFollowTheLiveSessionNotAConstructorDefault() {
        #expect(HowIGetPaid.entryVisible(liveIsProvider: true))
        #expect(HowIGetPaid.entryVisible(liveIsProvider: false) == false)
        #expect(HowIGetPaid.entryVisible(liveIsProvider: nil) == false)
    }

    @Test func aNonProviderOrSignedOutSessionPresentsNothingEvenWithAStaleResult() throws {
        let value = try paid()
        for live in [false, nil] as [Bool?] {
            #expect(HowIGetPaid.presentation(liveIsProvider: live, value: value, failure: nil) == .hidden)
            #expect(HowIGetPaid.presentation(liveIsProvider: live, value: nil, failure: APIError(code: "network", message: "offline", status: 0)) == .hidden)
        }
    }

    @Test func aFirstLoadFailureIsAFailedStateNeverASpinnerOrNoMethods() throws {
        let error = APIError(code: "network", message: "offline", status: 0)
        #expect(HowIGetPaid.presentation(liveIsProvider: true, value: nil, failure: nil) == .loading)
        #expect(HowIGetPaid.presentation(liveIsProvider: true, value: nil, failure: error) == .failed(error))
        #expect(HowIGetPaid.subtitle(nil) == nil)
    }

    @Test func aValidResultStaysVisibleWhenARefreshFails() throws {
        let value = try paid()
        let error = APIError(code: "network", message: "offline", status: 0)
        #expect(HowIGetPaid.presentation(liveIsProvider: true, value: value, failure: error) == .loaded(value))
    }

    @Test func aDeniedReadIsRecognisedAndNeverHandledAsASignOut() {
        let denied = APIError(code: "forbidden", message: "Not available.", status: 403)
        #expect(HowIGetPaid.isDenied(denied) && HowIGetPaid.shouldHandle(denied) == false)
        #expect(HowIGetPaid.isDenied(APIError(code: "x", message: "m", status: 403)))
        let network = APIError(code: "network", message: "offline", status: 0)
        #expect(HowIGetPaid.isDenied(network) == false && HowIGetPaid.shouldHandle(network))
        #expect(HowIGetPaid.shouldHandle(APIError(code: "unauthorized", message: "Please sign in.", status: 401)))
    }
}
