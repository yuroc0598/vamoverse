import Foundation
import Testing
@testable import VamoKit

struct WaitlistRequestsTests {
    private static let waiting292 = """
    {"items": [{"requestId": "lrq_15ba0cd2c54949328f3fa4d8d5667c84", "playerId": "ply_bc3693cfbf384918bde2d40e566620ed", "name": "Noah Kim", "photoUrl": null, "sub": "Dave asked", "position": 1, "allowed": ["pick_time", "remove"]}]}
    """

    @Test func theWaitingListDecodesTheServersAnswer() throws {
        let list = try VamoJSON.decoder().decode(WaitingLessonList.self, from: Data(Self.waiting292.utf8))
        #expect(list.items.count == 1)
        let row = list.items[0]
        #expect(row.name == "Noah Kim" && row.sub == "Dave asked" && row.position == 1)
        #expect(row.allows("pick_time") && row.allows("remove"))
    }

    private static let place277 = """
    {"bookingId":"bkg_maya_sat5","version":"v_m1","sessionId":"ses_sat5","title":"Saturday Match Play",
     "startsAt":"2026-12-05T19:00:00.000Z","endsAt":"2026-12-05T20:30:00.000Z","place":"Fremont Tennis Center",
     "player":{"playerId":"ply_maya","name":"Maya Chen","photoUrl":null},
     "state":"offered","endReason":null,"position":2,"waitingCount":2,
     "offerExpiresAt":"2026-12-01T12:25:00.000Z","priceCents":4000,"allowed":["take","give_up"]}
    """

    private static let join285 = """
    {"requestId":"bkg_maya_nov30","version":"v_r1","requestedAt":"2026-11-30T23:10:00.000Z",
     "state":"open","endReason":null,"supersededBy":null,
     "player":{"playerId":"ply_maya","name":"Maya Chen","level":"NTRP 3.5","levelNote":"below this group's range","photoUrl":null},
     "coachName":"Alex Rivera",
     "klass":{"sessionId":"ses_nov30","title":"Adult Advanced Group","startsAt":"2026-12-01T03:00:00.000Z",
              "endsAt":"2026-12-01T04:30:00.000Z","place":"Fremont Tennis Center","priceCents":4500,
              "spotsLeft":1,"capacity":8,"booked":7,"offeredHeld":0},
     "seen":{"startsAt":"2026-12-01T03:00:00.000Z","place":"Fremont Tennis Center","priceCents":4500,"cancelWindowHours":24},
     "changed":null,"changedNote":null,"acceptAllowed":true,"overLimitWouldMake":null,
     "position":null,"waitingCount":null,"allowed":["accept","add_to_waitlist","decline"]}
    """

    private static let join290 = """
    {"requestId":"bkg_maya_nov30","version":"v_r2","requestedAt":"2026-11-30T23:10:00.000Z",
     "state":"open","endReason":null,"supersededBy":null,
     "player":{"playerId":"ply_maya","name":"Maya Chen","level":"NTRP 3.5","levelNote":"below this group's range","photoUrl":null},
     "coachName":"Alex Rivera",
     "klass":{"sessionId":"ses_nov30","title":"Adult Advanced Group","startsAt":"2026-12-01T03:00:00.000Z",
              "endsAt":"2026-12-01T04:30:00.000Z","place":"Fremont Tennis Center","priceCents":6500,
              "spotsLeft":1,"capacity":8,"booked":7,"offeredHeld":0},
     "seen":{"startsAt":"2026-12-01T03:00:00.000Z","place":"Fremont Tennis Center","priceCents":4500,"cancelWindowHours":24},
     "changed":[{"field":"price","old":4500,"new":6500}],
     "changedNote":"It now costs $65, not $45.","acceptAllowed":false,"overLimitWouldMake":null,
     "position":null,"waitingCount":null,"allowed":["add_to_waitlist","decline"]}
    """

    private static let lesson291 = """
    {"requestId":"lr_1","version":"v_l1","requestedAt":"2026-11-30T23:10:00.000Z",
     "state":"open","endReason":null,"answeredBy":null,"answeredRef":null,
     "coach":{"providerId":"prv_alex","name":"Alex Rivera"},
     "askedBy":{"userId":"usr_maya","name":"Maya Chen"},
     "player":{"playerId":"ply_maya","name":"Maya Chen","level":"NTRP 3.5","photoUrl":null,"forChild":null},
     "kind":"private","lengthMinutes":60,"priceCents":9000,
     "position":null,"waitingCount":null,"invite":null,"answeredBooking":null,
     "allowed":["pick_time","add_to_waitlist","decline"]}
    """

    private static let quote285 = """
    {"version":"v_q1","sessionId":"ses_nov30","startsAt":"2026-12-01T03:00:00.000Z",
     "endsAt":"2026-12-01T04:30:00.000Z","place":"Fremont Tennis Center","priceCents":4500,
     "spotsLeft":1,"capacity":8,"levelNote":"This group is UTR 6–8. You're NTRP 3.5, so Alex answers first.",
     "owesIfAcceptedCents":4500,"freeCancelUntil":null,"lateCancelCents":4500,"cancelState":"too_late"}
    """

    private static let lessonAvailability291 = """
    {"coachProviderId":"prv_alex","coachName":"Alex Rivera","version":"v_a1","hasOpenTimes":false,
     "kind":"private",
     "players":[{"playerId":"ply_maya","name":"Maya Chen","lengthMinutes":60,"priceCents":9000,
                 "alreadyAsked":false,"requestId":null}]}
    """

    private static let capacity277 = """
    {"sessionId":"ses_sat5","capacity":10,"booked":8,"offeredCount":2,
     "offeredTo":["Kate","Maya"],"message":"Saved. The 2 open spots are offered to the waitlist first."}
    """

    private static func conflict(reason: String, details: String) throws -> APIError {
        let value = try VamoJSON.decoder().decode(JSONValue.self, from: Data(details.utf8))
        return APIError(code: "conflict", message: "Changed.", status: 409, details: value)
    }

    @Test func theOfferedPlaceDecodesWithPositionPriceAndEndTime() throws {
        let place = try VamoJSON.decoder().decode(WaitPlace.self, from: Data(Self.place277.utf8))
        #expect(place.isOffered && !place.isEnded && place.position == 2 && place.waitingCount == 2)
        #expect(place.priceCents == 4000 && place.allows("take") && place.allows("give_up") && !place.allows("leave"))
        #expect(place.player.name == "Maya Chen" && place.offerExpiresAt != nil)
    }

    @Test func aSpotThatOpenedSaysUntilWhenItIsHeld() throws {
        let until = try #require(VamoJSON.parseDate("2026-12-31T17:00:00.000Z"))
        #expect(WaitPlaceLogic.openedLine(until: until, timeZone: "America/Los_Angeles") == "A spot opened · held until Thu, Dec 31 at 9 AM")
    }

    @Test func theOfferedPlaceDecodesItsPayOptions() throws {
        let place = try VamoJSON.decoder().decode(WaitPlace.self, from: Data("""
        {"bookingId":"bkg_lee","version":"v_l1","sessionId":"ses_1","title":"Saturday Match Play",
         "startsAt":"2026-12-05T19:00:00.000Z","endsAt":"2026-12-05T20:30:00.000Z","place":"Court",
         "player":{"playerId":"ply_lee","name":"Lee Ann","photoUrl":null},
         "state":"offered","endReason":null,"position":1,"waitingCount":1,
         "offerExpiresAt":"2026-12-01T12:25:00.000Z","priceCents":4000,"allowed":["take","give_up"],
         "payOptions":[{"method":"card","priceCents":4000,"processingFeeCents":130,"totalCents":4130,"cardTiming":"at_booking","timingText":null},
                       {"method":"venmo","priceCents":4000,"processingFeeCents":0,"totalCents":4000,"cardTiming":null,"timingText":null},
                       {"method":"cash","priceCents":4000,"processingFeeCents":0,"totalCents":4000,"cardTiming":null,"timingText":null}]}
        """.utf8))
        #expect(place.payOptions?.map(\.method) == ["card", "venmo", "cash"])
        #expect(place.payOptions?.first?.totalCents == 4130)
    }

    @Test func theOpenJoinCardDecodesWithSeenPriceAndAccept() throws {
        let card = try VamoJSON.decoder().decode(JoinCard.self, from: Data(Self.join285.utf8))
        #expect(card.state == "open" && !card.isChanged && card.acceptAllowed)
        #expect(card.klass.priceCents == 4500 && card.seen.priceCents == 4500)
        #expect(card.allows("accept") && card.coachName == "Alex Rivera")
    }

    @Test func theChangedJoinCardDropsAcceptAndKeepsOneSentence() throws {
        let card = try VamoJSON.decoder().decode(JoinCard.self, from: Data(Self.join290.utf8))
        #expect(card.isChanged && !card.acceptAllowed && !card.allows("accept"))
        #expect(card.changedNote == "It now costs $65, not $45.")
        #expect(card.changed?.first?.field == "price" && card.changed?.first?.oldCents == 4500 && card.changed?.first?.newCents == 6500)
    }

    @Test func theLessonCardDecodesWithLengthPriceAndLevel() throws {
        let card = try VamoJSON.decoder().decode(LessonCard.self, from: Data(Self.lesson291.utf8))
        #expect(card.state == "open" && card.kind == "private" && card.lengthMinutes == 60 && card.priceCents == 9000)
        #expect(card.player.level == "NTRP 3.5" && card.allows("pick_time") && card.invite == nil)
        #expect(card.askedBy?.name == "Maya Chen")
    }

    @Test func theWaitingClassRowDecodesWithAdmitPreview() throws {
        let row = try VamoJSON.decoder().decode(WaitlistClassPlayer.self, from: Data("""
        {"bookingId":"bkg_kate","playerId":"ply_kate","name":"Kate Moss","state":"waiting",
         "position":1,"heldUntil":null,"paid":null,
         "admitPreview":{"wouldMake":9,"priceCents":4000},"allowed":["admit","remove"]}
        """.utf8))
        #expect(row.position == 1 && row.admitPreview?.wouldMake == 9 && row.admitPreview?.priceCents == 4000)
        #expect(row.allows("admit") && row.allows("remove"))
    }

    @Test func theJoinQuoteDecodesWithOwesAndCancelState() throws {
        let quote = try VamoJSON.decoder().decode(JoinQuote.self, from: Data(Self.quote285.utf8))
        #expect(quote.owesIfAcceptedCents == 4500 && quote.cancellingIsTooLate && !quote.hasNoLateFee)
        #expect(quote.spotsLeft == 1 && quote.levelNote?.contains("UTR 6–8") == true)
    }

    @Test func theLessonAvailabilityDecodesWithAskablePlayers() throws {
        let read = try VamoJSON.decoder().decode(LessonAvailability.self, from: Data(Self.lessonAvailability291.utf8))
        #expect(!read.hasOpenTimes && read.askable.count == 1)
        #expect(read.askable[0].lengthMinutes == 60 && read.askable[0].priceCents == 9000)
    }

    @Test func theCapacitySaveDecodesWithOffersAndMessage() throws {
        let saved = try VamoJSON.decoder().decode(CapacitySaved.self, from: Data(Self.capacity277.utf8))
        #expect(saved.capacity == 10 && saved.offeredCount == 2 && saved.offeredTo == ["Kate", "Maya"])
    }

    @Test func theExpiredOfferConflictCarriesTheFreshPlace() throws {
        let error = try Self.conflict(reason: "offer_expired", details: "{\"reason\":\"offer_expired\",\"place\":\(Self.place277)}")
        #expect(error.reason == "offer_expired")
        #expect(error.waitPlaceConflict()?.state == "offered" && error.waitPlaceConflict()?.version == "v_m1")
    }

    @Test func theChangedRequestConflictCarriesTheFreshCard() throws {
        let error = try Self.conflict(reason: "request_changed", details: "{\"reason\":\"request_changed\",\"card\":\(Self.join290)}")
        #expect(error.joinCardConflict()?.changedNote == "It now costs $65, not $45.")
        #expect(error.joinCardConflict()?.allows("accept") == false)
    }

    @Test func theChangedQuoteConflictCarriesTheFreshQuote() throws {
        let error = try Self.conflict(reason: "price_changed", details: "{\"reason\":\"price_changed\",\"quote\":\(Self.quote285)}")
        #expect(error.joinQuoteConflict()?.priceCents == 4500 && error.joinQuoteConflict()?.version == "v_q1")
    }

    @Test func theLimitTooLowConflictCarriesTheLowestThatWorks() throws {
        let error = try Self.conflict(reason: "limit_too_low", details: "{\"reason\":\"limit_too_low\",\"card\":{\"lowestThatWorks\":10,\"booked\":8,\"held\":2}}")
        #expect(error.limitTooLowConflict()?.lowestThatWorks == 10)
        #expect(error.limitTooLowConflict()?.held == 2)
    }

    @Test func theFlatLimitTooLowConflictCarriesTheLowestThatWorks() throws {
        let error = try Self.conflict(reason: "limit_too_low", details: "{\"reason\":\"limit_too_low\",\"lowestThatWorks\":9,\"booked\":7,\"held\":2}")
        #expect(error.limitTooLowConflict()?.lowestThatWorks == 9)
        #expect(error.limitTooLowConflict()?.booked == 7)
    }

    @Test func theClashConflictCarriesTheOtherEvent() throws {
        let error = try Self.conflict(reason: "clash", details: "{\"reason\":\"clash\",\"other\":{\"title\":\"3.5 Doubles Clinic\",\"startsAt\":\"2026-12-10T18:00:00.000Z\",\"endsAt\":\"2026-12-10T19:30:00.000Z\"}}")
        #expect(error.clashConflict()?.title == "3.5 Doubles Clinic")
        #expect(PickTimeLogic.clashBody(other: error.clashConflict()!, timeZone: "America/Los_Angeles") == "3.5 Doubles Clinic, 10–11:30 AM, is at the same time.")
    }

    @Test func theKindLineFallsBackWithoutTerms() throws {
        let read = try VamoJSON.decoder().decode(LessonAvailability.self, from: Data(Self.lessonAvailability291.utf8))
        #expect(LessonAskLogic.kindLine(kind: "private", player: read.askable[0], coachFirst: "Alex") == "Private lesson \u{00B7} 60 min \u{00B7} $90")
        let bare = try VamoJSON.decoder().decode(LessonAvailability.self, from: Data("{\"coachProviderId\":\"c\",\"coachName\":\"Alex Rivera\",\"version\":\"v\",\"hasOpenTimes\":false,\"players\":[{\"playerId\":\"p\",\"name\":\"Maya\",\"junior\":false,\"lengthMinutes\":null,\"priceCents\":null,\"alreadyAsked\":false,\"requestId\":null}]}".utf8))
        #expect(LessonAskLogic.kindLine(kind: "hitting", player: bare.askable[0], coachFirst: "Alex") == "Ask Alex for paid hitting")
    }

    @Test func theOpenTimesConflictCarriesTheFreshLessonAvailability() throws {
        let error = try Self.conflict(reason: "has_open_times", details: "{\"reason\":\"has_open_times\",\"availability\":\(Self.lessonAvailability291)}")
        #expect(error.lessonAvailabilityConflict()?.coachName == "Alex Rivera")
        #expect(error.lessonAvailabilityConflict()?.askable.count == 1)
    }

    @Test func theGoneBookingConflictCarriesIdAndStatus() throws {
        let error = try Self.conflict(reason: "booking_cancelled", details: "{\"reason\":\"booking_cancelled\",\"booking\":{\"id\":\"bkg_1\",\"status\":\"cancelled\"}}")
        #expect(error.bookingConflict()?.id == "bkg_1" && error.bookingConflict()?.status == "cancelled")
    }

    @Test func theInputsOmitEveryUnsetKey() throws {
        let take = try JSONSerialization.jsonObject(with: JSONEncoder().encode(TakeOfferInput(bookingId: "b", version: "v", requestId: "k"))) as? [String: Any]
        #expect(Set((take ?? [:]).keys) == ["bookingId", "version", "requestId"])
        let ask = try JSONSerialization.jsonObject(with: JSONEncoder().encode(CreateLessonRequestInput(coachProviderId: "c", playerId: "p", requestId: "k"))) as? [String: Any]
        #expect(Set((ask ?? [:]).keys) == ["coachProviderId", "playerId", "requestId"])
        let back = try JSONSerialization.jsonObject(with: JSONEncoder().encode(CreateBookingInput(sessionId: "s", playerIds: ["p"], useCredit: false, requestId: "k"))) as? [String: Any]
        #expect((back?["version"] as? String) == nil)
    }

    @Test func theCallsUseTheNewOperations() throws {
        #expect(Call<LeaveWaitlistInput, WaitPlace>.leaveWaitlist.operation == .leaveWaitlist)
        #expect(Call<TakeOfferInput, TakeOfferResult>.takeOffer.operation == .takeOffer)
        #expect(Call<DeclineOfferInput, WaitPlace>.declineOffer.operation == .declineOffer)
        #expect(Call<TakeBackRequestInput, JoinCard>.takeBackRequest.operation == .takeBackRequest)
        #expect(Call<BookingCardInput, JoinCard>.getJoinRequest.operation == .getJoinRequest)
        #expect(Call<BookingCardInput, WaitPlace>.getWaitPlace.operation == .getWaitPlace)
        #expect(Call<CreateLessonRequestInput, LessonCard>.createLessonRequest.operation == .createLessonRequest)
        #expect(Call<LessonRequestInput, LessonCard>.getLessonRequest.operation == .getLessonRequest)
        #expect(Call<LessonAvailabilityInput, LessonAvailability>.getLessonAvailability.operation == .getLessonAvailability)
        #expect(Call<JoinQuoteInput, JoinQuote>.getJoinQuote.operation == .getJoinQuote)
        #expect(Call<LessonTakeBackInput, LessonCard>.takeBackLessonRequest.operation == .takeBackLessonRequest)
        #expect(Call<JoinRequestInput, JoinCard>.getCoachJoinRequest.operation == .getCoachJoinRequest)
        #expect(Call<AcceptJoinInput, JoinCard>.acceptJoinRequest.operation == .acceptJoinRequest)
        #expect(Call<WaitlistJoinInput, JoinCard>.waitlistJoinRequest.operation == .waitlistJoinRequest)
        #expect(Call<DeclineJoinInput, JoinCard>.declineJoinRequest.operation == .declineJoinRequest)
        #expect(Call<AdmitWaitlistInput, AdmitResult>.admitWaitlisted.operation == .admitBooking)
        #expect(Call<RemoveFromWaitlistInput, WaitPlace>.removeFromWaitlist.operation == .removeFromWaitlist)
        #expect(Call<NoInput, WaitingLessonList>.listWaitingForLessons.operation == .listWaitingForLessons)
        #expect(Call<JoinRequestInput, LessonCard>.getCoachLessonRequest.operation == .getCoachLessonRequest)
        #expect(Call<LessonWaitlistInput, LessonCard>.waitlistLessonRequest.operation == .waitlistLessonRequest)
        #expect(Call<LessonDeclineInput, LessonCard>.declineLessonRequest.operation == .declineLessonRequest)
        #expect(Call<LessonRemoveInput, LessonCard>.removeLessonRequest.operation == .removeLessonRequest)
    }

    @Test func theTermsChangedConflictCarriesLinesAndVersion() throws {
        let error = try Self.conflict(reason: "terms_changed", details: """
        {"reason":"terms_changed","was":{"windowHours":24,"feePct":100,"feeCents":9000},
         "now":{"windowHours":24,"feePct":50,"feeCents":4500},
         "lines":["Alex changed the cancellation terms: the late fee is now $45 (half), not $90 (the full price).","Nothing was booked or charged."],
         "termsVersion":"24.50.9000.60.day_before.5e6f7a8b"}
        """)
        #expect(error.reason == "terms_changed")
        let conflict = try #require(error.termsChangedConflict())
        #expect(conflict.lines == ["Alex changed the cancellation terms: the late fee is now $45 (half), not $90 (the full price).", "Nothing was booked or charged."])
        #expect(conflict.termsVersion == "24.50.9000.60.day_before.5e6f7a8b")
    }

    @Test func bookTimeSendsTheTermsVersion() throws {
        let with = try JSONEncoder().encode(BookTimeInput(slotToken: "tok", termsVersion: "tv_1"))
        #expect(String(data: with, encoding: .utf8)?.contains("\"termsVersion\":\"tv_1\"") == true)
        let without = try JSONEncoder().encode(BookTimeInput(slotToken: "tok"))
        #expect(String(data: without, encoding: .utf8)?.contains("termsVersion") == false)
        let quote = try VamoJSON.decoder().decode(SlotQuote.self, from: Data("""
        {"priceCents":9000,"payOptions":[],"suggestedMethod":null,"credits":0,"bookable":true,"howToPay":null,"termsVersion":"tv_1"}
        """.utf8))
        #expect(quote.termsVersion == "tv_1")
    }
}

struct WaitPlaceLogicTests {
    private static func date(_ iso: String) throws -> Date {
        try #require(VamoJSON.parseDate(iso))
    }

    private static func place() throws -> WaitPlace {
        try VamoJSON.decoder().decode(WaitPlace.self, from: Data("""
        {"bookingId":"b","version":"v","sessionId":"s","title":"Saturday Match Play",
         "startsAt":"2026-12-05T19:00:00.000Z","endsAt":"2026-12-05T20:30:00.000Z","place":"Fremont Tennis Center",
         "player":{"playerId":"ply_noah","name":"Noah Kim","photoUrl":null},
         "state":"waiting","endReason":null,"position":3,"waitingCount":3,
         "offerExpiresAt":null,"priceCents":4000,"allowed":["leave"]}
        """.utf8))
    }

    @Test func theHeldUntilReadsLikeTheMock() throws {
        #expect(WaitPlaceLogic.heldUntil(try Self.date("2026-12-01T12:25:00.000Z"), timeZone: "America/Los_Angeles") == "Tue, Dec 1 at 4:25 AM")
    }

    @Test func theSpanLineNamesTitleDayAndRange() throws {
        #expect(WaitPlaceLogic.spanLine(try Self.place(), timeZone: "America/Los_Angeles") == "Saturday Match Play · Sat, Dec 5 · 11 AM–12:30 PM")
    }

    @Test func theWaitingLineNamesSelfOrTheChild() throws {
        let place = try Self.place()
        #expect(WaitPlaceLogic.waitingLine(place, isSelf: true) == "You’re #3 on the waitlist.")
        #expect(WaitPlaceLogic.waitingLine(place, isSelf: false) == "Noah Kim is #3 on the waitlist.")
        let unnumbered = try VamoJSON.decoder().decode(WaitPlace.self, from: Data("""
        {"bookingId":"b","version":"v","sessionId":"s","title":"Saturday Match Play",
         "startsAt":"2026-12-05T19:00:00.000Z","endsAt":"2026-12-05T20:30:00.000Z","place":"Fremont Tennis Center",
         "player":{"playerId":null,"name":"Noah Kim","photoUrl":null},
         "state":"waiting","endReason":null,"position":null,"waitingCount":3,
         "offerExpiresAt":null,"priceCents":4000,"allowed":["leave"]}
        """.utf8))
        #expect(WaitPlaceLogic.waitingLine(unnumbered, isSelf: true) == "You’re on the waitlist.")
        #expect(WaitPlaceLogic.waitingLine(unnumbered, isSelf: false) == "Noah Kim is on the waitlist.")
        #expect(WaitPlaceLogic.leaveBody(unnumbered, isSelf: true) == "You lose your place in line.")
        #expect(WaitPlaceLogic.leaveBody(unnumbered, isSelf: false) == "Noah Kim loses the place in line.")
    }

    @Test func theLeaveBodyNamesThePlaceInLine() throws {
        let place = try Self.place()
        #expect(WaitPlaceLogic.leaveBody(place, isSelf: true) == "You lose your place in line (#3).")
        #expect(WaitPlaceLogic.leaveBody(place, isSelf: false) == "Noah Kim loses the place in line (#3).")
        #expect(WaitPlaceLogic.positionMovedNotice(position: 2) == "You’re #2 in line now. Nothing was given up.")
        #expect(WaitPlaceLogic.positionMovedNotice(position: nil) == "Your place in line changed. Nothing was given up.")
    }

    @Test func theOfferedLinesUseTheFrozenPriceAndEndTime() throws {
        #expect(WaitPlaceLogic.takeLabel(priceCents: 4000) == "Take the spot · $40")
        #expect(WaitPlaceLogic.takeByLine(try Self.date("2026-12-01T12:25:00.000Z"), timeZone: "America/Los_Angeles") == "Take it by Tue, Dec 1 at 4:25 AM")
        #expect(WaitPlaceLogic.giveUpBody(isSelf: true, name: "Noah Kim") == "The spot goes to the next person, and you leave the waitlist.")
        #expect(WaitPlaceLogic.giveUpBody(isSelf: false, name: "Noah Kim") == "The spot goes to the next person, and Noah Kim leaves the waitlist.")
    }

    @Test func theEndLineFollowsTheReason() throws {
        #expect(WaitPlaceLogic.endLine(endReason: "expired", coachFirst: "Alex", subject: "you") == "This offer expired. Nothing was booked or charged.")
        #expect(WaitPlaceLogic.endLine(endReason: "left", coachFirst: "Alex", subject: "you") == "You left the waitlist · no booking made.")
        #expect(WaitPlaceLogic.endLine(endReason: "removed", coachFirst: "Alex", subject: "you") == "Alex took you off the waitlist. Nothing was charged.")
        #expect(WaitPlaceLogic.endLine(endReason: "removed", coachFirst: "Alex", subject: "Noah") == "Alex took Noah off the waitlist. Nothing was charged.")
        #expect(WaitPlaceLogic.endLine(endReason: "started", coachFirst: "Alex", subject: "you") == "The class has started, so the waitlist is closed. Nothing was charged.")
    }
}

struct PickTimeLogicTests {
    private static func request(child: Bool) throws -> LessonCard {
        try VamoJSON.decoder().decode(LessonCard.self, from: Data("""
        {"requestId":"lr_1","version":"v_l1","requestedAt":"2026-11-30T23:10:00.000Z",
         "state":"open","endReason":null,"answeredBy":null,"answeredRef":null,
         "coach":{"providerId":"prv_alex","name":"Alex Rivera"},
         "askedBy":{"userId":"usr_dave","name":"Dave Kim"},
         "player":{"playerId":"ply_noah","name":"Noah Kim","level":"UTR 4.5","photoUrl":null,
                   "forChild":\(child ? "\"Noah Kim\"" : "null")},
         "kind":"private","lengthMinutes":60,"priceCents":9000,
         "position":null,"waitingCount":null,"invite":null,"answeredBooking":null,
         "allowed":["pick_time"]}
        """.utf8))
    }

    @Test func thePrefillTakesPlayerLengthAndPriceFromAnOpenRequest() throws {
        let found = try #require(LessonRequestPrefill.of(Self.request(child: true)))
        #expect(found.requestId == "lr_1" && found.playerId == "ply_noah" && found.playerName == "Noah Kim")
        #expect(found.viewerName == "Dave Kim" && found.forChild == "Noah Kim")
        #expect(found.lengthMinutes == 60 && found.priceCents == 9000)
        let mine = try #require(LessonRequestPrefill.of(Self.request(child: false)))
        #expect(mine.viewerName == "Dave Kim" && mine.forChild == nil)
    }

    @Test func thePrefillRefusesARequestThatIsNotOpenAnyMore() throws {
        let raw = """
        {"requestId":"lr_1","version":"v_l1","requestedAt":"2026-11-30T23:10:00.000Z",
         "state":"done","endReason":null,"answeredBy":null,"answeredRef":null,
         "coach":{"providerId":"prv_alex","name":"Alex Rivera"},
         "askedBy":{"userId":"usr_dave","name":"Dave Kim"},
         "player":{"playerId":"ply_noah","name":"Noah Kim","level":null,"photoUrl":null,"forChild":null},
         "kind":"private","lengthMinutes":60,"priceCents":9000,
         "position":null,"waitingCount":null,"invite":null,"answeredBooking":null,
         "allowed":[]}
        """
        let closed = try VamoJSON.decoder().decode(LessonCard.self, from: Data(raw.utf8))
        #expect(LessonRequestPrefill.of(closed) == nil)
    }

    @Test func theViewerIsThePlayerOrTheParent() throws {
        #expect(PickTimeLogic.viewerFirst(try Self.request(child: false)) == "Noah")
        #expect(PickTimeLogic.viewerFirst(try Self.request(child: true)) == "Dave")
    }

    @Test func thePreviewAndToastReadLikeTheMock() throws {
        let request = try Self.request(child: false)
        #expect(PickTimeLogic.preview(request: request, day: "Thu, Dec 3", range: "8–9 PM", place: "Fremont Tennis Center", priceCents: 9000) == "Thu, Dec 3, 8–9 PM · Fremont Tennis Center · $90 for 60 min")
        #expect(PickTimeLogic.sentToast(request: request, day: "Thu, Dec 10", range: "8–9 PM", priceCents: 9000) == "Invite sent to Noah: Thu, Dec 10 · 8–9 PM, $90.")
        let kid = try Self.request(child: true)
        #expect(PickTimeLogic.sentToast(request: kid, day: "Thu, Dec 10", range: "8–9 PM", priceCents: 9000) == "Invite sent to Dave for Noah: Thu, Dec 10 · 8–9 PM, $90.")
    }

    @Test func theDefaultStartIsNineTheNextMorning() throws {
        let now = try #require(VamoJSON.parseDate("2026-12-01T12:00:00.000Z"))
        let start = PickTimeLogic.defaultStart(timeZone: "America/Los_Angeles", now: now)
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/Los_Angeles") ?? .gmt
        let parts = calendar.dateComponents([.year, .month, .day, .hour, .minute], from: start)
        #expect(parts.year == 2026 && parts.month == 12 && parts.day == 2 && parts.hour == 9 && parts.minute == 0)
    }

    @Test func theInviteCarriesPlayerLengthPriceAndRequest() throws {
        let start = try #require(VamoJSON.parseDate("2026-12-11T04:00:00.000Z"))
        let built = PickTimeLogic.input(request: try Self.request(child: true), start: start, timeZone: "America/Los_Angeles", priceCents: 9000, courtId: "crt_1", place: "", methods: ["venmo"])
        #expect(built.kind == "private" && built.audience == "juniors" && built.capacity == 1)
        #expect(built.forPlayerId == "ply_noah" && built.lessonRequestId == "lr_1")
        #expect(built.startDate == "2026-12-10" && built.startTime == "20:00" && built.durationMinutes == 60)
        #expect(built.priceCents == 9000 && built.methods == ["venmo"] && built.visibility == "invite")
        #expect(built.courtId == "crt_1" && built.repeatWeekdays == nil && built.slotsPerDay == 1)
    }
}

struct JoinQuoteLogicTests {
    private static func quote(price: Int = 4500, state: String = "too_late", free: String? = nil, late: Int = 4500, start: String = "2026-12-01T03:00:00.000Z", place: String? = "Fremont Tennis Center", hours: Int? = nil) throws -> JoinQuote {
        try VamoJSON.decoder().decode(JoinQuote.self, from: Data("""
        {"version":"v_q","sessionId":"ses","startsAt":"\(start)","endsAt":"2026-12-01T04:30:00.000Z",
         "place":\(place == nil ? "null" : "\"\(place!)\""),"priceCents":\(price),
         "spotsLeft":1,"capacity":8,"levelNote":"This group is UTR 6–8.",
         "owesIfAcceptedCents":\(price),"freeCancelUntil":\(free == nil ? "null" : "\"\(free!)\""),
         "lateCancelCents":\(late),"cancelState":"\(state)","cancelWindowHours":\(hours == nil ? "null" : "\(hours!)")}
        """.utf8))
    }

    @Test func thePanelLinesReadLikeTheMock() throws {
        let quote = try Self.quote()
        #expect(JoinQuoteLogic.justLine(startsAt: quote.startsAt, endsAt: quote.endsAt, timeZone: "America/Los_Angeles") == "Just Mon, Nov 30 · 7–8:30 PM.")
        #expect(JoinQuoteLogic.cancelSentence(quote, timeZone: "America/Los_Angeles") == "It starts in less than 24 hours, so cancelling then costs $45.")
        #expect(JoinQuoteLogic.spotsLine(spotsLeft: 1, capacity: 8) == "1 of 8 spots left.")
        #expect(JoinQuoteLogic.spotsLine(spotsLeft: 0, capacity: 8) == "Full · 8 of 8 booked.")
        #expect(JoinQuoteLogic.sentToast(coachFirst: "Alex") == "Sent. Alex answers first. Nothing is charged until you’re in.")
    }

    @Test func theFreeCancelSentenceNamesTheCutoff() throws {
        let quote = try Self.quote(state: "free_until", free: "2026-12-07T03:00:00.000Z")
        #expect(JoinQuoteLogic.cancelSentence(quote, timeZone: "America/Los_Angeles") == "Cancelling is free until Sun, Dec 6 at 7 PM. After that it costs $45.")
        #expect(JoinQuoteLogic.cancelSentence(try Self.quote(state: "no_fee"), timeZone: "America/Los_Angeles") == "Cancelling is free until it starts.")
    }

    @Test func theLateSentenceUsesTheCoachsHours() throws {
        for (hours, span) in [(1, "1 hour"), (24, "24 hours"), (48, "48 hours"), (72, "72 hours")] {
            let quote = try Self.quote(hours: hours)
            #expect(JoinQuoteLogic.cancelSentence(quote, timeZone: "America/Los_Angeles") == "It starts in less than \(span), so cancelling then costs $45.")
        }
        #expect(JoinQuoteLogic.cancelSentence(try Self.quote(hours: nil), timeZone: "America/Los_Angeles") == "It starts in less than 24 hours, so cancelling then costs $45.")
    }

    @Test func theNewsNamesWhatChanged() throws {
        let old = try Self.quote()
        #expect(JoinQuoteLogic.news(old: old, new: try Self.quote(price: 6500), reason: "price_changed", coachFirst: "Alex", timeZone: "America/Los_Angeles") == "It now costs $65, not $45.")
        #expect(JoinQuoteLogic.news(old: old, new: try Self.quote(start: "2026-12-01T04:00:00.000Z"), reason: "time_changed", coachFirst: "Alex", timeZone: "America/Los_Angeles") == "It is now 8–8:30 PM.")
        #expect(JoinQuoteLogic.news(old: old, new: try Self.quote(place: "Central Park Courts"), reason: "place_changed", coachFirst: "Alex", timeZone: "America/Los_Angeles") == "It is now at Central Park Courts.")
        #expect(JoinQuoteLogic.news(old: try Self.quote(hours: 24), new: try Self.quote(hours: 48), reason: "terms_changed", coachFirst: "Alex", timeZone: "America/Los_Angeles") == "Alex changed the cancellation terms: free cancelling now ends 48 hours before, not 24.")
        #expect(JoinQuoteLogic.news(old: try Self.quote(price: 4000, late: 4000), new: try Self.quote(price: 4000, late: 2000), reason: "terms_changed", coachFirst: "Alex", timeZone: "America/Los_Angeles") == "Alex changed the cancellation terms: the late fee is now $20 (half), not $40 (the full price).")
        #expect(JoinQuoteLogic.news(old: old, new: try Self.quote(state: "no_fee"), reason: "terms_changed", coachFirst: "Alex", timeZone: "America/Los_Angeles") == "It’s too late to cancel for free now.")
        #expect(JoinQuoteLogic.news(old: try Self.quote(hours: 24), new: try Self.quote(price: 6500, start: "2026-12-01T04:00:00.000Z", place: "Central Park Courts", hours: 48), reason: "version_changed", coachFirst: "Alex", timeZone: "America/Los_Angeles") == "Alex changed the cancellation terms: free cancelling now ends 48 hours before, not 24. It is now 8–8:30 PM. It is now at Central Park Courts. It now costs $65, not $45.")
    }
}

struct LessonAskLogicTests {
    @Test func theRequestLinesReadLikeTheMock() throws {
        #expect(LessonAskLogic.noTimesLine(coachFirst: "Alex") == "Alex has no open times right now.")
        #expect(LessonAskLogic.kindLine(kind: "private", lengthMinutes: 60, priceCents: 9000) == "Private lesson · 60 min · $90")
        #expect(LessonAskLogic.kindLine(kind: "hitting", lengthMinutes: 90, priceCents: 6000) == "Paid hitting · 90 min · $60")
        #expect(LessonAskLogic.inviteLine(coachFirst: "Alex") == "Alex picks the time and sends you an invite. Asking costs nothing.")
        #expect(LessonAskLogic.askButton(kind: "private", forChild: nil) == "Request a lesson")
        #expect(LessonAskLogic.askButton(kind: "hitting", forChild: nil) == "Request a session")
        #expect(LessonAskLogic.askButton(kind: "private", forChild: "Noah") == "Request a lesson for Noah")
        #expect(LessonAskLogic.sentToast(coachFirst: "Alex") == "Sent. Alex picks a time and sends you an invite.")
        #expect(LessonAskLogic.openTimesToast(coachFirst: "Alex") == "Alex has open times now. Pick one. Nothing was sent.")
        #expect(LessonAskLogic.alreadyAskedToast(coachFirst: "Alex") == "You already asked. Alex hasn’t picked a time yet.")
    }

    @Test func theCardStatesReadLikeTheMock() throws {
        func card(state: String, position: Int? = nil, endReason: String? = nil) throws -> LessonCard {
            try VamoJSON.decoder().decode(LessonCard.self, from: Data("""
            {"requestId":"lr_1","version":"v","requestedAt":"2026-11-30T23:10:00.000Z",
             "state":"\(state)","endReason":\(endReason == nil ? "null" : "\"\(endReason!)\""),"answeredBy":null,"answeredRef":null,
             "coach":{"providerId":"prv_alex","name":"Alex Rivera"},
             "askedBy":{"userId":"u","name":"Maya Chen"},
             "player":{"playerId":"p","name":"Maya Chen","level":"NTRP 3.5","photoUrl":null,"forChild":null},
             "kind":"private","lengthMinutes":60,"priceCents":9000,
             "position":\(position == nil ? "null" : "\(position!)"),"waitingCount":null,
             "invite":null,"answeredBooking":null,"allowed":[]}
            """.utf8))
        }
        let open = LessonAskLogic.stateLines(try card(state: "open"), timeZone: "America/Los_Angeles")
        #expect(open.title == "Waiting for Alex" && open.body == "Nothing is booked or charged." && open.takeBack)
        let waiting = LessonAskLogic.stateLines(try card(state: "waitlisted", position: 1), timeZone: "America/Los_Angeles")
        #expect(waiting.title == "You’re #1 on Alex’s waitlist" && waiting.takeBack)
        let declined = LessonAskLogic.stateLines(try card(state: "declined"), timeZone: "America/Los_Angeles")
        #expect(declined.title == "Alex declined" && !declined.takeBack)
        let removed = LessonAskLogic.stateLines(try card(state: "removed"), timeZone: "America/Los_Angeles")
        #expect(removed.title == "Alex took you off the waitlist" && !removed.takeBack)
        let blocked = LessonAskLogic.stateLines(try card(state: "expired", endReason: "blocked"), timeZone: "America/Los_Angeles")
        #expect(blocked.title == "This request is closed" && blocked.body == "Nothing was charged." && !blocked.takeBack)
        #expect(LessonAskLogic.whoLine(forChild: "Noah Kim", level: "UTR 4.5") == "Noah · UTR 4.5")
        #expect(LessonAskLogic.cardBand(kind: "private") == "You asked for a private lesson")
        #expect(LessonAskLogic.cardBand(kind: "hitting") == "You asked to hit")
        #expect(LessonAskLogic.lengthLine(lengthMinutes: 60, coachFirst: "Alex") == "60 min · Alex picks the time")
    }
}

struct ClassWaitlistLogicTests {
    private static func entry(status: String, state: String? = nil, paid: String? = nil, paymentStatus: String = "unpaid", position: Int? = nil, heldUntil: String? = nil, admit: Bool? = nil, remove: Bool = true, remind: Bool = true, markPaid: Bool = true, allowed: [String]? = nil, approve: Bool = false, decline: Bool = false, claim: String? = nil, methods: [String]? = nil, fix: String? = nil) throws -> RosterEntry {
        try VamoJSON.decoder().decode(RosterEntry.self, from: Data("""
        {"bookingId":"bkg_1","playerId":"ply_1","playerName":"Kate Moss","junior":false,
         "status":"\(status)","paymentStatus":"\(paymentStatus)","priceCents":4000,
         "actions":{"admit":\(admit == nil ? "null" : "\(admit!)"),"markPaid":\(markPaid),"waive":false,"remind":\(remind),"remove":\(remove),"approve":\(approve),"decline":\(decline),"attendance":false,"refundSent":false},
         "state":\(state == nil ? "null" : "\"\(state!)\""),"paid":\(paid == nil ? "null" : "\"\(paid!)\""),
         "position":\(position == nil ? "null" : "\(position!)"),
         "heldUntil":\(heldUntil == nil ? "null" : "\"\(heldUntil!)\""),
         "allowed":\(allowed == nil ? "null" : "[\(allowed!.map { "\"\($0)\"" }.joined(separator: ","))]"),
         "sentClaim":\(claim ?? "null"),"markPaidMethods":\(methods == nil ? "null" : "[\(methods!.map { "\"\($0)\"" }.joined(separator: ","))]"),"paidFix":\(fix ?? "null"),
         "admitPreview":{"wouldMake":9,"priceCents":4000},"version":"v_r"}
        """.utf8))
    }

    @Test func theRowStatePrefersTheWaitlistState() throws {
        #expect(ClassWaitlistLogic.rowState(try Self.entry(status: "waitlisted")) == "waiting")
        #expect(ClassWaitlistLogic.rowState(try Self.entry(status: "confirmed", state: "offered")) == "offered")
        #expect(ClassWaitlistLogic.rowState(try Self.entry(status: "confirmed")) == "booked")
    }

    @Test func theBadgeAndSublineNameHoldAndPlace() throws {
        let waiting = try Self.entry(status: "waitlisted", position: 2)
        #expect(ClassWaitlistLogic.badge(waiting) == "Waitlist")
        #expect(ClassWaitlistLogic.subline(waiting, timeZone: "America/Los_Angeles") == "On the waitlist · #2")
        let offered = try Self.entry(status: "offered", state: "offered", heldUntil: "2026-12-01T12:25:00.000Z")
        #expect(ClassWaitlistLogic.badge(offered) == "Spot offered")
        #expect(ClassWaitlistLogic.subline(offered, timeZone: "America/Los_Angeles") == "Spot offered · held until Tue, Dec 1 at 4:25 AM")
    }

    @Test func theMenuFollowsStateAndPayment() throws {
        #expect(ClassWaitlistLogic.menu(try Self.entry(status: "confirmed", paid: "paid")).map(\.id) == ["remove"])
        #expect(ClassWaitlistLogic.menu(try Self.entry(status: "confirmed", paid: "paid", methods: ["venmo", "zelle"])).map(\.id) == ["remove"])
        let fix = #"{"target":{"bookingId":"bkg_1","registrationId":null},"methods":["venmo","zelle"],"current":"venmo","changeLabel":"c","notPaidLabel":"n","notPaidConfirm":"q"}"#
        #expect(ClassWaitlistLogic.menu(try Self.entry(status: "confirmed", paid: "paid", methods: ["venmo", "zelle"], fix: fix)).map(\.id) == ["changePaid", "remove"])
        #expect(ClassWaitlistLogic.menu(try Self.entry(status: "confirmed")).map(\.id) == ["remind", "markPaid", "remove"])
        #expect(ClassWaitlistLogic.menu(try Self.entry(status: "waitlisted", admit: true)).map(\.id) == ["admit", "removeWaitlist"])
        #expect(ClassWaitlistLogic.menu(try Self.entry(status: "offered", state: "offered")).map(\.id) == ["removeWaitlist"])
        #expect(ClassWaitlistLogic.menu(try Self.entry(status: "invited", state: "invited")).map(\.id) == ["remind", "cancelInvite"])
        #expect(ClassWaitlistLogic.menu(try Self.entry(status: "requested", approve: true, decline: true)).map(\.id) == ["approve", "decline"])
        let reported = try Self.entry(status: "confirmed", paid: "reported", claim: #"{"method":"venmo","at":"2026-12-01T00:25:00.000Z","amountCents":3500,"backCents":0,"checkId":"c1"}"#, methods: ["venmo", "zelle", "cash"])
        #expect(reported.sentClaim?.checkId == "c1")
        #expect(ClassWaitlistLogic.menu(reported).map(\.id) == ["gotIt", "remind", "remove"])
        let plain = try Self.entry(status: "confirmed", paid: "reported", markPaid: false, claim: #"{"method":"venmo","at":"2026-12-01T00:25:00.000Z","amountCents":6000,"backCents":0,"checkId":null}"#, methods: ["venmo", "zelle", "cash"])
        #expect(ClassWaitlistLogic.menu(plain).map(\.id) == ["gotIt", "remind", "remove"])
        #expect(ClassWaitlistLogic.claimLine(first: "Sarah", amountCents: 3500, method: "venmo") == "Sarah says they paid $35 by Venmo.")
        #expect(ClassWaitlistLogic.payerFirstName(entry: reported) == "Kate")
        #expect(ClassWaitlistLogic.gotItItem(entry: reported, title: "Saturday Match Play") == "Saturday Match Play")
    }

    @Test func theGotItNamesThePayerAndWhoseLessonWhenAParentPaid() throws {
        let entry = try VamoJSON.decoder().decode(RosterEntry.self, from: Data("""
        {"bookingId":"bkg_1","playerId":"ply_1","playerName":"Leo Kim","junior":true,"contactName":"David Kim",
         "status":"confirmed","paymentStatus":"unpaid","priceCents":3500,"paid":"reported",
         "sentClaim":{"method":"zelle","at":"2026-12-01T00:25:00.000Z","amountCents":3500,"backCents":0,"checkId":"c1"}}
        """.utf8))
        #expect(ClassWaitlistLogic.payerFirstName(entry: entry) == "David")
        #expect(ClassWaitlistLogic.gotItItem(entry: entry, title: "Junior Development") == "Leo’s Junior Development")
    }

    @Test func theMenuPrefersTheServerAllowedList() throws {
        #expect(ClassWaitlistLogic.menu(try Self.entry(status: "waitlisted", allowed: ["admit", "remove"])).map(\.id) == ["admit", "removeWaitlist"])
        #expect(ClassWaitlistLogic.menu(try Self.entry(status: "offered", state: "offered", allowed: ["remove"])).map(\.id) == ["removeWaitlist"])
        #expect(ClassWaitlistLogic.menu(try Self.entry(status: "confirmed", allowed: ["remind", "mark_paid"])).map(\.id) == ["remind", "markPaid"])
        #expect(ClassWaitlistLogic.menu(try Self.entry(status: "confirmed", paid: "paid", allowed: [])).map(\.id) == [])
        #expect(ClassWaitlistLogic.menu(try Self.entry(status: "invited", state: "invited", allowed: [])).map(\.id) == [])
        let plain = try Self.entry(status: "confirmed", paid: "reported", markPaid: false, allowed: ["remind", "remove"], claim: #"{"method":"venmo","at":"2026-12-01T00:25:00.000Z","amountCents":6000,"backCents":0,"checkId":null}"#, methods: ["venmo", "zelle", "cash"])
        #expect(ClassWaitlistLogic.menu(plain).map(\.id) == ["gotIt", "remind", "remove"])
    }

    @Test func theAdmitQuestionNamesFullOrRoom() throws {
        let full = ClassWaitlistLogic.admitQuestion(first: "Kate", title: "Saturday Match Play", booked: 8, capacity: 8, wouldMake: 9, priceCents: 4000)
        #expect(full.title == "Admit Kate?")
        #expect(full.body == "Saturday Match Play is full (8 of 8). That makes 9 players, and Kate will be asked to pay $40.")
        let room = ClassWaitlistLogic.admitQuestion(first: "Ken", title: "Adult Advanced Group", booked: 7, capacity: 8, wouldMake: 8, priceCents: 4500)
        #expect(room.body == "That makes 8 players, and Ken will be asked to pay $45.")
        let offer = ClassWaitlistLogic.admitQuestion(first: "Maya", title: "Saturday Match Play", booked: 7, capacity: 8, wouldMake: 8, priceCents: 4000, offeredNames: ["Kate"])
        #expect(offer.title == "Admit Maya?")
        #expect(offer.body == "7 of 8 are booked, and Kate’s offer stays open. That makes 8 players, and Maya will be asked to pay $40.")
    }

    @Test func theNoShowFallbackNamesThePlayer() {
        #expect(ClassWaitlistLogic.noShowFallback(first: "Maya") == "Mark Maya as a no-show?")
    }

    @Test func theAdmitFlagOpensTheNinthPlaceOnlyWhenFull() {
        #expect(ClassWaitlistLogic.admitOverLimit(taken: 8, capacity: 8) == true)
        #expect(ClassWaitlistLogic.admitOverLimit(taken: 9, capacity: 8) == true)
        #expect(ClassWaitlistLogic.admitOverLimit(taken: 7, capacity: 8) == nil)
        #expect(ClassWaitlistLogic.admitOverLimit(taken: 0, capacity: 0) == nil)
    }

    @Test func thePaidByLineNamesTheWay() {
        #expect(ClassWaitlistLogic.paidByLine(method: "zelle") == "Paid by Zelle.")
        #expect(ClassWaitlistLogic.paidByLine(method: "venmo") == "Paid by Venmo.")
        #expect(ClassWaitlistLogic.paidByLine(method: "cash") == "Paid by Cash.")
        #expect(ClassWaitlistLogic.paidByLine(method: "card") == "Paid by card.")
        #expect(ClassWaitlistLogic.paidByLine(method: nil) == nil)
    }

    @Test func theClosedBookingsDoNotBlockAdding() {
        #expect(!ClassWaitlistLogic.bookingBlocksAdd("cancelled")) // player-cancelled and coach-removed alike
        #expect(!ClassWaitlistLogic.bookingBlocksAdd("declined"))
        #expect(!ClassWaitlistLogic.bookingBlocksAdd("late_cancelled"))
        #expect(!ClassWaitlistLogic.bookingBlocksAdd("expired"))
        #expect(ClassWaitlistLogic.bookingBlocksAdd("held"))
        #expect(ClassWaitlistLogic.bookingBlocksAdd("invited"))
        #expect(ClassWaitlistLogic.bookingBlocksAdd("requested"))
        #expect(ClassWaitlistLogic.bookingBlocksAdd("confirmed"))
        #expect(ClassWaitlistLogic.bookingBlocksAdd("waitlisted"))
        #expect(ClassWaitlistLogic.bookingBlocksAdd("offered"))

    }

    @Test func theHeadlinesAndTooLowReadLikeTheMock() throws {
        #expect(ClassWaitlistLogic.seatsHeadline(booked: 8, capacity: 8) == "Full")
        #expect(ClassWaitlistLogic.seatsHeadline(booked: 8, capacity: 10) == "8 of 10 booked")
        #expect(ClassWaitlistLogic.seatsHeadline(booked: 7, capacity: 8) == "7 of 8 booked")
        #expect(ClassWaitlistLogic.waitHeadline(waiting: 2) == "2 on waitlist")
        #expect(ClassWaitlistLogic.waitHeadline(waiting: 1) == "1 on waitlist")
        #expect(ClassWaitlistLogic.offersHeadline(offered: 2) == "2 spots offered to the waitlist")
        #expect(ClassWaitlistLogic.offersHeadline(offered: 1) == "1 spot offered to the waitlist")
        #expect(ClassWaitlistLogic.tooLowLine(booked: 8, held: 2, lowest: 10) == "8 booked and 2 offered or invited, so the limit can’t go below 10.")
    }

    @Test func theRemovePreviewLinesNameRefundAndOffer() throws {
        let preview = try VamoJSON.decoder().decode(RemovePreview.self, from: Data("""
        {"version":"v1","reasonNeeded":true,"playerName":"Jon","sessionTitle":"Saturday Match Play","startsAt":"2026-12-05T18:00:00.000Z",
         "refund":{"way":"card","method":null,"priceCents":4000,"cardFeeCents":151,"totalCents":4151},"offeredName":"Kate"}
        """.utf8))
        #expect(ClassWaitlistLogic.removeRefundLine(preview.refund) == "$41.51 goes back to the card.")
        #expect(ClassWaitlistLogic.offeredSpotLine(name: preview.offeredName ?? "") == "Kate gets the spot offered.")
        #expect(preview.reasonNeeded && preview.version == "v1")
        let direct = RemovePreviewRefund(way: "direct", method: "venmo", priceCents: 4000, cardFeeCents: 0, totalCents: 4000)
        #expect(ClassWaitlistLogic.removeRefundLine(direct) == "You send $40 back by Venmo.")
        let none = RemovePreviewRefund(way: "nothing", method: nil, priceCents: 0, cardFeeCents: 0, totalCents: 0)
        #expect(ClassWaitlistLogic.removeRefundLine(none) == "Nothing goes back.")
        #expect(ClassWaitlistLogic.offeredRowLine(heldUntil: nil, timeZone: "America/Los_Angeles") == "Offered")
    }


}
