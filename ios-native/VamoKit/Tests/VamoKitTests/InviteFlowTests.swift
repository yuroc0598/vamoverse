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
        #expect(rows.map(\.title) == ["Private lesson", "Adult Advanced Group", "Camp"], "ineligible and session-less groups are left out")
        #expect(rows[0].kind == .privateTime && rows[0].subtitle == "Pick an available time" && rows[1].kind == .group(sessionId: "ses_1") && rows[1].subtitle == "Next · Mon, Nov 30 · 7 PM")
        #expect(rows[2].kind == .event(eventId: "evt_1") && rows[2].subtitle == "Dec 12")
        #expect(InviteOptions.heading(t.player) == "Invite Maya to..." && InviteOptions.pending(t.player) == "Invited Maya." && InviteOptions.availabilityTitle(t.player, coach: "Alex Rivera") == "Invite Maya · Alex Rivera")
    }

    @Test func duplicateGroupOfferingsCollapseToOneRowSoForEachIdsStayUnique() throws {
        let dup = Self.targetsJSON.replacingOccurrences(of: #"{"offeringId":"off_2","title":"Stale Group","subtitle":"No next session","nextSessionId":null,"nextStartsAt":null,"eligible":true}"#, with: #"{"offeringId":"off_1","title":"Adult Advanced Group","subtitle":"Next · Mon, Nov 30 · 7 PM","nextSessionId":"ses_1","nextStartsAt":"2026-12-01T03:00:00.000Z","eligible":true}"#)
        let rows = InviteOptions.rows(try Self.targets(dup))
        #expect(rows.map(\.id) == ["private", "off_1", "evt_1"])
    }

    @Test func aPlayerWithNoPrivateOfferHidesThePrivateRowAndAnEmptyListSaysSo() throws {
        let none = Self.targetsJSON.replacingOccurrences(of: #""available":true,"reason":null,"lengthMinutes":60,"priceText":"$90""#, with: #""available":false,"reason":"not_offered","lengthMinutes":null,"priceText":null"#)
        let t = try Self.targets(none)
        #expect(InviteOptions.rows(t).map(\.title) == ["Adult Advanced Group", "Camp"] && t.private.reason == "not_offered")
        let empty = try Self.targets(none.replacingOccurrences(of: #""eligible":true}"#, with: #""eligible":false}"#))
        #expect(InviteOptions.rows(empty).isEmpty && InviteOptions.empty(empty.player) == "Nothing to invite Maya to yet.")
    }

    @Test func aChildIsInvitedByFirstNameWithTheGuardianKnownToTheServer() throws {
        let child = Self.targetsJSON.replacingOccurrences(of: #""displayName":"Maya Chen","isChild":false,"guardianName":null"#, with: #""displayName":"Noah Kim","isChild":true,"guardianName":"Dave Kim""#)
        let t = try Self.targets(child)
        #expect(t.player.isChild && t.player.guardianName == "Dave Kim" && InviteOptions.heading(t.player) == "Invite Noah to...")
    }

    private static func option(id: String, seatsLeft: Int) -> EventOptionView {
        EventOptionView(id: id, label: id, daysText: nil, seatsText: nil, summary: nil, line: nil, publicLine: nil, priceCents: 0, earlyPriceCents: nil, earlyUntil: nil, currentPriceCents: 0, priceText: "Free", capacity: 0, groupCapacity: nil, dayIds: [], seatsLeft: seatsLeft, waitlistCount: 0, full: false, division: nil, payOptions: nil)
    }

    @Test func eventRowsCarryDaysAndPriceAndIneligibleEventsStayOut() throws {
        let priced = Self.targetsJSON.replacingOccurrences(of: #""eventId":"evt_1","title":"Camp","dateText":"Dec 12","eligible":true}"#, with: #""eventId":"evt_1","title":"Winter Camp","dateText":"Dec 3–5","eligible":true,"placeText":"Main Court","priceText":"$120","whenText":"Dec 3–5 · 9 AM"}"#)
        let rows = InviteOptions.rows(try Self.targets(priced))
        let camp = rows.first(where: { $0.id == "evt_1" })
        #expect(camp?.title == "Winter Camp" && camp?.subtitle == "Dec 3–5 · $120" && camp?.facts == "Main Court" && camp?.kind == .event(eventId: "evt_1"))
        let out = Self.targetsJSON.replacingOccurrences(of: #""eventId":"evt_1","title":"Camp","dateText":"Dec 12","eligible":true}"#, with: #""eventId":"evt_1","title":"Camp","dateText":"Dec 12","eligible":false}"#)
        #expect(InviteOptions.rows(try Self.targets(out)).first(where: { $0.id == "evt_1" }) == nil)
    }

    @Test func eventInviteUsesTheOnlyOptionOrTheFirstWithSeats() throws {
        #expect(InviteOptions.resolveOptionId([Self.option(id: "op_1", seatsLeft: 0)]) == "op_1")
        #expect(InviteOptions.resolveOptionId([Self.option(id: "op_1", seatsLeft: 0), Self.option(id: "op_2", seatsLeft: 3)]) == "op_2")
        #expect(InviteOptions.resolveOptionId([Self.option(id: "op_1", seatsLeft: 0), Self.option(id: "op_2", seatsLeft: 0)]) == "op_1")
        #expect(InviteOptions.resolveOptionId([]) == nil)
    }

    @Test func aKidPhotoDecodesAndOldReadsWithoutOneStillDecode() throws {
        let with = #"{"id":"kid_1","name":"Noah","invitable":true,"photoUrl":"https://img/x.jpg"}"#
        #expect(try VamoJSON.decoder().decode(PeerChild.self, from: Data(with.utf8)).photoUrl == "https://img/x.jpg")
        let without = #"{"id":"kid_1","name":"Noah"}"#
        let kid = try VamoJSON.decoder().decode(PeerChild.self, from: Data(without.utf8))
        #expect(kid.photoUrl == nil && kid.invitable)
    }

    @Test func aHitterSeesPaidHittingInsteadOfAPrivateLesson() throws {
        #expect(InviteOptions.rows(try Self.targets(), hitting: true).map(\.title) == ["Paid hitting", "Adult Advanced Group", "Camp"])
    }

    @Test func theConfirmQuestionNamesTheChildrenAndTheSession() {
        #expect(InviteConfirmCopy.question(names: ["Maya"], title: "Cardio Tennis") == "Invite Maya to Cardio Tennis?")
        #expect(InviteConfirmCopy.question(names: ["Noah", "Leo"], title: "Cardio Tennis") == "Invite Noah and Leo to Cardio Tennis?")
        #expect(InviteConfirmCopy.sendLabel(count: 1) == "Send invite")
        #expect(InviteConfirmCopy.sendLabel(count: 2) == "Send invites")
    }

    @Test func thePayerLineNamesTheGuardianForAChildAndThePlayerForAnAdult() throws {
        #expect(InviteConfirmCopy.payer(player: try Self.targets().player) == "Maya accepts and pays.")
        let child = try Self.targets(Self.targetsJSON.replacingOccurrences(of: #""displayName":"Maya Chen","isChild":false,"guardianName":null"#, with: #""displayName":"Noah Kim","isChild":true,"guardianName":"Dave Kim""#))
        #expect(InviteConfirmCopy.payer(player: child.player) == "Dave accepts and pays.")
        #expect(InviteConfirmCopy.payerParents("Dave Kim") == "Dave accepts and pays.")
    }

    private static let sessionJSON = """
    {"id":"ses_1","offeringId":"off_1","providerId":"prv_1","providerSlug":"alex-rivera","providerName":"Alex Rivera","kind":"group","title":"Cardio Tennis","audience":"adults","startsAt":"2026-12-05T02:00:00.000Z","endsAt":"2026-12-05T03:00:00.000Z","timezone":"America/Los_Angeles","capacity":8,"priceCents":2500,"methods":[],"acceptsCredits":false,"status":"open","locationName":"Fremont Tennis Center","seatsTaken":6,"waitlistCount":0,"cancelWindowHours":24,"lateCancelFeePct":0,"noShowFeePct":0,"change":false,"cancel":false,"rainOut":false}
    """

    @Test func theSentPageWaitsForTheChildByNameBesideTheSessionFacts() throws {
        #expect(InviteSent.waiting(firstName: "Maya") == "Waiting for Maya.")
        #expect(InviteSent.waiting(firstName: "Maya", answerBy: "Thu, Dec 3 at 5 PM") == "Waiting for Maya. Answer by Thu, Dec 3 at 5 PM.")
        let view = try VamoJSON.decoder().decode(SessionView.self, from: Data(Self.sessionJSON.utf8))
        let sent = InviteSent.makeGroup(addressee: "Dave Kim", sessionTitle: "Cardio Tennis", view: view, waiting: InviteSent.waiting(firstName: "Noah"))
        #expect(sent.heading == "Invite sent to Dave Kim")
        #expect(sent.waiting == "Waiting for Noah.")
        #expect(sent.rows.map(\.label) == ["Session", "When", "Where", "Price"])
        #expect(sent.rows.map(\.value) == ["Cardio Tennis", "Fri, Dec 4 · 6–7 PM", "Fremont Tennis Center", "$25"])
    }

    @Test func thePrivateInviteIsBuiltFromTheVerySlotTheCoachSawInProviderLocalTime() throws {
        let open = try VamoJSON.decoder().decode(OpenAvailability.self, from: Data(Self.openJSON.utf8))
        let slot = open.days[0].slots[0]
        #expect(slot.courtId == "crt_9")
        let input = InviteOffering.input(slot: slot, open: open, player: try Self.targets().player, methods: ["card", "cash"])
        #expect(input.kind == "private" && input.capacity == 1 && input.slotsPerDay == 1 && input.priceCents == 9000 && input.durationMinutes == 60 && input.courtId == "crt_9")
        #expect(input.startDate == "2026-11-30" && input.startTime == "18:00", "02:00Z is 6:00 PM on Nov 30 in Los Angeles")
        #expect(input.forPlayerId == "pl_maya" && input.visibility == "invite" && input.audience == "adults" && input.methods == ["card", "cash"] && !input.acceptsCredits)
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
        #expect(Call<InviteTargetsInput, InviteTargets>.listInviteTargets.operation.name == "listInviteTargets")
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
        #expect(student.contains("Text(\"Invite to a session\")") && student.contains(".accessibilityIdentifier(\"student.invite\")") && student.contains("InviteSheet(playerId: student.playerId, isHitter: hitterOnly, finished:"))
        #expect(student.contains("HStack(spacing: 12) {"), "Message and Invite sit side by side (frames 35/126)")
        #expect(student.contains("Text(\"Edit\").fontWeight(.semibold).frame(minWidth: 88, minHeight: 44)"), "Edit is a 44pt pill beside PROGRESS (sheet 2 P2)")
        let sheet = Self.source("InviteSheet.swift")
        for token in ["try await session.api.run(.listInviteTargets, InviteTargetsInput(playerId: playerId))", "InviteOptions.rows(targets, hitting: isHitter)", "try await session.api.run(.inviteToSession, SessionInviteInput(sessionId: sessionId, playerId: player.id))", ".accessibilityIdentifier(\"invite.private\")", ".accessibilityIdentifier(\"invite.group\")", ".accessibilityIdentifier(\"invite.event\")", "InviteOptions.resolveOptionId", "InviteConfirmView(names:", ".accessibilityIdentifier(\"invite.confirm.send\")"] {
            #expect(sheet.contains(token), "\(token)")
        }
        #expect(sheet.contains("RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1)"), "rows in one bordered card (frames 36/127)")
        #expect(sheet.contains("EPModalTitleBand(title: isMulti ? (pickedNames.map(InviteKidPickerCopy.groupTitle) ?? \"Invite\") : singleTitle)") && sheet.contains(".epSheetPresentation(height: 370)") && !sheet.contains("NavigationStack"), "F9 band + content height, no nav bar in the sheet (frames 36/127)")
        #expect(sheet.contains(".frame(minHeight: 55)"), "row pitch 55 (frames 36/127)")
        #expect(sheet.contains("rowButton(row, targets.player)"), "shared row builder keeps invite.private/group ids")
        let book = Self.source("AvailabilityBookScreen.swift")
        for token in ["session.api.run(.createOffering, request)", "InviteOffering.input(slot: slot, open: open, player: invite.player, methods: invite.methods)", "if invite != nil {\n            confirming = slot\n            return\n        }", "if invite == nil && step == .who {", "InviteOptions.availabilityTitle(invite.player, coach: invite.coachName)"] {
            #expect(book.contains(token), "\(token)")
        }
        #expect(!book.contains("bookTime(BookTimeInput(slotToken: slot.slotToken, playerId: playerId, useCredit: nil, method: nil, requestId: requestId))\n                    session.dataChanged"), "Invite never calls bookTime")
    }

    @Test func anAlreadyInvitedRefusalNamesSelfOrTheChild() throws {
        let err = APIError(code: "conflict", message: "x", status: 409, details: .object(["reason": .string("already_invited"), "bookingId": .string("bkg_1"), "playerId": .string("pl_noah")]))
        #expect(AlreadyInvited.isRefusal(err) && err.detail("bookingId") == "bkg_1")
        #expect(AlreadyInvited.text(playerId: "pl_noah", displayName: "Noah Kim", selfPlayerId: "pl_noah") == "You're invited already.")
        #expect(AlreadyInvited.text(playerId: "pl_noah", displayName: "Noah Kim", selfPlayerId: "pl_dave") == "Noah is invited already.")
        #expect(!AlreadyInvited.isRefusal(APIError(code: "conflict", message: "x", status: 409)))
    }
}
