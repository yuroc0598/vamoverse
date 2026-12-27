import Foundation
import Testing
@testable import VamoKit

struct CampCancelTests {
    private func question(toldCount: Int = 2, names: [String] = ["Ken", "Sarah"], empty: Bool = false, waitlist: Int = 0, invitesClose: Int = 0, invitesStay: Int = 0, card: Int = 0, coach: Int = 8500, reported: [CampCancelReported] = [], families: [CampCancelFamily]? = nil) -> CampCancelQuestion {
        CampCancelQuestion(
            version: "v1", reasonNeeded: true, empty: empty,
            sessions: [CampCancelSession(id: "d1", title: "Junior Camp", startsAt: Date(timeIntervalSince1970: 1797728400))],
            told: CampCancelTold(count: toldCount, unit: "family", names: names),
            waitlistCount: waitlist, invitesClose: invitesClose, invitesStay: invitesStay,
            cardCents: card, coachCents: coach, reportedPayments: reported,
            families: families ?? [
                CampCancelFamily(name: "Ken · Ethan", lines: [CampCancelLine(way: "direct", method: "venmo", amountCents: 8500, priceCents: nil, cardFeeCents: nil, lessons: nil)]),
                CampCancelFamily(name: "Sarah · Ava", lines: [CampCancelLine(way: "open", method: nil, amountCents: 8500, priceCents: nil, cardFeeCents: nil, lessons: nil)]),
            ]
        )
    }

    @Test func dayTitleToldAndFamilyLines() {
        let model = CampCancelModel.model(question: question(), title: "Junior Camp", dayLabel: "Wed, Dec 30")
        #expect(model.title == "Cancel Junior Camp on Wed, Dec 30?")
        #expect(model.what == "Junior Camp.")
        #expect(model.told == "2 families will be told: Ken and Sarah.")
        #expect(model.familiesTitle == "What each family gets back")
        #expect(model.families.count == 2)
        #expect(model.families[0].lines == ["I send $85 back by Venmo."])
        #expect(model.families[1].lines == ["$85 comes off the open bill."])
        #expect(model.familiesOpen == true)
        #expect(model.redLabel == "Cancel Wed, Dec 30 session")
        #expect(model.keepLabel == "Keep events")
        #expect(model.cardLine == nil)
        #expect(model.coachLine == nil)
    }

    @Test func wholeCampTitleTotalsAndOneFamilyTold() {
        let model = CampCancelModel.model(question: question(toldCount: 4, names: ["Ken", "Sarah", "Dave"], card: 20000, coach: 17000), title: "Junior Camp", dayLabel: "")
        #expect(model.title == "Cancel Junior Camp?")
        #expect(model.told == "4 families will be told.")
        #expect(model.cardLine == "$200 goes back to cards.")
        #expect(model.coachLine == "You send $170 back yourself.")
        #expect(model.redLabel == "Cancel Junior Camp")
        #expect(model.familiesOpen == false)
        let solo = CampCancelModel.model(question: question(toldCount: 1, names: ["Dave Kim"]), title: "Junior Camp", dayLabel: "")
        #expect(solo.told == "1 family will be told: Dave Kim.")
        #expect(solo.reasonSees == "Dave sees this.")
    }

    @Test func emptyHidesFamiliesAndReason() {
        let model = CampCancelModel.model(question: question(toldCount: 0, names: [], empty: true, coach: 0), title: "Junior Camp", dayLabel: "Wed, Dec 30")
        #expect(model.told == "No one is booked yet.")
        #expect(model.families.isEmpty)
        #expect(model.empty)
        #expect(model.reasonSees == "Everyone who is told sees this.")
    }

    @Test func extraLinesCoverWaitlistInvitesAndReported() {
        let reported = [CampCancelReported(name: "Dave", amountCents: 30000)]
        let model = CampCancelModel.model(question: question(waitlist: 1, invitesClose: 2, invitesStay: 1, reported: reported), title: "Junior Camp", dayLabel: "")
        #expect(model.extra == ["2 open invites close and 1 on the waitlist are told.", "The open invite stays, for the days that are left.", "$300 goes back, if it arrived."])
    }

    @Test func refundLinesCoverEveryWay() {
        #expect(CampCancelModel.refundLine(way: "card", method: nil, cents: 7500, lessons: nil) == "$75 goes back to the card.")
        #expect(CampCancelModel.refundLine(way: "direct", method: "cash", cents: 7500, lessons: nil) == "I send $75 back in cash.")
        #expect(CampCancelModel.refundLine(way: "direct", method: nil, cents: 7500, lessons: nil) == "I send $75 back in cash.")
        #expect(CampCancelModel.refundLine(way: "direct", method: "zelle", cents: 7500, lessons: nil) == "I send $75 back by Zelle.")
        #expect(CampCancelModel.refundLine(way: "card_later", method: nil, cents: 0, lessons: nil) == "The card isn't charged.")
        #expect(CampCancelModel.refundLine(way: "prepaid", method: nil, cents: 0, lessons: 2) == "2 prepaid lessons go back.")
        #expect(CampCancelModel.refundLine(way: "nothing", method: nil, cents: 0, lessons: nil) == "Hadn't paid. Nothing goes back.")
    }

    @Test func reasonKeysLabelsAndErrors() {
        #expect(CampCancelReason.court.key == "court_availability")
        #expect(CampCancelReason.work.key == "work_school")
        #expect(CampCancelReason.weather.label == "Weather")
        #expect(CampCancelReason.error(value: nil, note: "") == "Choose a reason first.")
        #expect(CampCancelReason.error(value: .other, note: "") == nil)
        #expect(CampCancelReason.error(value: .other, note: String(repeating: "x", count: 300)) == "Keep the reason and note shorter.")
    }

    @Test func decodesTheServerQuestion() throws {
        let json = """
        {"summary":"You send back: Ethan Ito $85 by Venmo.","question":{"version":"v1","reasonNeeded":true,"empty":false,
        "sessions":[{"id":"d1","title":"Junior Camp","startsAt":"2026-12-30T17:00:00.000Z"}],
        "told":{"count":2,"unit":"family","names":["Ken","Sarah"]},"waitlistCount":0,"invitesClose":0,"invitesStay":0,
        "cardCents":0,"coachCents":8500,"reportedPayments":[],
        "families":[{"name":"Ken · Ethan","lines":[{"way":"direct","method":"venmo","amountCents":8500,"priceCents":null,"cardFeeCents":null,"lessons":null}]}]}}
        """
        let preview = try VamoJSON.decoder().decode(CampCancelPreview.self, from: Data(json.utf8))
        #expect(preview.question?.families.first?.name == "Ken · Ethan")
        #expect(preview.question?.told.count == 2)
    }
}
