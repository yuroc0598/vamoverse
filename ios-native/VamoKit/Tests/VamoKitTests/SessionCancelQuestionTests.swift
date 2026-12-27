import Foundation
import Testing
@testable import VamoKit

struct SessionCancelQuestionTests {
    private func previewJSON() -> String {
        """
        {"version":"v3","reasonNeeded":true,"empty":false,
        "sessions":[{"id":"s1","title":"Saturday Match Play","startsAt":"2026-12-05T17:00:00Z"}],
        "told":{"count":2,"unit":"family","names":["Sarah","Ken"]},
        "waitlistCount":1,"invitesClose":0,"invitesStay":0,
        "cardCents":0,"coachCents":0,"reportedPayments":[],
        "families":[
        {"name":"Sarah","lines":[{"way":"card","method":null,"amountCents":5680,"priceCents":5500,"cardFeeCents":180,"lessons":null}]},
        {"name":"Ken","lines":[{"way":"direct","method":"venmo","amountCents":5500,"priceCents":5500,"cardFeeCents":null,"lessons":null}]}]}
        """
    }

    @Test func previewDecodesTheServerShape() throws {
        let got = try VamoJSON.decoder().decode(CoachCancelPreview.self, from: Data(previewJSON().utf8))
        #expect(got.version == "v3")
        #expect(got.told.count == 2)
        #expect(got.families.count == 2)
        #expect(got.families[0].lines[0].way == "card")
    }

    @Test func modelMatchesTheWeb() throws {
        let preview = try VamoJSON.decoder().decode(CoachCancelPreview.self, from: Data(previewJSON().utf8))
        let model = CancelQuestionCopy.make(preview: preview, title: "Saturday Match Play", dayLabel: "Sat, Dec 5", timeLabel: "9–10 AM")
        #expect(model.title == "Cancel Saturday Match Play on Sat, Dec 5?")
        #expect(model.what == "Saturday Match Play at 9–10 AM.")
        #expect(model.told == "2 families will be told: Sarah and Ken.")
        #expect(model.extra == ["1 on the waitlist is told."])
        #expect(model.cardLine == nil)
        #expect(model.familiesTitle == "What each family gets back")
        #expect(model.families.count == 2)
        #expect(model.families[0].lines == ["$56.80 goes back to the card."])
        #expect(model.families[1].lines == ["I send $55 back by Venmo."])
        #expect(model.onlySession)
        #expect(model.reasonSees == "Everyone who is told sees this.")
        #expect(model.redLabel == "Cancel Sat, Dec 5 session")
        #expect(model.keepLabel == "Keep session")
    }

    @Test func twoFamiliesWithTheSameNameKeepBothAmounts() throws {
        let preview = try VamoJSON.decoder().decode(CoachCancelPreview.self, from: Data("""
        {"version":"v3","reasonNeeded":true,"empty":false,
        "sessions":[{"id":"s1","title":"Saturday Match Play","startsAt":"2026-12-05T17:00:00Z"}],
        "told":{"count":2,"unit":"family","names":["Maya","Maya"]},
        "waitlistCount":0,"invitesClose":0,"invitesStay":0,
        "cardCents":0,"coachCents":0,"reportedPayments":[],
        "families":[
        {"name":"Maya","lines":[{"way":"open","method":null,"amountCents":2500,"priceCents":2500,"cardFeeCents":null,"lessons":null}]},
        {"name":"Maya","lines":[{"way":"open","method":null,"amountCents":9000,"priceCents":9000,"cardFeeCents":null,"lessons":null}]}]}
        """.utf8))
        let model = CancelQuestionCopy.make(preview: preview, title: "Saturday Match Play", dayLabel: "Sat, Dec 5", timeLabel: "9–10 AM")
        #expect(model.families.count == 2)
        #expect(model.families[0].lines == ["$25 comes off the open bill."])
        #expect(model.families[1].lines == ["$90 comes off the open bill."])
    }

    @Test func refundLinesCoverEveryWay() {        #expect(CancelQuestionCopy.familyRefundLine(way: "open", method: nil, cents: 4500, lessons: nil) == "$45 comes off the open bill.")
        #expect(CancelQuestionCopy.familyRefundLine(way: "card_later", method: nil, cents: 0, lessons: nil) == "The card isn't charged.")
        #expect(CancelQuestionCopy.familyRefundLine(way: "prepaid", method: nil, cents: 0, lessons: 2) == "2 prepaid lessons go back.")
        #expect(CancelQuestionCopy.familyRefundLine(way: "nothing", method: nil, cents: 0, lessons: nil) == "Hadn't paid. Nothing goes back.")
        #expect(CancelQuestionCopy.familyRefundLine(way: "direct", method: "cash", cents: 2000, lessons: nil) == "I send $20 back by Cash.")
        #expect(CancelQuestionCopy.familyRefundLine(way: "direct", method: "venmo", cents: 15000, lessons: nil, ifArrived: true) == "$150 goes back by Venmo, if it arrived.")
        #expect(CancelQuestionCopy.familyRefundLine(way: "smoke", method: nil, cents: 0, lessons: nil) == "")
    }

    @Test func reasonSeesFirstNamesASingleFamily() throws {
        let json = """
        {"version":"v3","reasonNeeded":true,"empty":false,"sessions":[],
        "told":{"count":1,"unit":"family","names":["Sarah Patel"]},
        "waitlistCount":0,"invitesClose":0,"invitesStay":0,
        "cardCents":0,"coachCents":0,"reportedPayments":[],"families":[]}
        """
        let preview = try VamoJSON.decoder().decode(CoachCancelPreview.self, from: Data(json.utf8))
        let model = CancelQuestionCopy.make(preview: preview, title: "Private", dayLabel: "Mon, Nov 30", timeLabel: "8–9 PM")
        #expect(model.reasonSees == "Sarah sees this.")
    }

    @Test func reasonIsRequiredAndCapped() {
        #expect(CancelQuestionCopy.reasonError(key: nil, note: "") == "Choose a reason first.")
        #expect(CancelQuestionCopy.reasonError(key: "bogus", note: "") == "Choose a reason first.")
        #expect(CancelQuestionCopy.reasonError(key: "sick", note: "") == nil)
        #expect(CancelQuestionCopy.reasonError(key: "sick", note: String(repeating: "x", count: 400)) == "Keep the reason and note shorter.")
    }

    @Test func dayModelMatchesTheMock() throws {
        let preview = try VamoJSON.decoder().decode(CoachCancelPreview.self, from: Data("""
        {"version":"v9","reasonNeeded":true,"empty":false,"sessions":[],
        "told":{"count":14,"unit":"family","names":[]},
        "waitlistCount":2,"invitesClose":0,"invitesStay":0,
        "cardCents":15511,"coachCents":45500,"reportedPayments":[],
        "families":[{"name":"A","lines":[{"way":"card","method":null,"amountCents":15511,"priceCents":0,"cardFeeCents":0,"lessons":null}]}]}
        """.utf8))
        let model = CancelQuestionCopy.makeDay(preview: preview, dayLabel: "Sat, Dec 5", lessons: "Junior Match Play (10–14) at 9 AM and Group lesson at 2 PM")
        #expect(model.title == "Cancel everything you teach on Sat, Dec 5?")
        #expect(model.what == "Junior Match Play (10–14) at 9 AM and Group lesson at 2 PM")
        #expect(model.told == "14 families will be told.")
        #expect(model.extra == ["2 on the waitlist are told."])
        #expect(model.cardLine == "$155.11 goes back to cards.")
        #expect(model.coachLine == "You send $455 back yourself.")
        #expect(model.familiesTitle == "What each family gets back")
        #expect(!model.onlySession)
        #expect(model.redLabel == "Cancel all events")
        #expect(model.keepLabel == "Keep events")
    }

    @Test func dayWhatUsesTheServerSentence() throws {
        // The server's real answer for Sat, Dec 5 (test world, 15.0.4).
        let preview = try VamoJSON.decoder().decode(DayCancelPreview.self, from: Data("""
        {
         "dayText": "Sat, Dec 5",
         "lessons": 4,
         "campDays": 0,
         "told": 16,
         "names": [
          "Ava Patel",
          "Ethan Ito",
          "Zoe Park",
          "Lily Shah",
          "Ryan Cole",
          "Leo Kim",
          "Ana Silva",
          "Raj Mehta",
          "Li Na Wong",
          "Eve Martin",
          "Tim Brooks",
          "Sue Kim",
          "Grace Ho",
          "Jon Reyes",
          "Kate Moss",
          "Maya Chen",
          "Noah Kim"
         ],
         "items": [
          {
           "kind": "lesson",
           "title": "Junior Match Play (10–14)",
           "timeText": "9:00 AM",
           "namesText": "Ava, Ethan, Zoe, Lily, Ryan",
           "text": "Junior Match Play (10–14) 9:00 AM · Ava, Ethan, Zoe, Lily, Ryan"
          },
          {
           "kind": "lesson",
           "title": "Saturday Match Play",
           "timeText": "11:00 AM",
           "namesText": "Ana, Raj, Li, Eve, Tim, Sue, Grace, Jon, Kate, Maya",
           "text": "Saturday Match Play 11:00 AM · Ana, Raj, Li, Eve, Tim, Sue, Grace, Jon, Kate, Maya"
          },
          {
           "kind": "lesson",
           "title": "Private lesson",
           "timeText": "11:00 AM",
           "namesText": "Leo",
           "text": "Private lesson 11:00 AM · Leo"
          },
          {
           "kind": "lesson",
           "title": "Group lesson",
           "timeText": "2:00 PM",
           "namesText": "Leo, Noah",
           "text": "Group lesson 2:00 PM · Leo, Noah"
          }
         ],
         "sessionsText": "Junior Match Play (10–14) at 9 AM, Saturday Match Play at 11 AM, Private lesson at 11 AM and Group lesson at 2 PM",
         "cardRefunds": {
          "count": 2,
          "totalText": "$155.11"
         },
         "directRefunds": [
          {
           "name": "Ryan Cole",
           "method": "venmo",
           "amountText": "$35"
          },
          {
           "name": "Ana Silva",
           "method": "venmo",
           "amountText": "$40"
          },
          {
           "name": "Tim Brooks",
           "method": "venmo",
           "amountText": "$40"
          },
          {
           "name": "Raj Mehta",
           "method": "venmo",
           "amountText": "$40"
          },
          {
           "name": "Ethan Ito",
           "method": "venmo",
           "amountText": "$35"
          },
          {
           "name": "Eve Martin",
           "method": "venmo",
           "amountText": "$40"
          },
          {
           "name": "Sue Kim",
           "method": "zelle",
           "amountText": "$40"
          },
          {
           "name": "Li Na Wong",
           "method": "venmo",
           "amountText": "$40"
          },
          {
           "name": "Grace Ho",
           "method": "venmo",
           "amountText": "$40"
          },
          {
           "name": "Ava Patel",
           "method": "venmo",
           "amountText": "$35"
          },
          {
           "name": "Zoe Park",
           "method": "venmo",
           "amountText": "$35"
          },
          {
           "name": "Lily Shah",
           "method": "venmo",
           "amountText": "$35"
          }
         ],
         "text": "16 families will be told. 2 families who paid by card get a full refund. You’ll refund 12 families who paid by Venmo and Zelle yourself.",
         "version": "0228843499e2fa924fe233342543a1a8a1769156cb439ae9f5890dafbcd4aac0",
         "question": {
          "version": "6612fa39363944b80d405fe073a4821778ae60f458bd01dc7006a8366cab6d00",
          "reasonNeeded": true,
          "empty": false,
          "sessions": [
           {
            "id": "ses_09258bb2e2374dcea00ffb11ca73e9c8",
            "title": "Junior Match Play (10–14)",
            "startsAt": "2026-12-05T17:00:00.000Z"
           },
           {
            "id": "ses_18a46c1e0c6c41c0bbed7e912b7befb5",
            "title": "Saturday Match Play",
            "startsAt": "2026-12-05T19:00:00.000Z"
           },
           {
            "id": "ses_84683f0122d940cab76399d9f95c8661",
            "title": "Private lesson",
            "startsAt": "2026-12-05T19:00:00.000Z"
           },
           {
            "id": "ses_25c4135c6c6c422198cc14ad70b3641c",
            "title": "Group lesson",
            "startsAt": "2026-12-05T22:00:00.000Z"
           }
          ],
          "told": {
           "count": 14,
           "unit": "family",
           "names": [
            "Ana",
            "Dana",
            "Dave"
           ]
          },
          "waitlistCount": 2,
          "invitesClose": 0,
          "invitesStay": 0,
          "cardCents": 15511,
          "coachCents": 45500,
          "reportedPayments": [],
          "families": [
           {
            "name": "Ana",
            "lines": [
             {
              "way": "direct",
              "method": "venmo",
              "amountCents": 4000,
              "priceCents": null,
              "cardFeeCents": null,
              "lessons": null
             }
            ]
           },
           {
            "name": "Dana · Ryan",
            "lines": [
             {
              "way": "direct",
              "method": "venmo",
              "amountCents": 3500,
              "priceCents": null,
              "cardFeeCents": null,
              "lessons": null
             }
            ]
           },
           {
            "name": "Dave · Noah and Leo",
            "lines": [
             {
              "way": "open",
              "method": null,
              "amountCents": 6000,
              "priceCents": null,
              "cardFeeCents": null,
              "lessons": null
             },
             {
              "way": "card",
              "method": null,
              "amountCents": 11360,
              "priceCents": 11000,
              "cardFeeCents": 360,
              "lessons": null
             }
            ]
           },
           {
            "name": "Eve",
            "lines": [
             {
              "way": "direct",
              "method": "venmo",
              "amountCents": 4000,
              "priceCents": null,
              "cardFeeCents": null,
              "lessons": null
             }
            ]
           },
           {
            "name": "Grace",
            "lines": [
             {
              "way": "direct",
              "method": "venmo",
              "amountCents": 4000,
              "priceCents": null,
              "cardFeeCents": null,
              "lessons": null
             }
            ]
           },
           {
            "name": "Jin · Zoe",
            "lines": [
             {
              "way": "direct",
              "method": "venmo",
              "amountCents": 3500,
              "priceCents": null,
              "cardFeeCents": null,
              "lessons": null
             }
            ]
           },
           {
            "name": "Jon",
            "lines": [
             {
              "way": "card",
              "method": null,
              "amountCents": 4151,
              "priceCents": 4000,
              "cardFeeCents": 151,
              "lessons": null
             }
            ]
           },
           {
            "name": "Ken · Ethan",
            "lines": [
             {
              "way": "direct",
              "method": "venmo",
              "amountCents": 3500,
              "priceCents": null,
              "cardFeeCents": null,
              "lessons": null
             }
            ]
           },
           {
            "name": "Li",
            "lines": [
             {
              "way": "direct",
              "method": "venmo",
              "amountCents": 4000,
              "priceCents": null,
              "cardFeeCents": null,
              "lessons": null
             }
            ]
           },
           {
            "name": "Nina · Lily",
            "lines": [
             {
              "way": "direct",
              "method": "venmo",
              "amountCents": 3500,
              "priceCents": null,
              "cardFeeCents": null,
              "lessons": null
             }
            ]
           },
           {
            "name": "Raj",
            "lines": [
             {
              "way": "direct",
              "method": "venmo",
              "amountCents": 4000,
              "priceCents": null,
              "cardFeeCents": null,
              "lessons": null
             }
            ]
           },
           {
            "name": "Sarah · Ava",
            "lines": [
             {
              "way": "direct",
              "method": "venmo",
              "amountCents": 3500,
              "priceCents": null,
              "cardFeeCents": null,
              "lessons": null
             }
            ]
           },
           {
            "name": "Sue",
            "lines": [
             {
              "way": "direct",
              "method": "zelle",
              "amountCents": 4000,
              "priceCents": null,
              "cardFeeCents": null,
              "lessons": null
             }
            ]
           },
           {
            "name": "Tim",
            "lines": [
             {
              "way": "direct",
              "method": "venmo",
              "amountCents": 4000,
              "priceCents": null,
              "cardFeeCents": null,
              "lessons": null
             }
            ]
           }
          ]
         }
        }
        """.utf8))
        #expect(preview.sessionsText == "Junior Match Play (10–14) at 9 AM, Saturday Match Play at 11 AM, Private lesson at 11 AM and Group lesson at 2 PM")
        #expect(preview.dayLessons == nil)
        let what = CancelQuestionCopy.dayWhat(sessionsText: preview.sessionsText, items: preview.items.map { ($0.title, $0.timeText) })
        #expect(!what.isEmpty)
        #expect(what == "Junior Match Play (10–14) at 9 AM, Saturday Match Play at 11 AM, Private lesson at 11 AM and Group lesson at 2 PM")
        #expect(CancelQuestionCopy.dayWhat(sessionsText: nil, items: [("Junior Camp day 2", "9:00 AM")]) == "Junior Camp day 2 at 9 AM")
        let model = CancelQuestionCopy.makeDay(preview: try #require(preview.question), dayLabel: preview.dayText, lessons: what)
        #expect(model.what == what)
        #expect(model.told == "14 families will be told.")
        #expect(model.extra == ["2 on the waitlist are told."])
        #expect(model.cardLine == "$155.11 goes back to cards.")
        #expect(model.coachLine == "You send $455 back yourself.")
    }
}
