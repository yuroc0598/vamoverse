import Foundation
import Testing
@testable import VamoKit

struct InviteFlowTests {
    @Test func theCreatedReadDecodesTheOptionalBookerNameAndOldReadsStillDecode() throws {
        let with = #"{"playerId": "pl1", "name": "Leo Kim", "text": "Only Leo Kim can see this lesson", "phoneText": null, "bookerName": "Dave Kim"}"#
        let decoded = try VamoJSON.decoder().decode(OfferingSaved.OnlyFor.self, from: Data(with.utf8))
        #expect(decoded.bookerName == "Dave Kim")
        let without = #"{"playerId": null, "name": "415", "text": "Only this number", "phoneText": "415"}"#
        #expect(try VamoJSON.decoder().decode(OfferingSaved.OnlyFor.self, from: Data(without.utf8)).bookerName == nil)
    }

    private static let targetsJSON = """
    {"player":{"id":"pl_maya","displayName":"Maya Chen","isChild":false,"guardianName":null},
     "private":{"available":true,"reason":null,"lengthMinutes":60,"priceText":"$90"},
     "groups":[{"offeringId":"off_1","title":"Adult Advanced Group","subtitle":"Next · Mon, Nov 30 · 7 PM","nextSessionId":"ses_1","nextStartsAt":"2026-12-01T03:00:00.000Z","eligible":true},
               {"offeringId":"off_2","title":"Stale Group","subtitle":"No next session","nextSessionId":null,"nextStartsAt":null,"eligible":true},
               {"offeringId":"off_3","title":"Full Group","subtitle":"Next · Fri, Dec 4 · 5 PM","nextSessionId":"ses_3","nextStartsAt":"2026-12-05T01:00:00.000Z","eligible":false}],
     "events":[{"eventId":"evt_1","title":"Camp","dateText":"Dec 12","eligible":true}]}
    """

    private static func targets(_ json: String = targetsJSON) throws -> InviteTargets { try VamoJSON.decoder().decode(InviteTargets.self, from: Data(json.utf8)) }

    private static let openJSON = """
    {"provider":{"slug":"alex-rivera","name":"Alex Rivera","photoUrl":null},"role":"private","timezone":"America/Los_Angeles","today":"2026-11-30",
     "lengthMinutes":60,"priceCents":9000,"priceText":"$90","canBook":{"ok":false,"reason":"own_profile"},
     "days":[{"date":"2026-11-30","slots":[{"slotToken":"tok-1","startsAt":"2026-12-01T02:00:00.000Z","endsAt":"2026-12-01T03:00:00.000Z","courtId":"crt_9","courtName":"Acorn Park","priceCents":9000,"priceText":"$90"}]}],
     "nextAvailableDate":"2026-11-30"}
    """

    @Test func theTargetsReadDecodesAndOnlyEligibleOptionsListInTheApprovedOrder() throws {
        let t = try Self.targets()
        #expect(t.player.displayName == "Maya Chen" && !t.player.isChild && t.private.available && t.groups.count == 3 && t.events.count == 1)
        let rows = InviteOptions.rows(t)
        #expect(rows.map(\.title) == ["Private lesson", "Adult Advanced Group"], "ineligible and session-less groups are left out, events carry no direct action")
        #expect(rows[0].kind == .privateTime && rows[0].subtitle == "Pick an available time" && rows[1].kind == .group(sessionId: "ses_1") && rows[1].subtitle == "Next · Mon, Nov 30 · 7 PM")
        #expect(InviteOptions.heading(t.player) == "Invite Maya to..." && InviteOptions.pending(t.player) == "Invited Maya." && InviteOptions.availabilityTitle(t.player, coach: "Alex Rivera") == "Invite Maya · Alex Rivera")
    }

    @Test func duplicateGroupOfferingsCollapseToOneRowSoForEachIdsStayUnique() throws {
        let dup = Self.targetsJSON.replacingOccurrences(of: #"{"offeringId":"off_2","title":"Stale Group","subtitle":"No next session","nextSessionId":null,"nextStartsAt":null,"eligible":true}"#, with: #"{"offeringId":"off_1","title":"Adult Advanced Group","subtitle":"Next · Mon, Nov 30 · 7 PM","nextSessionId":"ses_1","nextStartsAt":"2026-12-01T03:00:00.000Z","eligible":true}"#)
        let rows = InviteOptions.rows(try Self.targets(dup))
        #expect(rows.map(\.id) == ["private", "off_1"])
    }

    @Test func aPlayerWithNoPrivateOfferHidesThePrivateRowAndAnEmptyListSaysSo() throws {
        let none = Self.targetsJSON.replacingOccurrences(of: #""available":true,"reason":null,"lengthMinutes":60,"priceText":"$90""#, with: #""available":false,"reason":"not_offered","lengthMinutes":null,"priceText":null"#)
        let t = try Self.targets(none)
        #expect(InviteOptions.rows(t).map(\.title) == ["Adult Advanced Group"] && t.private.reason == "not_offered")
        let empty = try Self.targets(none.replacingOccurrences(of: #""eligible":true}"#, with: #""eligible":false}"#))
        #expect(InviteOptions.rows(empty).isEmpty && InviteOptions.empty(empty.player) == "Nothing to invite Maya to yet.")
    }

    @Test func aChildIsInvitedByFirstNameWithTheGuardianKnownToTheServer() throws {
        let child = Self.targetsJSON.replacingOccurrences(of: #""displayName":"Maya Chen","isChild":false,"guardianName":null"#, with: #""displayName":"Noah Kim","isChild":true,"guardianName":"Dave Kim""#)
        let t = try Self.targets(child)
        #expect(t.player.isChild && t.player.guardianName == "Dave Kim" && InviteOptions.heading(t.player) == "Invite Noah to...")
    }

    @Test func thePrivateInviteIsBuiltFromTheVerySlotTheCoachSawInProviderLocalTime() throws {
        let open = try VamoJSON.decoder().decode(OpenAvailability.self, from: Data(Self.openJSON.utf8))
        let slot = open.days[0].slots[0]
        #expect(slot.courtId == "crt_9")
        let input = InviteOffering.input(slot: slot, open: open, player: try Self.targets().player, methods: ["card", "cash"])
        #expect(input.kind == "private" && input.capacity == 1 && input.slotsPerDay == 1 && input.priceCents == 9000 && input.durationMinutes == 60 && input.courtId == "crt_9")
        #expect(input.startDate == "2026-11-30" && input.startTime == "18:00", "02:00Z is 6:00 PM on Nov 30 in Los Angeles")
        #expect(input.playerId == "pl_maya" && input.visibility == "invite" && input.audience == "adults" && input.methods == ["card", "cash"] && !input.acceptsCredits)
        #expect(input.repeatWeekdays == nil && input.endDate == nil)
    }

    @Test func aChildGetsAJuniorsOfferAndAFreeSlotCarriesNoPayMethods() throws {
        var open = try VamoJSON.decoder().decode(OpenAvailability.self, from: Data(Self.openJSON.utf8))
        let child = try Self.targets(Self.targetsJSON.replacingOccurrences(of: #""isChild":false"#, with: #""isChild":true"#)).player
        let free = OpenAvailability.Slot(slotToken: "t", startsAt: open.days[0].slots[0].startsAt, endsAt: open.days[0].slots[0].endsAt, courtId: nil, courtName: nil, priceCents: 0, priceText: "Free")
        let input = InviteOffering.input(slot: free, open: open, player: child, methods: ["card"])
        #expect(input.audience == "juniors" && input.methods.isEmpty && input.courtId == nil && input.priceCents == 0)
        open = try VamoJSON.decoder().decode(OpenAvailability.self, from: Data(Self.openJSON.replacingOccurrences(of: #""role":"private""#, with: #""role":"hitting""#).utf8))
        #expect(InviteOffering.input(slot: free, open: open, player: child, methods: []).kind == "hitting")
    }

    @Test func theLocalStringsFollowTheProviderZoneAcrossMidnightAndDST() {
        let late = Date(timeIntervalSince1970: 1_796_000_000)
        #expect(InviteOffering.local(late, timeZone: "UTC").time.count == 5 && InviteOffering.local(late, timeZone: "UTC").date.count == 10)
        let utc = InviteOffering.local(ISO8601DateFormatter().date(from: "2026-12-01T07:30:00Z")!, timeZone: "America/Los_Angeles")
        #expect(utc.date == "2026-11-30" && utc.time == "23:30")
        let summer = InviteOffering.local(ISO8601DateFormatter().date(from: "2026-07-01T01:00:00Z")!, timeZone: "America/Los_Angeles")
        #expect(summer.date == "2026-06-30" && summer.time == "18:00")
    }

    @Test func theCommandsUseTheContractNames() throws {
        #expect(Command<InviteTargetsInput, InviteTargets>.invitesTargets.name == "invites.targets")
        let keys = Set((try JSONSerialization.jsonObject(with: JSONEncoder().encode(InviteTargetsInput(playerId: "p"))) as? [String: Any] ?? [:]).keys)
        #expect(keys == ["playerId"])
    }

    private static let directory: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String { (try? String(contentsOf: directory.appendingPathComponent(name), encoding: .utf8)) ?? "" }

    @Test(.enabled(if: !InviteFlowTests.source("InviteSheet.swift").isEmpty)) func theStudentInviteOpensTheSheetAndThePrivateRowReusesTheSharedAvailabilityScreen() {
        let student = Self.source("StudentScreen.swift")
        #expect(student.contains("StudentFamilies.profileLine(age: student.age, rating: student.ratingText)") && student.contains(".buttonStyle(EPButtonStyle(role: .secondary))") && student.contains(".accessibilityIdentifier(\"student.invite\")") && student.contains("InviteSheet(playerId: student.playerId, settings: data.settings") && student.contains(".buttonStyle(EPButtonStyle(role: .primary))"))
        #expect(student.contains("HStack(spacing: 8) {"), "Message and Invite sit side by side (frames 35/126)")
        #expect(student.contains("Text(ProgressRadar.setLevelsTitle).fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: 48)"), "Set levels is a full-width bordered button (frames 35/126)")
        let sheet = Self.source("InviteSheet.swift")
        for token in ["try await session.api.run(.invitesTargets, InviteTargetsInput(playerId: playerId))", "InviteOptions.rows(targets)", "AvailabilityBookScreen(slug: settings.slug", "invite: InviteContext(player: targets.player", "try await session.api.run(.bookingsAddPlayer, AddPlayerInput(sessionId: sessionId, playerId: player.id, allFuture: false))", ".accessibilityIdentifier(\"invite.private\")", ".accessibilityIdentifier(\"invite.group\")"] {
            #expect(sheet.contains(token), "\(token)")
        }
        #expect(sheet.contains("RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1)"), "rows in one bordered card (frames 36/127)")
        #expect(sheet.contains("EPModalTitleBand(title: targets.map { InviteOptions.heading($0.player) } ?? \"Invite\")") && sheet.contains(".epSheetPresentation(height: 370)") && sheet.contains(".toolbar(.hidden, for: .navigationBar)"), "F9 band + content height (frames 36/127)")
        #expect(sheet.contains(".frame(minHeight: 55)"), "row pitch 55 (frames 36/127)")
        #expect(sheet.contains("rowButton(row, targets.player)"), "shared row builder keeps invite.private/group ids")
        let book = Self.source("AvailabilityBookScreen.swift")
        for token in ["try await session.api.run(.offeringsCreate, request)", "InviteOffering.input(slot: slot, open: open, player: invite.player, methods: invite.methods)", "if invite != nil {\n            confirming = slot\n            return\n        }", "if invite == nil && step == .who {", "InviteOptions.availabilityTitle(invite.player, coach: invite.coachName)"] {
            #expect(book.contains(token), "\(token)")
        }
        #expect(!book.contains("bookTime(BookTimeInput(slotToken: slot.slotToken, playerId: playerId, useCredit: nil, method: nil, requestId: requestId))\n                    session.dataChanged"), "Invite never calls bookTime")
    }
}
