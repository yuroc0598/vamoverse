import Foundation
import Testing
@testable import VamoKit

struct V1DriftTests {
    struct Field: Decodable, Sendable {
        let name: String
        let place: String
        let required: Bool

        enum Keys: String, CodingKey { case name, required, place = "in" }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            name = try c.decode(String.self, forKey: .name)
            place = try c.decode(String.self, forKey: .place)
            required = try c.decode(Bool.self, forKey: .required)
        }
    }

    struct Entry: Decodable, Sendable {
        let name: String
        let fields: [Field]
        let sample: JSONValue
        let openPaths: [String]?

        var openParts: [String] { openPaths ?? [] }
    }

    struct Manifest: Decodable, Sendable {
        let operations: [Entry]
    }

    struct Probe: Sendable {
        let encode: @Sendable () throws -> [String: Any]
        let decode: @Sendable (Data) throws -> Void
        let fields: @Sendable () throws -> BodyFieldsTests.Fields
    }

    static func probe<Input: Encodable & Sendable, Output: Decodable>(_ input: Input, _ output: Output.Type) -> Probe {
        Probe(encode: {
            let data = try VamoJSON.encoder().encode(input)
            guard let dict = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                throw APIError(code: "internal", message: APIError.fallbackMessage, status: 0)
            }
            return dict
        }, decode: { _ = try VamoJSON.decoder().decode(Answer<Output>.self, from: $0) }, fields: { try BodyFieldsTests.fields(of: input) })
    }

    static func probe204<Input: Encodable & Sendable, Output: Decodable>(_ input: Input, _ output: Output.Type, _ label: String) -> Probe {
        Probe(encode: {
            let data = try VamoJSON.encoder().encode(input)
            guard let dict = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                throw APIError(code: "internal", message: APIError.fallbackMessage, status: 0)
            }
            return dict
        }, decode: { _ in _ = try APIClient.decode(Data(), status: 204, label: label) as Output }, fields: { try BodyFieldsTests.fields(of: input) })
    }

    static let manifest: Manifest = {
        let url: URL
        if let override = ProcessInfo.processInfo.environment["VAMO_FIXTURES_DIR"] {
            url = URL(fileURLWithPath: override).appending(path: "V1/v1-operations.json")
        } else {
            url = Bundle.module.url(forResource: "V1", withExtension: nil)!.appending(path: "v1-operations.json")
        }
        let text = try! String(contentsOf: url, encoding: .utf8)
        let operations = try! text.split(separator: "\n").map { try! JSONDecoder().decode(Entry.self, from: Data($0.utf8)) }
        return Manifest(operations: operations)
    }()

    static let probes: [String: Probe] = [
        "sendCode": probe(AuthIntentSendInput(phone: "+15105550100", intent: "signIn"), PhoneCodeSent.self),
        "verifyCode": probe(AuthIntentVerifyInput(phone: "+15105550100", code: "123456", intent: "signIn"), AuthIntentVerified.self),
        "completeSignUp": probe(AuthCompleteSignUpInput(completionToken: String(repeating: "t", count: 20), displayName: "Test", password: "secret12"), AuthSignedIn.self),
        "completePasswordReset": probe(AuthCompleteResetInput(password: "secret12"), AuthSignedIn.self),
        "search": probe(FindSearchInput(), FindSearchResult.self),
        "listOpenTimes": probe(AvailabilityOpenInput(slug: "coach"), OpenAvailability.self),
        "quoteOpenTime": probe(SlotQuoteInput(slotToken: "t"), SlotQuote.self),
        "bookOpenTime": probe(BookTimeInput(slotToken: "t", requestId: "r1"), BookingCreated.self),
        "openBookingCheckout": probe(BookingInput(bookingId: "b"), CheckoutLink.self),
        "payBookingBalance": probe(BookingInput(bookingId: "b"), CheckoutLink.self),
        "cancelBooking": probe(CancelBookingInput(bookingId: "b"), BookingCancelled.self),
        "markEveryoneCame": probe(SessionEveryoneCameInput(sessionId: "s"), EveryoneMarked.self),
        "markEveryoneCameToEvent": probe(EventEveryoneCameInput(eventId: "e", dayId: "2026-12-24"), EveryoneMarked.self),
        "markBookingSent": probe(MarkSentInput(bookingId: "b", token: nil, method: "cash"), BookingDetail.self),
        "getEvent": probe(EventIdInput(eventId: "e", partner: nil), EventPublic.self),
        "listHostedEvents": probe(HostingInput(scope: "upcoming", kind: "camp"), HostingList.self),
        "getEventDefaults": probe(NoInput(), EventNewDefaults.self),
        "answerHostInvite": probe204(RespondHostInput(eventId: "e", accept: true), Ignored.self, "answerHostInvite"),
        "getHostedEvent": probe(EventIdInput(eventId: "e"), EventDetail.self),
        "listEventRegistrations": probe(RegistrationsInput(eventId: "e"), Page<RegistrationRow>.self),
        "remindToPay": probe(RemindInput(registrationId: "r"), Reminded.self),
        "publishEvent": probe(EventIdInput(eventId: "e"), EventDetail.self),
        "inviteHost": probe(InviteHostInput(eventId: "e", userId: "u"), EventHostView.self),
        "searchPeople": probe(PlayersSearchInput(query: "ann", role: "coach"), PlayersSearchResult.self),
        "listLevels": probe(TierOptionsInput(junior: true), TierOptions.self),
        "allowHost": probe(AllowHostInput(eventId: "e", hostId: "h"), Ignored.self),
        "denyHost": probe204(DenyHostInput(eventId: "e", hostId: "h"), Ignored.self, "denyHost"),
        "removeHost": probe204(RemoveHostInput(eventId: "e", hostId: "h"), Ignored.self, "removeHost"),
        "setWaiver": probe(SetWaiverInput(eventId: "e", body: "Be nice."), Ignored.self),
        "previewCancelEventDay": probe(EventDayInput(eventId: "e", dayId: "d"), EventCancelled.self),
        "previewCancelEvent": probe(EventIdInput(eventId: "e"), EventCancelled.self),
        "cancelEventDay": probe(EventDayInput(eventId: "e", dayId: "d", reason: nil), EventCancelled.self),
        "cancelEvent": probe(CancelEventInput(eventId: "e", reason: nil), EventCancelled.self),
        "deleteEvent": probe204(EventIdInput(eventId: "e"), Ignored.self, "deleteEvent"),
        "leaveEvent": probe204(EventIdInput(eventId: "e"), Ignored.self, "leaveEvent"),
        "startThread": probe(StartThreadInput(eventId: "e"), ThreadStarted.self),
        "previewEventUpdate": probe(EventInput(eventId: "e", title: "T", description: nil, audience: "juniors", courtId: nil, locationName: nil, locationNote: nil, schedule: nil, methods: [], capacity: 20, ageMin: nil, ageMax: nil, level: nil, signupDeadline: nil, refund: .init(fullRefundDaysBefore: 7, lateRefundPct: 0), listed: true, options: [], waiverBody: nil), UpdatePreview.self),
        "updateEvent": probe(EventInput(eventId: "e", title: "T", description: nil, audience: "juniors", courtId: nil, locationName: nil, locationNote: nil, schedule: nil, methods: [], capacity: 20, ageMin: nil, ageMax: nil, level: nil, signupDeadline: nil, refund: .init(fullRefundDaysBefore: 7, lateRefundPct: 0), listed: true, options: [], waiverBody: nil), EventDetail.self),
        "createEvent": probe(EventInput(kind: "camp", title: "T", description: nil, audience: "juniors", courtId: nil, locationName: "Park", locationNote: nil, schedule: .init(startDate: "2026-12-26", endDate: "2026-12-28", weekdays: [6], startTime: "09:00", endTime: "12:00"), methods: [], capacity: 20, ageMin: nil, ageMax: nil, level: nil, signupDeadline: nil, refund: .init(fullRefundDaysBefore: 7, lateRefundPct: 0), listed: true, options: [.init(label: "Whole camp", priceCents: 5000)], waiverBody: nil), EventDetail.self),
        "getDraw": probe(DrawInput(eventId: "e", optionId: "o"), DrawView.self),
        "makeDraw": probe(GenerateDrawInput(optionId: "o", format: "single_elimination", seeding: "rating"), DrawView.self),
        "publishDraw": probe(OptionIdInput(optionId: "o"), DrawView.self),
        "scheduleMatch": probe204(ScheduleMatchInput(matchId: "m", startsAt: Date(timeIntervalSince1970: 1_700_000_000), courtLabel: "Court 1"), Ignored.self, "scheduleMatch"),
        "setMatchResult": probe(MatchResultInput(matchId: "m", outcome: "completed", winner: "a", sets: nil, matchTiebreak: nil), DrawView.self),
        "clearMatchResult": probe(MatchIdInput(matchId: "m"), DrawView.self),
        "postDayPlan": probe(PostDayPlanInput(eventId: "e", dayId: "d", skills: ["serve"], note: nil), Notified.self),
        "listClients": probe(ClientsListInput(includeArchived: true, booked: true), Page<Client>.self),
        "searchClients": probe(ClientsListInput(search: "ann"), Page<Client>.self),
        "getClient": probe(PlayerIdInput(playerId: "p"), ClientDetail.self),
        "updateClient": probe204(ClientNotesInput(playerId: "p", note: "n"), Ignored.self, "updateClient"),
        "joinCoach": probe(JoinInput(code: "c"), Ignored.self),
        "addClientInvites": probe(ImportInvitesInput.text("Ann <ann@example.com>"), ImportResult.self),
        "previewClientInvites": probe(PreviewImportInput(text: "Ann <ann@example.com>"), ImportPreview.self),
        "removeClientInvite": probe204(InviteIdInput(inviteId: "i"), Ignored.self, "removeClientInvite"),
        "getInvitePage": probe(NoInput(), InvitePage.self),
        "listInviteTargets": probe(InviteTargetsInput(playerId: "p"), InviteTargets.self),
        "textInvites": probe(TextInvitesInput(people: [.init(phone: "+15105550100")]), TextInvitesResult.self),
        "listMyCoaches": probe(NoInput(), Page<MyCoach>.self),
        "getCoachSettings": probe(NoInput(), ProviderSettings.self),
        "getCoachSchedule": probe(SlugInput(slug: "s"), PublicSchedule.self),
        "listCoachPackages": probe(SlugInput(slug: "s"), Page<CreditPackage>.self),
        "getProgress": probe(ProgressInput(playerId: "p"), PlayerProgress.self),
        "listLessons": probe(LessonsHistoryInput(playerId: "p"), Page<LessonHistoryRow>.self),
        "getLesson": probe(LessonPastInput(sessionId: "s", playerId: "p"), LessonPast.self),
        "setLessonNote": probe(LessonSaveNoteInput(sessionId: "s", playerId: "p", note: "n"), LessonPast.self),
        "setLessonSkills": probe(LessonSetWorkedOnInput(sessionId: "s", playerId: "p", skills: ["serve"]), LessonPast.self),
        "setLessonLevel": probe(LessonSetLevelInput(sessionId: "s", playerId: "p", skill: "serve", tier: 4), LessonPast.self),
        "setProgressLevel": probe(ProgressSetLevelInput(playerId: "p", skill: "serve", tier: 4), PlayerProgress.self),
        "listPlayers": probe(NoInput(), Page<Player>.self),
        "listThreads": probe(NoInput(), Page<MessageThread>.self),
        "unblockThread": probe204(ThreadIdInput(threadId: "t"), Ignored.self, "unblockThread"),
        "undoMarkBookingPaid": probe(BookingInput(bookingId: "b"), UnmarkPaidResult.self),
        "markRegistrationPaid": probe(MarkPaidInput(registrationId: "r", method: nil), MarkPaidResult.self),
        "undoMarkRegistrationPaid": probe(RegistrationIdInput(registrationId: "r"), UnmarkPaidResult.self),
        "previewDeclineRegistrationInvite": probe(RegistrationInput(registrationId: "r"), DeclineInvitePreview.self),
        "declineRegistrationInvite": probe(RegistrationInput(registrationId: "r"), DeclinedInvite.self),
        "unfollowPerson": probe204(UnfollowPersonInput(userId: "u"), Ignored.self, "unfollowPerson"),
        "setAttendance": probe(AttendanceInput(bookingId: "b", outcome: "came"), Ignored.self),
        "inviteToSession": probe(SessionInviteInput(sessionId: "s", playerId: "p"), SessionInviteResult.self),
        "addPlayerToSession": probe(AddPlayerInput(sessionId: "s", playerId: "p", allFuture: false), PlayersAdded.self),
        "getCoachSession": probe(SessionIdInput(sessionId: "s"), SessionView.self),
        "getRoster": probe(SessionIdInput(sessionId: "s"), Page<RosterEntry>.self),
        "getClientContext": probe(PlayerClientContextInput(userId: "u"), PlayerClientContext.self),
        "getAccount": probe(NoInput(), AccountDetails.self),
        "updateAccount": probe(AccountPatchInput(displayName: "Ann"), Account.self),
        "updateCoachSettings": probe(Self.coachSettingsForPatch(), Ignored.self),
        "updatePlayer": probe(UpdatePlayerInput(playerId: "ply_1", displayName: nil, birthDate: nil, gender: nil, ntrp: "", utrSingles: "", utrDoubles: "", wtn: "", utrProfileId: nil, tier: "intermediate"), Player.self),
        "getMePage": probe(NoInput(), MePage.self),
        "getPrivacy": probe(NoInput(), PrivacyFindBy.self),
        "updatePrivacy": probe(PrivacyFindBySetInput(findByEmail: .none), PrivacyFindBy.self),
        "getNotificationPreferences": probe(NoInput(), NotificationPreferences.self),
        "updateNotificationPreferences": probe(NotificationPreferencesPatch(messages: false), NotificationPreferences.self),
        "getCapabilities": probe(NoInput(), AppCapabilities.self),
        "deleteAccount": probe(DeleteAccountInput(confirm: "DELETE"), Ignored.self),
        "listDeleteBlockers": probe(NoInput(), DeleteBlockers.self),
        "addJunior": probe(AddJuniorInput(name: "Kid", birthYear: 2015, guardianConsent: true), Player.self),
        "removeJunior": probe204(PlayerIdInput(playerId: "ply_1"), Ignored.self, "removeJunior"),
        "listCourts": probe(NoInput(), Page<Court>.self),
        "addCourt": probe(CourtInput(name: "Court 1", address: nil, notes: nil, bookingUrl: nil, bookingNote: nil), Court.self),
        "changeCourt": probe(ChangeCourtInput(courtId: "crt_1", active: false), Court.self),
        "removeCourt": probe204(CourtIdInput(courtId: "crt_1"), Ignored.self, "removeCourt"),
        "listCertifications": probe(NoInput(), Page<Certification>.self),
        "getPlan": probe(NoInput(), PlanInfo.self),
        "listPackages": probe(NoInput(), Page<OwnPackage>.self),
        "addPackage": probe(PackageInput(name: "Ten", credits: 10, priceCents: 50000, validDays: 180, durationMinutes: 60, kinds: ["private"]), OwnPackage.self),
        "changePackage": probe(ChangePackageInput(packageId: "pkg_1", active: false), OwnPackage.self),
        "refreshPayouts": probe(NoInput(), PayoutStatus.self),
        "disconnectPayouts": probe(NoInput(), PayoutStatus.self),
        "listPayments": probe(PaymentsQuery(), PaymentsPage.self),
        "managePaymentMethods": probe(NoInput(), PaymentMethodsManageReply.self),
        "submitSafetyCheck": probe204(SafetyInput(method: "usta_safe_play", reference: "123"), Ignored.self, "submitSafetyCheck"),
        "setUpCoaching": probe(ProviderSetupInput(offersCoaching: true, offersHitting: false), Ignored.self),
        "setMyPhoto": probe(SetMyPhotoInput(image: "data:image/jpeg;base64,x"), PhotoSaved.self),
        "setPlayerPhoto": probe(PhotoSetInput(playerId: "ply_1", image: "data:image/jpeg;base64,x"), PhotoSaved.self),
        "removeMyPhoto": probe(PhotoRemoveInput(), PhotoSaved.self),
        "removePlayerPhoto": probe(PhotoRemoveInput(playerId: "ply_1"), PhotoSaved.self),
        "signIn": probe(AuthSignInInput(phone: "+15105550100", password: "secret12"), AuthSignedIn.self),
        "getSignedIn": probe(NoInput(), Account?.self),
        "refreshSession": probe(AuthRefreshInput(refreshToken: "r"), AuthRefreshed.self),
        "signOut": probe204(AuthSignOutInput(token: "t"), Ignored.self, "signOut"),
        "getSignOutProof": probe(AuthSignOutProofInput(deviceToken: nil), SignOutProofReply.self),
        "signOutWithProof": probe204(SignOutWithProofInput(proof: "p"), Ignored.self, "signOutWithProof"),
        "registerDevice": probe(RegisterDeviceInput(token: "t", environment: "production"), DeviceRegistered.self),
        "completeOnboarding": probe(
            OnboardingInput(displayName: "T", adult: true, playsTennis: true, level: nil, booksForKids: false, kids: [], offersCoaching: false, offersHitting: false),
            OnboardingDone.self
        ),
        "listAssistantMessages": probe(NoInput(), AssistantHistory.self),
        "sendAssistantMessage": probe(AssistantSendInput(text: "hi"), AssistantReply.self),
        "resolveAssistantAction": probe(AssistantResolveInput(actionId: "a", decision: "ok"), AssistantOutcomes.self),
        "clearAssistant": probe204(NoInput(), Ignored.self, "clearAssistant"),
        "sendSupportMessage": probe(SupportSendInput(message: "Hello"), SupportSent.self),
        "listAgents": probe(NoInput(), ConnectorGrantList.self),
        "listAvailableAgents": probe(NoInput(), ConnectorClientList.self),
        "allowAgent": probe(ConnectAllowInput(clientKey: "k", scopes: ["read"]), ConnectAllowResult.self),
        "disconnectAgent": probe(ConnectorRevokeInput(clientId: "c"), ConnectorRevoked.self),
        "updateAgent": probe(ConnectorScopesInput(clientId: "c", scopes: ["read"]), Ignored.self),
        "setMyLevel": probe(SetLevelInput(playsTennis: true, level: nil), Account.self),
        "setPassword": probe(SetPasswordInput(password: "secret12"), PasswordSet.self),
        "suggestUsername": probe(SuggestUsernameInput(name: "Test"), SuggestedUsername.self),
        "listNotifications": probe(NotificationsInput(limit: 1), NotificationsPage.self),
        "quoteOrder": probe(OrderQuoteInput(eventId: "evt_1", entries: [OrderEntry(playerId: "ply_1", optionId: "eop_1")], method: "venmo"), OrderQuote.self),
        "registerForEvent": probe(RegisterInput(eventId: "evt_1", requestId: "r1", method: "cash", photoConsent: true, waiver: nil, entries: [OrderEntry(playerId: "ply_1", optionId: "eop_1")]), Registered.self),
        "getRegistration": probe(RegistrationInput(registrationId: "reg_1", token: "tok"), RegistrationDetail.self),
        "previewCancelRegistrationDay": probe(SignupDayCancelInput(registrationId: "reg_1", dayId: "day_1", token: "tok"), SignupDayCancel.self),
        "cancelRegistrationDay": probe(SignupDayCancelInput(registrationId: "reg_1", dayId: "day_1", token: "tok"), SignupDayCancel.self),
        "markOrderSent": probe(OrderMarkSentInput(orderId: "ord_1", method: "venmo"), OrderSent.self),
        "markRegistrationSent": probe(EventMarkSentInput(registrationId: "reg_1", token: "tok", method: "zelle"), RegistrationDetail.self),
        "cancelRegistration": probe(RegistrationInput(registrationId: "reg_1", token: nil), RegistrationCancelled.self),
        "joinRegistrationWaitlist": probe(RegistrationInput(registrationId: "reg_1"), RegistrationView.self),
        "pairRegistration": probe204(PairInput(registrationId: "reg_1", partnerRegistrationId: "reg_2"), Ignored.self, "pairRegistration"),
        "exportEventRegistrations": probe(EventIdInput(eventId: "evt_1"), CSVExport.self),
        "removeRegistration": probe(EventRemoveRegistrationInput(registrationId: "reg_1", refund: "policy"), EventRemoveRegistrationResult.self),
        "markRegistrationRefundSent": probe(RegistrationIdInput(registrationId: "reg_1"), RefundSentResult.self),
        "admitRegistration": probe(RegistrationIdInput(registrationId: "reg_1"), AdmitResult.self),
        "waiveRegistrationFee": probe(RegistrationIdInput(registrationId: "reg_1"), Ignored.self),
        "unpairRegistration": probe204(RegistrationIdInput(registrationId: "reg_1"), Ignored.self, "unpairRegistration"),
        "withdrawRegistration": probe(RegistrationIdInput(registrationId: "reg_1"), Ignored.self),
        "listRegistrationMoveTargets": probe(RegistrationIdInput(registrationId: "reg_1"), MoveTargets.self),
        "moveRegistration": probe(MoveRegistrationInput(registrationId: "reg_1", toOptionId: "eop_2", refund: "policy"), MoveResult.self),
        "getEventAttendance": probe(AttendanceDayInput(eventId: "evt_1", dayId: "day_1"), EventAttendance.self),
        "setEventAttendance": probe(MarkAttendanceInput(registrationId: "reg_1", dayId: "day_1", status: "present"), Ignored.self),
        "getThreadDetails": probe(ThreadIdInput(threadId: "cnv_1"), GroupDetails.self),
        "getMyQr": probe(NoInput(), AdultQRMine.self),
        "resolveQr": probe(AdultQRCode("ABC-123_def")!, AdultQRResolve.self),
        "connectByQr": probe(AdultQRCode("ABC-123_def")!, AdultQRConnect.self),
        "getRosterSummary": probe(EventRosterSummaryInput(eventId: "evt_1"), EventRosterSummary.self),
        "listOfferedSessions": probe(SessionsOfferedInput(scope: "upcoming"), Page<OfferedSession>.self),
        "inviteToEvent": probe(EventInviteToOptionInput(eventId: "evt_1", optionId: "eop_1", playerId: "ply_1"), EventInviteToOptionResult.self),
        "sendInvites": probe(SendInvitesInput(playerIds: ["ply_1"], eventId: "evt_1"), SendInvitesResult.self),
        "invitePhoneToEvent": probe(EventInviteByPhoneInput(eventId: "evt_1", optionId: "eop_1", phone: "+14155550100"), EventInviteByPhoneResult.self),
        "invitePhoneToSession": probe(SessionInvitePhoneInput(sessionId: "ses_1", phone: "+14155550100"), SessionInvitePhoneResult.self),
        "remindEventInvite": probe(RegistrationIdInput(registrationId: "reg_1"), EventRemindResult.self),
        "remindRegistration": probe(RegistrationIdInput(registrationId: "reg_1"), EventRemindResult.self),
        "cancelRegistrationInvite": probe(RegistrationIdInput(registrationId: "reg_1"), EventCancelInviteResult.self),
        "setSessionSkills": probe(SetFocusInput(sessionId: "ses_1", skills: ["serve"]), FocusView.self),
        "cancelSession": probe(CancelSessionInput(sessionId: "ses_1", reason: nil), DayCancelled.self),
        "listMessages": probe(ListMessagesInput(threadId: "t"), Conversation.self),
        "searchThreads": probe(SearchThreadsInput(q: "x"), ChatSearchResult.self),
        "sendMessage": probe(SendMessageInput(threadId: "t", body: "hi"), ChatMessage.self),
        "deleteMessage": probe(DeleteMessageInput(threadId: "t", messageId: "m", requestId: "0123456789abcdef"), ChatMessage.self),
        "editMessage": probe(EditMessageInput(threadId: "t", messageId: "m", body: "hi", requestId: "0123456789abcdef"), ChatMessage.self),
        "putReaction": probe(PutReactionInput(threadId: "t", messageId: "m", emoji: "❤️"), ReactionResult.self),
        "deleteReaction": probe(DeleteReactionInput(threadId: "t", messageId: "m"), ReactionResult.self),
        "getBooking": probe(BookingInput(bookingId: "b"), BookingDetail.self),
        "getOrderPayment": probe(OrderIdInput(orderId: "ord_1"), MoneyPaymentDetail.OrderPayment.self),
        "getSession": probe(SessionIdInput(sessionId: "s"), SessionPage.self),
        "usePrepaidLesson": probe(BookingInput(bookingId: "b"), BookingDetail.self),
        "acceptInvite": probe(AcceptInviteInput(bookingId: "b", token: nil, allInSeries: false), InviteAccepted.self),
        "changePayMethod": probe(ChangeMethodInput(bookingId: "b", token: nil, method: "cash"), MethodChanged.self),
        "declineInvite": probe(BookingInput(bookingId: "b"), Booking.self),
        "answerBookingMove": probe(MoveAnswerInput(bookingId: "b"), UpdateAnswerResult.self),
        "answerMoveRequest": probe(AnswerMoveInput(changeId: "c", version: "v_a1", answers: [MoveChoiceInput(playerId: "p", choice: "yes")]), MoveAnswersResult.self),
        "acceptLessonChange": probe(ChangeAnswerInput(bookingId: "b"), AcceptChangeResult.self),
        "declineLessonChange": probe(ChangeAnswerInput(bookingId: "b"), DeclineChangeResult.self),
        "listBookingMoveTargets": probe(BookingInput(bookingId: "b"), MoveTargetsResponse.self),
        "moveBooking": probe(MoveBookingInput(bookingId: "b", sessionId: "s"), MoveBookingResult.self),
        "createBooking": probe(CreateBookingInput(sessionId: "s", playerIds: ["p"], useCredit: false, requestId: "r1"), BookingCreated.self),
        "listBookings": probe(BookingsMineInput(scope: "upcoming"), Page<MyBooking>.self),
        "listRegistrations": probe(MineInput(scope: "upcoming"), Page<MyRegistration>.self),
        "listCredits": probe(NoInput(), Page<PackagePurchase>.self),
        "getCalendar": probe(CalendarListInput(from: "2026-12-23", to: "2026-12-30", timezone: "America/Los_Angeles"), CalendarListResult.self),
        "getCoachNav": probe(NoInput(), CoachNav.self),
        "getCalendarFeeds": probe(NoInput(), ProviderFeedStatus.self),
        "connectCalendarFeed": probe(ProviderFeedInput(provider: .google), ProviderFeedLink.self),
        "disconnectCalendarFeed": probe(ProviderFeedInput(provider: .google), DisconnectedFeed.self),
        "listTodo": probe(TodoThreadInput(), TodoList.self),
        "getTodoThread": probe(TodoThreadInput(), TodoThread.self),
        "getTodoItem": probe(TodoItemInput(itemId: "t"), TodoThread.Item.self),
        "updateSession": probe(UpdateSessionInput(sessionId: "s", date: "2026-12-23", startTime: "10:00", durationMinutes: 60, capacity: 4, note: nil, courtStatus: "unknown", courtConfirmation: nil), Notified.self),
        "removeSessionSeries": probe(RemoveSeriesInput(sessionId: "s"), RemoveSeriesResult.self),
        "getCoachDays": probe(DateRangeInput(from: "2026-12-23", to: "2026-12-30"), CalendarDays.self),
        "listAvailability": probe(AvailabilityInput(from: "2026-12-23", to: "2026-12-30", role: nil), AvailabilityRead.self),
        "createOffering": probe(OfferingInput(kind: "private", title: "t", description: nil, discipline: nil, audience: "adults", capacity: 4, priceCents: 100, methods: [], cardTiming: nil, acceptsCredits: false, levelSystem: nil, levelMin: nil, levelMax: nil, visibility: "public", courtId: nil, locationName: nil, locationNote: nil, startDate: "2026-12-23", startTime: "10:00", durationMinutes: 60, slotsPerDay: 1, repeatWeekdays: nil, repeatEveryWeeks: 1, endDate: nil), OfferingSaved.self),
        "addAvailability": probe(AvailabilityAddInput(date: "2026-12-23", startsAt: Date(timeIntervalSince1970: 0), endsAt: Date(timeIntervalSince1970: 3600), recurrence: .once, court: .defaultCourt, revision: 1, role: nil), AvailabilityWriteResult.self),
        "editAvailability": probe(AvailabilityEditInput(occurrenceRef: "o", scope: .once, visible: UTCSpan(startsAt: Date(timeIntervalSince1970: 0), endsAt: Date(timeIntervalSince1970: 3600)), next: UTCSpan(startsAt: Date(timeIntervalSince1970: 0), endsAt: Date(timeIntervalSince1970: 3600)), court: .defaultCourt, revision: 1, role: nil), AvailabilityWriteResult.self),
        "removeAvailability": probe(AvailabilityRemoveInput(occurrenceRef: "o", scope: .once, visible: UTCSpan(startsAt: Date(timeIntervalSince1970: 0), endsAt: Date(timeIntervalSince1970: 3600)), revision: 1, role: nil), AvailabilityWriteResult.self),
        "blockTime": probe(AvailabilityBlockInput(date: "2026-12-23", startsAt: Date(timeIntervalSince1970: 0), endsAt: Date(timeIntervalSince1970: 3600), recurrence: .once, until: nil, note: nil, revision: 1, role: nil), AvailabilityWriteResult.self),
        "quotePackage": probe(PackageQuoteInput(packageId: "pkg_1"), PackageQuote.self),
        "buyPackage": probe(PackageBuyInput(packageId: "pkg_1", method: "venmo", seenCents: 50000, version: "8f14e45fceea167a"), PackageBuyResult.self),
        "messageAboutMoney": probe(MoneyMessageRowInput(messageRef: "r"), ThreadStarted.self),
        "listLedger": probe(MoneyLedgerInput(timezone: "America/Los_Angeles", messageRefs: true), MoneyLedger.self),
        "getMoneySummary": probe(MoneyInput(), MoneySummary.self),
        "getMoneyMonth": probe(MonthInput(month: "2026-11"), MoneyMonth.self),
        "exportMoneyMonth": probe(MonthInput(month: "2026-11"), CSVExport.self),
        "answerPaymentCheck": probe(ClaimAnswerInput(checkId: "chk_1", got: true), ClaimAnswered.self),
        "getPayMethods": probe(NoInput(), GetPaid.self),
        "updatePayMethods": probe(PayHowMethodInput(.venmo("alex")), PayHow.self),
        "setPayQr": probe(UploadQrInput(kind: "venmo", contentType: "image/png", data: "eA"), PayHow.self),
        "removePayQr": probe(QrKindInput(kind: "venmo"), PayHow.self),
        "removePackage": probe204(PackageIdInput(packageId: "pkg_1"), Ignored.self, "removePackage"),
        "changeBookingPaid": probe(BookingChangePaidInput(bookingId: "b", method: "venmo"), PaidFixResult.self),
        "markBookingNotPaid": probe(BookingNotPaidInput(bookingId: "b"), PaidFixResult.self),
        "markBookingPaid": probe(BookingMarkPaidInput(bookingId: "b", method: "venmo"), MarkPaidResult.self),
        "markBookingRefundSent": probe(BookingRefundSentInput(bookingId: "b"), RefundSentResult.self),
        "getToPay": probe(NoInput(), ToPay?.self),
        "acceptConnection": probe(ConnectionRequestInput(requestId: "r"), ConnectionAccepted.self),
        "addCertification": probe(CertificationInput(id: nil, name: "First Aid", level: nil, yearEarned: 2023, expiresOn: nil, proofUrl: nil), Certification.self),
        "addOfferingDate": probe(AddDateInput(offeringId: "off_1", date: "2027-01-06"), DateAdded.self),
        "addThreadMembers": probe(AddGroupMembersInput(threadId: "t", userIds: ["u"]), AddGroupMembersResult.self),
        "admitBooking": probe(BookingInput(bookingId: "b"), AdmitResult.self),
        "announce": probe(AnnounceInput(threadId: "t", body: "Hello"), PinChange.self),
        "approveBooking": probe(BookingInput(bookingId: "b"), Answered.self),
        "blockConnection": probe204(ConnectionRequestInput(requestId: "r"), Ignored.self, "blockConnection"),
        "blockThread": probe204(ThreadActionInput(threadId: "t"), Ignored.self, "blockThread"),
        "broadcastAudience": probe(NoInput(), BroadcastAudience.self),
        "cancelDay": probe(CancelDayInput(date: "2026-12-26", reason: nil), DayCancelDone.self),
        "cancelLessonsOnDay": probe(CancelDayInput(date: "2026-12-26", reason: nil), DayCancelled.self),
        "changeCertification": probe(CertificationInput(id: "crt_1", name: "First Aid", level: nil, yearEarned: 2023, expiresOn: nil, proofUrl: nil), Certification.self),
        "changePassword": probe(PasswordChangeInput(proof: "p", password: "secret12"), PasswordChanged.self),
        "changeRegistrationPaid": probe(ChangePaidInput(registrationId: "reg_1", method: "cash"), PaidFixResult.self),
        "connectPayouts": probe(NoInput(), HostedLink.self),
        "createBroadcast": probe(NewBroadcastInput(body: "See you Sunday", mode: "private"), BroadcastCreated.self),
        "createCalendarFeed": probe(NoInput(), CalendarFeed.self),
        "createChatGroup": probe(NewGroupInput(requestId: "r1", name: "Group", userIds: ["u"]), NewGroupResult.self),
        "declineBooking": probe(BookingInput(bookingId: "b"), Answered.self),
        "declineConnection": probe204(ConnectionRequestInput(requestId: "r"), Ignored.self, "declineConnection"),
        "deleteBroadcast": probe(BroadcastIdInput(broadcastId: "b"), BroadcastChanged.self),
        "dismissCoachSetup": probe204(NoInput(), Ignored.self, "dismissCoachSetup"),
        "editBroadcast": probe(EditBroadcastInput(broadcastId: "b", body: "See you Monday"), BroadcastChanged.self),
        "finishPhoneChange": probe(ChangeMobileVerifyInput(phone: "+14155550100", code: "123456"), ChangeMobileVerified.self),
        "followPerson": probe(FollowPersonInput(userId: "u", requestId: "0123456789abcdef"), FollowResult.self),
        "getBroadcast": probe(BroadcastIdInput(broadcastId: "b"), BroadcastDetail.self),
        "getCoachPage": probe(NoInput(), MyPageState.self),
        "getCoachSetup": probe(NoInput(), CoachSetup?.self),
        "getCoachTodo": probe(NoInput(), CoachTodo?.self),
        "getCoachWeeks": probe(CalendarWeeksInput(from: "2026-12-23", count: 2, weekStart: 0), CalendarWeeks.self),
        "getOffering": probe(OfferingIdInput(offeringId: "off_1"), Offering.self),
        "getOfferingsOverview": probe(OfferingsTabInput(kind: "lessons", schedule: "week"), OfferingsTab.self),
        "getPerson": probe(PlayerProfileInput(userId: "u"), PlayerProfile.self),
        "listConnected": probe(FollowListInput(limit: 20), Page<FollowedPerson>.self),
        "listFollowers": probe(FollowListInput(limit: 20), Page<FollowedPerson>.self),
        "listFollowing": probe(FollowListInput(limit: 20), Page<FollowedPerson>.self),
        "markFollowersSeen": probe204(NoInput(), Ignored.self, "markFollowersSeen"),
        "getSeries": probe(SeriesViewInput(offeringId: "off_1"), SeriesView.self),
        "getThreadEvents": probe(ThreadEventsInput(threadId: "t"), ThreadEvents.self),
        "hideConnectionRequest": probe204(ConnectionRequestInput(requestId: "r"), Ignored.self, "hideConnectionRequest"),
        "hideThread": probe204(ThreadHideInput(threadId: "t"), Ignored.self, "hideThread"),
        "hideThreadDate": probe204(ThreadDateInput(threadId: "t", date: "2026-12-23"), Ignored.self, "hideThreadDate"),
        "hideThreadSession": probe204(ThreadSessionInput(threadId: "t", sessionId: "s"), Ignored.self, "hideThreadSession"),
        "leaveThread": probe204(ThreadIdInput(threadId: "t"), Ignored.self, "leaveThread"),
        "listBroadcasts": probe(BroadcastListInput(limit: 50, cursor: "c"), BroadcastList.self),
        "listChatContacts": probe(NoInput(), ChatContacts.self),
        "listChatGroupPeople": probe(NoInput(), AdultGroupPeople.self),
        "listClientInvites": probe(NoInput(), Page<Invite>.self),
        "listCoachSessions": probe(SessionsListInput(days: 7), Page<SessionView>.self),
        "listCoaches": probe(FindInput(type: "coach", area: nil, query: nil), Page<ProviderCard>.self),
        "listConnectionRequests": probe(NoInput(), ConnectionRequests.self),
        "listEventDays": probe(SessionsListInput(days: 7), Page<EventDaySlot>.self),
        "listEvents": probe(FindEventsInput(kind: nil, area: nil, query: nil), Page<EventCard>.self),
        "listMessagesAround": probe(ReadAroundInput(threadId: "t", messageId: "m"), AnchoredWindow.self),
        "listOfferings": probe(OfferingsAllInput(kind: "lessons"), AllOfferings.self),
        "listSessions": probe(FindInput(type: "lesson", area: nil, query: nil), Page<SessionView>.self),
        "listSoldCredits": probe(NoInput(), Page<SoldPackage>.self),
        "listThreadDates": probe(ThreadIdInput(threadId: "t"), ThreadDatesResult.self),
        "listThreadLocations": probe(ThreadEventsInput(threadId: "t"), ThreadLocations.self),
        "listThreadMembers": probe(ThreadIdInput(threadId: "t"), ClassChatMembers.self),
        "listThreadRecords": probe(GroupPinsInput(threadId: "t"), GroupRecordPage<PinRecord>.self),
        "listWeeklySeries": probe(NoInput(), Page<Offering>.self),
        "markNotificationsRead": probe204(NoInput(), Ignored.self, "markNotificationsRead"),
        "markOrderPaid": probe(OrderMarkPaidInput(orderId: "ord_1", method: "venmo"), OrderSent.self),
        "markRegistrationNotPaid": probe(NotPaidInput(registrationId: "reg_1"), PaidFixResult.self),
        "markThreadUnread": probe(ThreadUnreadInput(threadId: "t", unread: true), ThreadUnreadResult.self),
        "moveOffering": probe(OfferingInput(offeringId: "off_1", kind: nil, title: "t", description: nil, discipline: nil, audience: "adults", capacity: 4, priceCents: 100, methods: [], cardTiming: nil, acceptsCredits: false, levelSystem: nil, levelMin: nil, levelMax: nil, visibility: "public", courtId: nil, locationName: nil, locationNote: nil, startDate: "2026-12-23", startTime: "10:00", durationMinutes: 60, slotsPerDay: 1, repeatWeekdays: nil, repeatEveryWeeks: 1, endDate: nil), OfferingSaved.self),
        "moveSession": probe(UpdateSessionInput(sessionId: "s", date: "2026-12-23", startTime: "10:00", durationMinutes: 60, capacity: 4, note: nil, courtStatus: "unknown", courtConfirmation: nil), Notified.self),
        "moveThreadPin": probe(MoveThreadPinInput(threadId: "t", beforeThreadId: nil), MoveThreadPinResult.self),
        "muteThread": probe(ThreadMuteInput(threadId: "t", muted: true), ThreadMuteResult.self),
        "openRegistrationCheckout": probe(RegistrationInput(registrationId: "reg_1"), SpotCheckout.self),
        "openSearchHit": probe(OpenSearchHitInput(threadId: "t", messageId: "m"), AnchoredWindow.self),
        "orderCourts": probe(CourtsReorderInput(courtIds: ["crt_1"]), Page<Court>.self),
        "payRegistrationBalance": probe(RegistrationInput(registrationId: "reg_1"), CheckoutLink.self),
        "pinMessage": probe(PinInput(threadId: "t", messageId: "m"), PinChange.self),
        "pinThread": probe204(PinThreadInput(threadId: "t"), Ignored.self, "pinThread"),
        "previewCancelDay": probe(DayInput(date: "2026-12-26"), DayCancelPreview.self),
        "previewMoveOffering": probe(OfferingInput(offeringId: "off_1", kind: nil, title: "t", description: nil, discipline: nil, audience: "adults", capacity: 4, priceCents: 100, methods: [], cardTiming: nil, acceptsCredits: false, levelSystem: nil, levelMin: nil, levelMax: nil, visibility: "public", courtId: nil, locationName: nil, locationNote: nil, startDate: "2026-12-23", startTime: "10:00", durationMinutes: 60, slotsPerDay: 1, repeatWeekdays: nil, repeatEveryWeeks: 1, endDate: nil), MovePreview.self),
        "previewMoveSession": probe(UpdateSessionInput(sessionId: "s", date: "2026-12-23", startTime: "10:00", durationMinutes: 60, capacity: 4, note: nil, courtStatus: "unknown", courtConfirmation: nil), MovePreview.self),
        "previewSessionUpdate": probe(UpdateSessionInput(sessionId: "s", date: "2026-12-23", startTime: "10:00", durationMinutes: 60, capacity: 4, note: nil, courtStatus: "unknown", courtConfirmation: nil), UpdatePreview.self),
        "previewStopOffering": probe(OfferingIdInput(offeringId: "off_1"), StopPreview.self),
        "provePassword": probe(PasswordProofInput(currentPassword: "secret12"), PasswordProof.self),
        "quoteEvent": probe(EventsQuoteInput(eventId: "evt_1", optionId: "eop_1", playerIds: ["ply_1"]), EventQuote.self),
        "removeCertification": probe204(CertificationIdInput(certificationId: "crt_1"), Ignored.self, "removeCertification"),
        "removeEmptyDates": probe(OfferingIdInput(offeringId: "off_1"), EmptyDatesRemoved.self),
        "removeThreadMember": probe204(RemoveGroupMemberInput(threadId: "t", memberRef: "u"), Ignored.self, "removeThreadMember"),
        "renameThread": probe(RenameGroupInput(threadId: "t", name: "Group"), RenameGroupResult.self),
        "reportConnection": probe204(ConnectionReportInput(requestId: "r"), Ignored.self, "reportConnection"),
        "reportThread": probe204(ThreadActionInput(threadId: "t"), Ignored.self, "reportThread"),
        "reportThreadGroup": probe204(GroupReportInput(threadId: "t", reason: .spam), NoAnswer.self, "reportThreadGroup"),
        "requestConnection": probe(ConnectionSendInput(userId: "u"), ConnectionSent.self),
        "resendPhoneChangeCode": probe(ChangeMobileResendInput(phone: "+14155550100"), PhoneCodeSent.self),
        "resetCalendarFeed": probe(NoInput(), CalendarFeed.self),
        "restoreThreadDate": probe204(ThreadDateInput(threadId: "t", date: "2026-12-23"), Ignored.self, "restoreThreadDate"),
        "restoreThreadSession": probe204(ThreadSessionInput(threadId: "t", sessionId: "s"), Ignored.self, "restoreThreadSession"),
        "retryBroadcast": probe(BroadcastIdInput(broadcastId: "b"), BroadcastRetried.self),
        "searchMessages": probe(ChatThreadSearchInput(threadId: "t", q: "x"), ChatSearchPage.self),
        "sendDeleteCode": probe(NoInput(), PasswordCodeSent.self),
        "sendPasswordCode": probe(NoInput(), PasswordCodeSent.self),
        "sendSignInCode": probe(AuthSendCodeInput(phone: "+14155550100", purpose: "signIn"), PhoneCodeSent.self),
        "setLessonGap": probe(AvailabilitySetGapInput(gapMinutes: 15, revision: 7), AvailabilityGapResult.self),
        "setReadPosition": probe204(SetReadPositionInput(threadId: "t", throughMessageId: "m"), Ignored.self, "setReadPosition"),
        "setThreadMode": probe(ThreadModeInput(threadId: "t", mode: "group"), ThreadModeResult.self),
        "setThreadShowName": probe(ShowNameInput(threadId: "t", show: true), ShowNameResult.self),
        "startPhoneChange": probe(ChangeMobileStartInput(phone: "+14155550100"), PhoneCodeSent.self),
        "startSignIn": probe(AuthPhoneInput(phone: "+14155550100"), AuthStart.self),
        "stopOffering": probe(ArchiveInput(offeringId: "off_1", cancelBooked: false), SeriesStopped.self),
        "getMoveRequest": probe(MoveRequestInput(changeId: "c"), MoveCard.self),
        "sendShareText": probe(ShareTextInviteInput(phone: "+14155550100"), ShareTextInviteSent.self),
        "listShareTexts": probe(NoInput(), ShareTextInviteList.self),
        "resendShareText": probe(ShareTextInviteIdInput(inviteId: "sti_1", requestId: "r1"), ShareTextResent.self),
        "removeShareText": probe204(ShareTextInviteIdInput(inviteId: "sti_1"), Ignored.self, "removeShareText"),
        "getProfileVisibility": probe(NoInput(), ProfileVisibility.self),
        "updateProfileVisibility": probe(ProfileVisibilityPatch([.city: true]), ProfileVisibility.self),
        "setOpenClassVisibility": probe(OpenClassVisibilityInput(offeringId: "off_1", visible: true), OpenClassVisibility.self),
        "unpinMessage": probe(UnpinInput(threadId: "t", pinId: "p"), PinChange.self),
        "unpinThread": probe204(PinThreadInput(threadId: "t"), Ignored.self, "unpinThread"),
        "unregisterDevice": probe(DeviceTokenInput(token: "t"), Ignored.self),
        "updateCoachPage": probe(MyPageUpdateInput(), MyPageState.self),
        "updateOffering": probe(OfferingPriceInput(offeringId: "off_1", priceCents: 4000), OfferingSaved.self),
        "updateThreadDetails": probe(GroupDetailsEditInput(threadId: "t", time: "18:00", placeName: "Park", placeNote: nil, description: "D", plan: "P"), GroupDetailsSaved.self),
        "updateThreadNotifications": probe(NotifyInput(threadId: "t", choice: .level(.all)), NotifySetting.self),
        "verifyDeleteCode": probe(PasswordCodeVerifyInput(code: "123456"), PasswordProof.self),
        "verifyPasswordCode": probe(PasswordCodeVerifyInput(code: "123456"), PasswordProof.self),
        "waiveBookingFee": probe(BookingInput(bookingId: "b"), Ignored.self),
        "acceptJoinRequest": probe(AcceptJoinInput(requestId: "r", version: "v", allowOverLimit: true), JoinCard.self),
        "answerCoachMoveRequest": probe(CoachMoveAnswerInput(changeId: "c", version: "v", choice: "accept"), MoveStatusResult.self),
        "cantMakeItMoveRequest": probe(MoveCantMakeItInput(changeId: "c", version: "v", playerIds: ["p"], reasonKey: "sick", note: "n"), MoveStatusResult.self),
        "createCoachMoveRequest": probe(CoachMoveSendInput(wish: MoveWish(scope: "session", date: "2026-12-10", startTime: "17:00"), version: "v", reasonKey: "sick", note: "n", ifDeclined: "keep", allowOverlap: true, supersedes: "c0"), CoachMoveResult.self),
        "createLessonRequest": probe(CreateLessonRequestInput(coachProviderId: "pro_1", playerId: "ply_1", kind: "lesson", version: "v", requestId: "r"), LessonCard.self),
        "declineJoinRequest": probe(DeclineJoinInput(requestId: "r", version: "v"), JoinCard.self),
        "declineLessonRequest": probe(LessonDeclineInput(requestId: "r", version: "v"), LessonCard.self),
        "declineOffer": probe(DeclineOfferInput(bookingId: "b", version: "v", requestId: "r"), WaitPlace.self),
        "getCoachJoinRequest": probe(JoinRequestInput(requestId: "r"), JoinCard.self),
        "getCoachLessonRequest": probe(JoinRequestInput(requestId: "r"), LessonCard.self),
        "getCoachMoveRequest": probe(CoachMoveIdInput(changeId: "c"), MoveCard.self),
        "getJoinQuote": probe(JoinQuoteInput(sessionId: "s", playerId: "p"), JoinQuote.self),
        "getJoinRequest": probe(BookingCardInput(bookingId: "b"), JoinCard.self),
        "getLessonAvailability": probe(LessonAvailabilityInput(slug: "s"), LessonAvailability.self),
        "getLessonRequest": probe(LessonRequestInput(requestId: "r"), LessonCard.self),
        "getWaitPlace": probe(BookingCardInput(bookingId: "b"), WaitPlace.self),
        "leaveWaitlist": probe(LeaveWaitlistInput(bookingId: "b", version: "v", requestId: "r"), WaitPlace.self),
        "listWaitingForLessons": probe(NoInput(), [WaitingLessonRow].self),
        "moveCoachNow": probe(CoachMoveSendInput(wish: MoveWish(scope: "session", date: "2026-12-10", startTime: "17:00"), version: "v"), CoachMoveResult.self),
        "moveNowOpenRequest": probe(CoachMoveNowOpenInput(changeId: "c", version: "v", seenAnswered: 1), CoachMoveResult.self),
        "okMoveRequest": probe(MoveOkInput(changeId: "c", version: "v", playerIds: ["p"]), MoveStatusResult.self),
        "previewCoachMove": probe(CoachMovePreviewInput(wish: MoveWish(scope: "session", date: "2026-12-10", startTime: "17:00")), CoachMovePreview.self),
        "removeBookingPreview": probe(BookingCardInput(bookingId: "b"), RemovePreview.self),
        "removeFromWaitlist": probe(RemoveFromWaitlistInput(bookingId: "b", version: "v", requestId: "r"), WaitPlace.self),
        "removeLessonRequest": probe(LessonRemoveInput(requestId: "r", version: "v"), LessonCard.self),
        "retractCoachMoveRequest": probe(CoachMoveRetractInput(changeId: "c", version: "v"), CoachMoveResult.self),
        "takeBackLessonRequest": probe(LessonTakeBackInput(requestId: "r", version: "v"), LessonCard.self),
        "takeBackRequest": probe(TakeBackRequestInput(bookingId: "b", version: "v", requestId: "r"), JoinCard.self),
        "takeOffer": probe(TakeOfferInput(bookingId: "b", version: "v", method: "card", requestId: "r"), TakeOfferResult.self),
        "waitlistJoinRequest": probe(WaitlistJoinInput(requestId: "r", version: "v"), JoinCard.self),
        "waitlistLessonRequest": probe(LessonWaitlistInput(requestId: "r", version: "v"), LessonCard.self),
        "payOrderByCard": probe(OrderIdInput(orderId: "o"), CheckoutLink.self),
        "getEventRefunds": probe(EventRefundsInput(eventId: "e"), EventRefunds.self),
        "cancelRegistrationDays": probe(DayCancelBulkInput(dayId: "day_1"), BulkDayCancelResult.self),
        "previewCancelRegistrationDays": probe(DayCancelBulkInput(dayId: "day_1"), CancelQuote.self),
        "cancelRegistrations": probe(SignupCancelBulkInput(eventId: "e"), BulkSignupCancelResult.self),
        "previewCancelRegistrations": probe(SignupCancelBulkInput(eventId: "e"), CancelQuote.self),
        "getCoach": probe(SlugInput(slug: "s"), CoachPageHead.self),
        "previewTakeoffDays": probe(TakeoffDaysPreviewInput(registrationId: "r", dayIds: ["d"]), TakeoffDaysPreview.self),
        "takeoffRegistrationDays": probe(TakeoffDaysInput(registrationId: "r", dayIds: ["d"], version: "v", reasonKey: "sick", note: "n"), TakeoffDaysResult.self),
        "createBookingMoveRequest": probe(FamilyMoveAskInput(bookingId: "b", version: "v", time: "17:00", reasonKey: "sick", note: "n", ifDeclined: "cancel", supersedes: "c"), MoveCard.self),
        "retractMoveRequest": probe(FamilyMoveRetractInput(changeId: "c", version: "v"), MoveCard.self),
        "cancelSessionPreview": probe(SessionIdInput(sessionId: "s"), CoachCancelPreview.self),
        "getCoachSetupSteps": probe(NoInput(), CoachSetupFlow.self),
        "setupLater": probe(SetupLaterInput(adult: true, displayName: "Test", city: "Fremont, CA", roles: ["coach"]), OnboardingDone.self),
        "getHours": probe(NoInput(), CoachHoursState.self),
        "setHours": probe(SetHoursInput(hours: [CoachHourBlock(weekday: 1, startTime: "09:00", endTime: "12:00")], gapMinutes: 15), CoachHoursState.self),
    ]

    static func coachSettingsForPatch() -> ProviderUpdateInput {
        let entry = manifest.operations.first { $0.name == "getCoachSettings" }!
        let data = try! JSONEncoder().encode(entry.sample)
        return ProviderUpdateInput(try! VamoJSON.decoder().decode(ProviderSettings.self, from: data))
    }

    static let probedNames = probes.keys.sorted()

    @Test func manifestCoversEveryGeneratedOperation() {
        #expect(Set(Self.manifest.operations.map({ $0.name })) == Set(Operation.all.map({ $0.name })))
    }

    @Test(arguments: Self.probedNames) func probedInputsUseOnlyKnownFieldsAndSendRequiredOnes(name: String) throws {
        let entry = try #require(Self.manifest.operations.first(where: { $0.name == name }), "no manifest for \(name)")
        let probe = try #require(Self.probes[name], "no probe for \(name)")
        let values = try probe.encode()
        let sent = values.map({ $0.key })
        for field in entry.fields where field.place == "query" { #expect(!(values[field.name] is NSNull), "\(name) loses the empty \(field.name): an address cannot carry it") }
        for key in sent { #expect(entry.fields.contains { $0.name == key }, "\(name) sends unknown field \(key)") }
        for field in entry.fields where field.required {
            #expect(sent.contains(field.name), "\(name) misses required field \(field.name)")
        }
    }

    @Test(arguments: Self.probedNames) func samplesDecodeWithAppTypes(name: String) throws {
        let entry = try #require(Self.manifest.operations.first(where: { $0.name == name }), "no manifest for \(name)")
        let probe = try #require(Self.probes[name], "no probe for \(name)")
        let data = try JSONEncoder().encode(entry.sample)
        do {
            try probe.decode(data)
        } catch {
            let path = Self.decodingPath(of: error)
            let skipped = entry.openParts.contains { path == $0 || path.hasPrefix($0 + ".") }
            #expect(skipped, "\(name): sample fails to decode at '\(path)', not a listed open-object part: \(error)")
        }
    }

    static func decodingPath(of error: Error) -> String {
        let path: [any CodingKey]
        switch error {
        case let DecodingError.keyNotFound(_, context): path = context.codingPath
        case let DecodingError.typeMismatch(_, context): path = context.codingPath
        case let DecodingError.valueNotFound(_, context): path = context.codingPath
        case let DecodingError.dataCorrupted(context): path = context.codingPath
        default: return ""
        }
        return path.map { $0.intValue.map(String.init) ?? $0.stringValue }.joined(separator: ".")
    }

    @Test func openObjectSamplePartsAreListed() {
        var listed: [String] = []
        for entry in Self.manifest.operations where Self.probes[entry.name] != nil {
            for part in entry.openParts { listed.append(entry.name + "." + part) }
        }
        #expect(listed == Self.knownOpenParts)
    }

    static let knownOpenParts: [String] = [
        "completeOnboarding.actor.setupData",
        "createLessonRequest.askedBy",
        "createLessonRequest.coach",
        "createLessonRequest.player",
        "declineLessonRequest.askedBy",
        "declineLessonRequest.coach",
        "declineLessonRequest.player",
        "finishPhoneChange.actor.setupData",
        "getCoachLessonRequest.askedBy",
        "getCoachLessonRequest.coach",
        "getCoachLessonRequest.player",
        "getCoachSession.cancelSummary.toSend.markSent.input",
        "getCoachSession.cancelSummary.toSend.markSent.request.body",
        "getEventRefunds.rows.markSent.input",
        "getEventRefunds.rows.markSent.request.body",
        "getJoinQuote.terms.sentences",
        "getLessonRequest.askedBy",
        "getLessonRequest.coach",
        "getLessonRequest.player",
        "getPlan.plans",
        "getSignedIn.setupData",
        "getTodoItem.actions.input",
        "getTodoItem.actions.request.body",
        "getTodoThread.done.actions.input",
        "getTodoThread.done.actions.request.body",
        "getTodoThread.open.actions.input",
        "getTodoThread.open.actions.request.body",
        "listEventRegistrations.items.attendance",
        "listLedger.completed.rows.actions.input",
        "listLedger.completed.rows.actions.request.body",
        "listLedger.pending.actions.input",
        "listLedger.pending.actions.request.body",
        "listTodo.cards.actions.input",
        "listTodo.cards.actions.request.body",
        "moveRegistration.registration.attendance",
        "quoteOpenTime.terms.sentences",
        "removeLessonRequest.askedBy",
        "removeLessonRequest.coach",
        "removeLessonRequest.player",
        "setMyLevel.setupData",
        "setupLater.actor.setupData",
        "takeBackLessonRequest.askedBy",
        "takeBackLessonRequest.coach",
        "takeBackLessonRequest.player",
        "updateAccount.setupData",
        "waitlistLessonRequest.askedBy",
        "waitlistLessonRequest.coach",
        "waitlistLessonRequest.player",
        "withdrawRegistration.attendance",
    ]

    @Test func probeCoverageRatchets() {
        #expect(Self.probes.count >= 321, "probed \(Self.probes.count), add a probe per migrated area")
    }
}
