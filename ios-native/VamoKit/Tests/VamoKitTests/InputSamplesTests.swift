import Foundation
import Testing
@testable import VamoKit

struct InputSamplesTests {
    struct Sample: Sendable {
        let command: String
        let encode: @Sendable () throws -> Data
        init<I: Encodable & Sendable, O>(_ command: Command<I, O>, _ input: I) {
            self.command = command.name
            self.encode = { try VamoJSON.encoder().encode(input) }
        }
    }

    static let samples: [Sample] = [
        Sample(.bookingsCreate, CreateBookingInput(sessionId: "ses_1", playerIds: ["ply_1"], useCredit: true, requestId: "8f1d4c52-0d3e-4a59-9a43-2f4d8a6c7b10")),
        Sample(.bookingsCreate, CreateBookingInput(sessionId: "ses_1", playerIds: ["ply_1", "ply_2"], useCredit: false, method: "venmo", requestId: "8f1d4c52-0d3e-4a59-9a43-2f4d8a6c7b11")),
        Sample(.ordersQuote, OrderQuoteInput(sessionId: "ses_1", playerIds: ["ply_1", "ply_2"], method: "card")),
        Sample(.ordersQuote, OrderQuoteInput(eventId: "evt_1", entries: [OrderEntry(playerId: "ply_1", optionId: "eop_1")], method: "venmo")),
        Sample(.ordersQuote, OrderQuoteInput(sessionId: "ses_1")),
        Sample(.ordersMarkSent, OrderMarkSentInput(orderId: "ord_1", method: "venmo")),
        Sample(.ordersMarkPaid, OrderMarkPaidInput(orderId: "ord_1", method: "venmo")),
        Sample(.authStart, AuthPhoneInput(phone: "(415) 555-0199")),
        Sample(.authSendCode, AuthSendCodeInput(phone: "+14155550199", purpose: "signIn")),
        Sample(.authSendCode, AuthSendCodeInput(phone: "+14155550199", purpose: "resetPassword")),
        Sample(.authVerifyCode, AuthVerifyCodeInput(phone: "+14155550199", code: "000000", purpose: "signIn")),
        Sample(.authVerifyCode, AuthVerifyCodeInput(phone: "+14155550199", code: "000000", purpose: "resetPassword")),
        Sample(.authSignIn, AuthSignInInput(phone: "+14155550199", password: "correct horse")),
        Sample(.authRefresh, AuthRefreshInput(refreshToken: "abc")),
        Sample(.authSignOut, AuthSignOutInput(token: "usr_1.2.sig")),
        Sample(.authSignOut, AuthSignOutInput(token: "aus_1.refresh-secret", deviceToken: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef")),
        Sample(.accountSetPassword, SetPasswordInput(password: "correct horse")),
        Sample(.accountSetPassword, SetPasswordInput(password: "correct horse", currentPassword: "old horse battery")),
        Sample(.coachSetup, NoInput()),
        Sample(.coachDismissSetup, NoInput()),
        Sample(.availabilitySetGap, AvailabilitySetGapInput(gapMinutes: 15, revision: 7)),
        Sample(.availabilitySetGap, AvailabilitySetGapInput(gapMinutes: 30, revision: 7, range: AvailabilityRange(from: "2026-12-04", to: "2026-12-04"))),
        Sample(.messagesBlock, ThreadActionInput(threadId: "cnv_1")),
        Sample(.messagesUnblock, ThreadActionInput(threadId: "cnv_1")),
        Sample(.messagesReport, ThreadActionInput(threadId: "cnv_1")),
        Sample(.bookingsCancel, CancelBookingInput(bookingId: "bkg_1", token: "abc")),
        Sample(.bookingsCancel, CancelBookingInput(bookingId: "bkg_1", allInSeries: true)),
        Sample(.bookingsChangePaid, ChangePaidInput(bookingId: "bkg_1", method: "zelle")),
        Sample(.eventsChangePaid, ChangePaidInput(registrationId: "reg_1", method: "cash")),
        Sample(.bookingsMarkNotPaid, NotPaidInput(bookingId: "bkg_1")),
        Sample(.paymentsToPay, NoInput()),
        Sample(.moneyClaimAnswer, ClaimAnswerInput(checkId: "clc_1", got: true)),
        Sample(.coachTodo, NoInput()),
        Sample(.bookingsChangeMethod, ChangeMethodInput(bookingId: "bkg_1", token: "abc", method: "cash")),
        Sample(.offeringsCreate, { var input = OfferingInput(kind: "group", title: "Clinic", description: nil, discipline: nil, audience: "adults", capacity: 8, priceCents: 4000, methods: ["cash"], cardTiming: nil, acceptsCredits: false, levelSystem: nil, levelMin: nil, levelMax: nil, visibility: "public", courtId: nil, locationName: "Club", locationNote: nil, startDate: "2027-01-05", startTime: "18:00", durationMinutes: 60, slotsPerDay: 1, repeatWeekdays: [2], repeatEveryWeeks: 1, endDate: nil); input.holidays = "skip"; return input }()),
        Sample(.offeringsAddDate, AddDateInput(offeringId: "off_1", date: "2027-01-06")),
        Sample(.offeringsRemoveEmptyDates, OfferingIdInput(offeringId: "off_1")),
        Sample(.eventsMarkNotPaid, NotPaidInput(registrationId: "reg_1")),
        Sample(.bookingsCheckout, BookingInput(bookingId: "bkg_1")),
        Sample(.bookingsPayBalance, BookingInput(bookingId: "bkg_1", token: "abc")),
        Sample(.bookingsAcceptInvite, AcceptInviteInput(bookingId: "bkg_1", token: nil, allInSeries: true)),
        Sample(.bookingsAcceptInvite, AcceptInviteInput(bookingId: "bkg_1", token: "t", allInSeries: false, method: "card")),
        Sample(.bookingsDeclineInvite, BookingInput(bookingId: "bkg_1")),
        Sample(.findProviders, FindInput(type: "hitting", area: "Fremont", query: nil)),
        Sample(.clientsJoin, JoinInput(code: "k7d2q9")),
        Sample(.invitesText, TextInvitesInput(people: [.init(name: "Tess Park", phone: "(415) 555-0142")])),
        Sample(.invitesText, TextInvitesInput(people: [.init(name: "Tess Park", phone: "+14155550142"), .init(name: "Ray Lee", phone: "415 555 0143")])),
        Sample(.clientsJoin, JoinInput(code: "k7d2q9", playerId: "ply_1")),
        Sample(.packagesBuy, PackageBuyInput(packageId: "pkg_1")),
        Sample(.packagesBuy, PackageBuyInput(packageId: "pkg_1", method: "venmo")),
        Sample(.messagesSend, SendMessageInput(threadId: "cnv_1", body: "Hi")),
        Sample(.messagesStart, StartThreadInput(providerId: "pro_1")),
        Sample(.messagesStart, StartThreadInput(offeringId: "off_1")),
        Sample(.notificationsMarkRead, NoInput()),
        Sample(.familyAddJunior, AddJuniorInput(name: "Leo Kim", birthYear: 2014, guardianConsent: true)),
        Sample(.familyAddJunior, AddJuniorInput(name: "Mia Kim", birthYear: 2012, guardianConsent: true)),
        Sample(.familyRemoveJunior, PlayerIdInput(playerId: "ply_1")),
        Sample(.playersUpdate, UpdatePlayerInput(playerId: "ply_1", displayName: "Leo", birthDate: "2014-04-02", gender: "male", ntrp: "3.5", utrSingles: "", utrDoubles: "6", utrProfileId: nil)),
        Sample(.playersUpdate, UpdatePlayerInput(playerId: "ply_1", displayName: nil, birthDate: nil, gender: nil, ntrp: "", utrSingles: "", utrDoubles: "", wtn: "", utrProfileId: nil, tier: "beginner")),
        Sample(.playersUpdate, UpdatePlayerInput(playerId: "ply_1", displayName: nil, birthDate: nil, gender: nil, ntrp: "", utrSingles: "", utrDoubles: "", wtn: "24.5", utrProfileId: nil, tier: "beginner")),
        Sample(.accountSetLevel, SetLevelInput(playsTennis: true, level: LevelInput(ntrp: 3.5))),
        Sample(.accountSetLevel, SetLevelInput(playsTennis: false, level: nil)),
        Sample(.profileTierOptions, TierOptionsInput(playerId: "ply_1")),
        Sample(.profileTierOptions, TierOptionsInput(junior: true)),
        Sample(.onboardingComplete, OnboardingInput(displayName: "Lee Park", username: "leepark", adult: true, playsTennis: true, level: LevelInput(tier: "intermediate"), booksForKids: false, kids: [], offersCoaching: false, offersHitting: false)),
        Sample(.onboardingComplete, OnboardingInput(displayName: "Lee", adult: true, playsTennis: true, level: LevelInput(tier: "intermediate"), booksForKids: false, kids: [], offersCoaching: false, offersHitting: false)),
        Sample(.onboardingComplete, OnboardingInput(displayName: "Maya", adult: true, playsTennis: false, level: nil, booksForKids: false, kids: [], offersCoaching: false, offersHitting: true)),
        Sample(.onboardingComplete, OnboardingInput(displayName: "Dana", adult: true, playsTennis: false, level: nil, booksForKids: true,
                                                    kids: [SetupKidInput(displayName: "Mia", birthDate: "2014-03-09", level: LevelInput(tier: "beginner"), guardianConsent: true),
                                                           SetupKidInput(displayName: "Leo", birthDate: "2017-11-30", level: LevelInput(utrSingles: 2.5), guardianConsent: true)],
                                                    offersCoaching: false, offersHitting: false)),
        Sample(.payHowUpdate, PayHowUpdateInput(venmoHandle: "alex-rivera-tennis", zelleContact: nil)),
        Sample(.payHowUploadQr, UploadQrInput(kind: "zelle", contentType: "image/jpeg", data: "aGVsbG8=")),
        Sample(.payHowRemoveQr, QrKindInput(kind: "venmo")),
        Sample(.bookingsMarkSent, MarkSentInput(bookingId: "bkg_1", token: nil, method: "venmo")),
        Sample(.eventsMarkSent, EventMarkSentInput(registrationId: "reg_1", token: "tok", method: "zelle")),
        Sample(.bookingsRefundSent, BookingInput(bookingId: "bkg_1")),
        Sample(.sessionsList, SessionsListInput(days: 14, offsetDays: 28)),
        Sample(.sessionsUpdate, UpdateSessionInput(sessionId: "ses_1", date: "2026-12-01", startTime: "16:30", durationMinutes: 60, capacity: 1, note: nil, courtStatus: "booked", courtConfirmation: "A12")),
        Sample(.sessionsMovePreview, UpdateSessionInput(sessionId: "ses_1", date: "2026-12-02", startTime: "17:00", durationMinutes: 60, capacity: 1, note: nil, courtStatus: "unknown", courtConfirmation: nil)),
        Sample(.sessionsMove, UpdateSessionInput(sessionId: "ses_1", date: "2026-12-02", startTime: "17:00", durationMinutes: 60, capacity: 1, note: nil, courtStatus: "unknown", courtConfirmation: nil)),
        Sample(.sessionsCancel, CancelSessionInput(sessionId: "ses_1", reason: "Rain")),
        Sample(.sessionsCancelDay, CancelDayInput(date: "2026-12-01", reason: nil)),
        Sample(.bookingsAddPlayer, AddPlayerInput(sessionId: "ses_1", playerId: "ply_1", allFuture: false)),
        Sample(.bookingsAttendance, AttendanceInput(bookingId: "bkg_1", outcome: "no_show")),
        Sample(.bookingsApprove, BookingInput(bookingId: "bkg_1")),
        Sample(.bookingsMarkPaid, MarkPaidInput(bookingId: "bkg_1", method: "venmo")),
        Sample(.clientsGet, PlayerIdInput(playerId: "ply_1")),
        Sample(.offeringsCreate, OfferingInput(kind: "group", title: "Clinic", description: nil, discipline: "doubles", audience: "adults", capacity: 8, priceCents: 4000,
                                               methods: ["card", "venmo"], cardTiming: "at_booking", acceptsCredits: true, levelSystem: "ntrp", levelMin: 3, levelMax: 4, visibility: "public", courtId: nil,
                                               locationName: "Central Park", locationNote: nil, startDate: "2026-12-01", startTime: "18:30", durationMinutes: 90,
                                               slotsPerDay: 1, repeatWeekdays: [2], repeatEveryWeeks: 1, endDate: nil)),
        Sample(.offeringsUpdate, OfferingInput(offeringId: "off_1", title: "Privates", description: "Bring water", discipline: nil, audience: "all", capacity: 1, priceCents: 9000,
                                               methods: ["card", "zelle", "cash"], cardTiming: "after_session", acceptsCredits: false, levelSystem: nil, levelMin: nil, levelMax: nil, visibility: "clients", courtId: "crt_1",
                                               locationName: nil, locationNote: nil, startDate: "2026-12-01", startTime: "16:00", durationMinutes: 60,
                                               slotsPerDay: 3, repeatWeekdays: nil, repeatEveryWeeks: 2, endDate: "2027-03-01")),
        Sample(.offeringsMovePreview, OfferingInput(offeringId: "off_1", title: "Privates", description: nil, discipline: nil, audience: "all", capacity: 1, priceCents: 9000,
                                               methods: ["card"], cardTiming: "after_session", acceptsCredits: false, levelSystem: nil, levelMin: nil, levelMax: nil, visibility: "clients", courtId: nil,
                                               locationName: nil, locationNote: nil, startDate: "2026-12-01", startTime: "17:00", durationMinutes: 60,
                                               slotsPerDay: 1, repeatWeekdays: [3], repeatEveryWeeks: 1, endDate: nil)),
        Sample(.offeringsMove, OfferingInput(offeringId: "off_1", title: "Privates", description: nil, discipline: nil, audience: "all", capacity: 1, priceCents: 9000,
                                               methods: ["card"], cardTiming: "after_session", acceptsCredits: false, levelSystem: nil, levelMin: nil, levelMax: nil, visibility: "clients", courtId: nil,
                                               locationName: nil, locationNote: nil, startDate: "2026-12-01", startTime: "17:00", durationMinutes: 60,
                                               slotsPerDay: 1, repeatWeekdays: [3], repeatEveryWeeks: 1, endDate: nil)),
        Sample(.offeringsArchive, ArchiveInput(offeringId: "off_1", cancelBooked: true)),
        Sample(.offeringsStopPreview, OfferingIdInput(offeringId: "off_1")),
        Sample(.bookingsUnmarkPaid, BookingInput(bookingId: "bkg_1")),
        Sample(.eventsUnmarkPaid, RegistrationIdInput(registrationId: "reg_1")),
        Sample(.clientsImport, .text("Maya Chen, maya@example.com")),
        Sample(.clientsImport, .contacts([.init(name: "Sam Lee", email: nil, phone: "+14155550100")])),
        Sample(.clientsRemoveInvite, InviteIdInput(inviteId: "inv_1")),
        Sample(.clientsPreview, PreviewImportInput(text: "Maya Chen, maya@example.com")),
        Sample(.clientsUpdate, ClientNotesInput(playerId: "ply_1", notes: nil)),
        Sample(.moneySummary, MoneyInput()),
        Sample(.accountUpdate, AccountUpdateInput(displayName: "Alex", notifyEmail: true, notifySms: false, notifyPush: true)),
        Sample(.accountUpdate, AccountUpdateInput(displayName: "Alex", notifyEmail: true, notifySms: false, notifyPush: true, email: .set("alex@example.com"))),
        Sample(.accountUpdate, AccountUpdateInput(displayName: "Alex", notifyEmail: true, notifySms: false, notifyPush: true, email: .clear)),
        Sample(.accountPatch, AccountPatchInput(displayName: "Alex Rivera", username: "alex_r")),
        Sample(.accountPatch, AccountPatchInput(findVisibility: .connections)),
        Sample(.accountPatch, AccountPatchInput(findVisibility: FindVisibility.none)),
        Sample(.accountSuggestUsername, SuggestUsernameInput(name: "Nico Newbie")),
        Sample(.photosSet, PhotoSetInput(image: "data:image/jpeg;base64,/9j/4AAQ")),
        Sample(.photosSet, PhotoSetInput(playerId: "ply_1", image: "data:image/jpeg;base64,/9j/4AAQ")),
        Sample(.photosRemove, PhotoRemoveInput()),
        Sample(.photosRemove, PhotoRemoveInput(playerId: "ply_1")),
        Sample(.offeringsAll, OfferingsAllInput(kind: "lessons")),
        Sample(.offeringsSetPrice, OfferingPriceInput(offeringId: "off_1", priceCents: 9500)),
        Sample(.offeringsAll, OfferingsAllInput(kind: "hitting")),
        Sample(.clientsList, ClientsListInput(search: "@maya", includeArchived: true)),
        Sample(.clientsList, ClientsListInput(includeArchived: true, booked: true)),
        Sample(.accountDelete, DeleteAccountInput(confirm: "DELETE")),
        Sample(.providerSetup, ProviderSetupInput(offersCoaching: true, offersHitting: false)),
        Sample(.courtsSave, CourtInput(name: "Central Park", address: "", notes: "", bookingUrl: "", bookingNote: "")),
        Sample(.courtsDelete, CourtIdInput(courtId: "crt_1")),
        Sample(.certificationsSave, CertificationInput(id: nil, name: "USPTA", level: "Elite", yearEarned: 2019, expiresOn: "2027-03-31", proofUrl: "https://example.com/proof")),
        Sample(.certificationsSave, CertificationInput(id: "cer_1", name: "Club pro course", level: nil, yearEarned: 2021, expiresOn: nil, proofUrl: nil)),
        Sample(.certificationsDelete, CertificationIdInput(id: "cer_1")),
        Sample(.moneyRemind, RemindInput(bookingId: "bkg_1")),
        Sample(.eventsNewDefaults, NoInput()),
        Sample(.eventsCreate, EventInput(kind: "camp", title: "Summer camp", description: "Mornings", audience: "juniors", courtId: nil, locationName: "Mitchell Park",
                                         locationNote: nil, schedule: .init(startDate: "2027-07-06", endDate: "2027-07-17", weekdays: [1, 2, 3, 4, 5], startTime: "09:00", endTime: "12:00"),
                                         methods: ["card", "venmo"], capacity: 24, ageMin: 8, ageMax: 12, level: .init(system: "utr", min: 2, max: 6, tiers: ["orange_ball", "green_ball"]),
                                         signupDeadline: "2027-07-01T07:00:00Z", refund: .init(fullRefundDaysBefore: 7, lateRefundPct: 50), listed: true,
                                         options: [.init(label: "Whole camp", priceCents: 60000, earlyPriceCents: 50000, earlyUntil: "2027-05-31"),
                                                   .init(label: "Week 1", priceCents: 35000, dates: ["2027-07-06", "2027-07-07", "2027-07-08", "2027-07-09", "2027-07-10"])],
                                         waiverBody: "I agree.")),
        Sample(.eventsUpdate, EventInput(eventId: "evt_1", title: "Summer camp", description: nil, audience: "all", courtId: "crt_1", locationName: nil, locationNote: "Bring water",
                                         schedule: nil, methods: ["zelle", "cash"], capacity: 30, ageMin: nil, ageMax: nil, level: nil, signupDeadline: nil,
                                         refund: .init(fullRefundDaysBefore: 0, lateRefundPct: 0), listed: false,
                                         options: [.init(id: "eop_1", label: "Whole camp", priceCents: 40000)], waiverBody: nil)),
        Sample(.eventsUpdate, EventInput(eventId: "evt_1", title: "Summer camp", description: nil, audience: "all", courtId: "crt_1", locationName: nil, locationNote: nil,
                                         schedule: nil, methods: ["cash"], capacity: 30, ageMin: nil, ageMax: nil, level: nil, signupDeadline: nil,
                                         refund: .init(fullRefundDaysBefore: 0, lateRefundPct: 0), listed: true,
                                         options: [.init(id: "eop_1", label: "Week 1", priceCents: 35000, capacity: .unlimited),
                                                   .init(id: "eop_2", label: "Week 2", priceCents: 35000, capacity: .spots(8)),
                                                   .init(label: "Mon–Wed", priceCents: 27000, capacity: 4)], waiverBody: nil)),
        Sample(.eventsGet, EventIdInput(eventId: "evt_1")),
        Sample(.eventsPublish, EventIdInput(eventId: "evt_1")),
        Sample(.eventsDelete, EventIdInput(eventId: "evt_1")),
        Sample(.eventsLeave, EventIdInput(eventId: "evt_1")),
        Sample(.eventsView, EventIdInput(eventId: "evt_1")),
        Sample(.eventsHosting, HostingInput(scope: "drafts")),
        Sample(.eventsSchedule, SessionsListInput(days: 14)),
        Sample(.findEvents, FindEventsInput(kind: "camp", area: "Fremont", query: nil)),
        Sample(.eventsInviteHost, InviteHostInput(eventId: "evt_1", email: "sam@demo.vamoverse.app")),
        Sample(.eventsInviteHost, InviteHostInput(eventId: "evt_1", phone: "(415) 555-0102")),
        Sample(.eventsRespondHost, RespondHostInput(eventId: "evt_1", accept: true)),
        Sample(.eventsRemoveHost, RemoveHostInput(eventId: "evt_1", hostId: "eho_1")),
        Sample(.eventsSetWaiver, SetWaiverInput(eventId: "evt_1", body: "New waiver text")),
        Sample(.eventsCancelDay, EventDayInput(eventId: "evt_1", dayId: "evd_1", reason: "Rain")),
        Sample(.eventsCancel, CancelEventInput(eventId: "evt_1", reason: nil)),
        Sample(.eventsCancelDayPreview, EventDayInput(eventId: "evt_1", dayId: "evd_1")),
        Sample(.eventsCancelPreview, EventIdInput(eventId: "evt_1")),
        Sample(.eventsRefundSent, RegistrationIdInput(registrationId: "reg_1")),
        Sample(.messagesStart, StartThreadInput(eventId: "evt_1")),
        Sample(.messagesStart, StartThreadInput(registrationId: "reg_1")),
        Sample(.eventsRegister, RegisterInput(eventId: "evt_1", requestId: "8f1d4c52-0d3e-4a59-9a43-2f4d8a6c7b12", method: nil, photoConsent: false, waiver: .init(waiverId: "ewv_1", signatureName: "Dave Kim"),
                                              entries: [OrderEntry(playerId: "ply_1", optionId: "eop_1"), OrderEntry(playerId: "ply_2", optionId: "eop_1")])),
        Sample(.eventsRegister, RegisterInput(eventId: "evt_1", requestId: "8f1d4c52-0d3e-4a59-9a43-2f4d8a6c7b13", method: "zelle", photoConsent: true, waiver: nil, entries: [OrderEntry(playerId: "ply_1", optionId: "eop_1")])),
        Sample(.eventsRegistration, RegistrationInput(registrationId: "reg_1", token: "abc")),
        Sample(.eventsCheckout, RegistrationInput(registrationId: "reg_1")),
        Sample(.eventsPayBalance, RegistrationInput(registrationId: "reg_1")),
        Sample(.eventsCancelRegistration, RegistrationInput(registrationId: "reg_1")),
        Sample(.eventsMine, MineInput()),
        Sample(.eventsRegistrations, RegistrationsInput(eventId: "evt_1")),
        Sample(.eventsRegistrationsCsv, EventIdInput(eventId: "evt_1")),
        Sample(.eventsAttendance, AttendanceDayInput(eventId: "evt_1", dayId: "evd_1")),
        Sample(.eventsMarkAttendance, MarkAttendanceInput(registrationId: "reg_1", dayId: "evd_1", status: "present")),
        Sample(.eventsMarkAttendance, MarkAttendanceInput(registrationId: "reg_1", dayId: "evd_1", status: "absent")),
        Sample(.eventsMoveTargets, RegistrationIdInput(registrationId: "reg_1")),
        Sample(.eventsMoveRegistration, MoveRegistrationInput(registrationId: "reg_1", toOptionId: "eop_2")),
        Sample(.eventsMoveRegistration, MoveRegistrationInput(registrationId: "reg_1", toOptionId: "eop_2", refund: "policy")),
        Sample(.eventsRemoveRegistration, RemoveRegistrationInput(registrationId: "reg_1", refund: "policy")),
        Sample(.eventsMarkPaid, MarkPaidInput(registrationId: "reg_1", method: "cash")),
        Sample(.eventsWaive, RegistrationIdInput(registrationId: "reg_1")),
        Sample(.eventsWithdraw, RegistrationIdInput(registrationId: "reg_1")),
        Sample(.moneyRemind, RemindInput(registrationId: "reg_1")),
        Sample(.calendarFeed, NoInput()),
        Sample(.eventsView, EventIdInput(eventId: "evt_1", partner: "abc123")),
        Sample(.eventsCreate, EventInput(kind: "match", title: "Fall Open", description: nil, audience: "all", courtId: nil, locationName: "Club", locationNote: nil,
                                         schedule: .init(startDate: "2027-10-02", endDate: "2027-10-03", weekdays: nil, startTime: "08:00", endTime: "18:00"),
                                         methods: ["cash"], capacity: 64, ageMin: nil, ageMax: nil, level: nil, signupDeadline: nil,
                                         refund: .init(fullRefundDaysBefore: 3, lateRefundPct: 0), listed: true,
                                         options: [.init(label: "Boys 14U singles", priceCents: 4500, capacity: 16, division: .init(format: "singles", gender: "boys", ageMax: 14)),
                                                   .init(label: "Open doubles", priceCents: 3000, capacity: 16,
                                                         division: .init(format: "doubles", gender: "open", level: .init(system: "ntrp", min: 3, max: 5, tiers: nil)))],
                                         waiverBody: nil)),
        Sample(.eventsRegister, RegisterInput(eventId: "evt_1", requestId: "8f1d4c52-0d3e-4a59-9a43-2f4d8a6c7b14", method: nil, photoConsent: true, waiver: nil, entries: [OrderEntry(playerId: "ply_1", optionId: "eop_1", partnerCode: "abc123")])),
        Sample(.eventsRegister, RegisterInput(eventId: "evt_1", requestId: "8f1d4c52-0d3e-4a59-9a43-2f4d8a6c7b15", method: nil, photoConsent: true, waiver: nil, entries: [OrderEntry(playerId: "ply_1", optionId: "eop_1", lookingForPartner: true)])),
        Sample(.eventsPair, PairInput(registrationId: "reg_1", partnerRegistrationId: "reg_2")),
        Sample(.eventsUnpair, RegistrationIdInput(registrationId: "reg_1")),
        Sample(.drawsView, DrawInput(eventId: "evt_1", optionId: "eop_1")),
        Sample(.drawsGenerate, GenerateDrawInput(optionId: "eop_1", format: "single_elimination", seeding: "rating")),
        Sample(.drawsPublish, OptionIdInput(optionId: "eop_1")),
        Sample(.matchesSchedule, ScheduleMatchInput(matchId: "mat_1", startsAt: Date(timeIntervalSince1970: 1_800_000_000), courtLabel: "Court 2")),
        Sample(.matchesSchedule, ScheduleMatchInput(matchId: "mat_1", startsAt: nil, courtLabel: nil)),
        Sample(.matchesResult, MatchResultInput(matchId: "mat_1", outcome: "completed", winner: "a", sets: [.init(a: 6, b: 3), .init(a: 7, b: 6, tiebreak: 5)], matchTiebreak: nil)),
        Sample(.matchesResult, MatchResultInput(matchId: "mat_1", outcome: "walkover", winner: "b", sets: nil, matchTiebreak: nil)),
        Sample(.matchesClearResult, MatchIdInput(matchId: "mat_1")),
        Sample(.calendarResetFeed, NoInput()),
        Sample(.moneyMonth, MonthInput(month: "2026-11")),
        Sample(.moneyMonthCsv, MonthInput(month: "2026-10")),
        Sample(.safetySubmit, SafetyInput(method: "usta_safe_play", reference: "123456")),
        Sample(.packagesSave, PackageInput(name: "10 privates", credits: 10, priceCents: 80000, validDays: nil, durationMinutes: 60, kinds: ["private"])),
        Sample(.packagesSave, PackageInput(id: "pkg_1", name: "10 privates", credits: 10, priceCents: 80000, validDays: 180, durationMinutes: 45, kinds: ["private"], active: false)),
        Sample(.packagesDeactivate, PackageIdInput(packageId: "pkg_1")),
        Sample(.payoutsConnect, NoInput()),
        Sample(.payoutsRefresh, NoInput()),
        Sample(.devicesRegister, RegisterDeviceInput(token: deviceTokenHex(Data(repeating: 0xAB, count: 32)), environment: "sandbox")),
        Sample(.devicesUnregister, DeviceTokenInput(token: String(repeating: "0f", count: 32))),
        Sample(.authSignOutProof, AuthSignOutProofInput(deviceToken: String(repeating: "ab", count: 32))),
        Sample(.authSignOutProof, AuthSignOutProofInput(deviceToken: nil)),
        Sample(.authSignOutWithProof, SignOutWithProofInput(proof: "sop_" + String(repeating: "1", count: 32) + "-" + String(repeating: "2", count: 64))),
        Sample(.assistantSend, AssistantSendInput(text: "What do I have today?")),
        Sample(.assistantResolve, AssistantResolveInput(actionId: "act_1", decision: "confirm")),
        Sample(.assistantReset, NoInput()),
        Sample(.assistantHistory, NoInput()),
        Sample(.findSearch, FindSearchInput()),
        Sample(.findSearch, FindSearchInput(what: ["group", "semi_private"], forPlayer: .player("ply_1"), matchLevel: true, q: "Fremont", maxPriceCents: 9000)),
        Sample(.findSearch, FindSearchInput(forPlayer: .browse, matchLevel: false)),
        Sample(.findSearch, FindSearchInput(audience: "kids")),
        Sample(.playersSearch, PlayersSearchInput(query: "")),
        Sample(.playersSearch, PlayersSearchInput(query: "", nearMiles: 20)),
        Sample(.playersSearch, PlayersSearchInput(query: "@dave", adultOnly: true, role: "hitter", level: "high", area: "San Jose")),
        Sample(.playersProfile, PlayerProfileInput(userId: "usr_2")),
    ]

    @Test func everySampleEncodes() throws {
        let dir = ProcessInfo.processInfo.environment["VAMO_INPUT_SAMPLES"].map { URL(fileURLWithPath: $0) }
        if let dir { try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true) }
        for (index, sample) in Self.samples.enumerated() {
            let data = try sample.encode()
            #expect(try JSONSerialization.jsonObject(with: data) is [String: Any], "\(sample.command)")
            if let dir { try data.write(to: dir.appending(path: "\(sample.command).\(index).json")) }
        }
    }

    @Test func messageSendsOmitAbsentInputs() throws {
        func json(_ input: SendMessageInput) throws -> [String: Any] {
            try JSONSerialization.jsonObject(with: VamoJSON.encoder().encode(input)) as! [String: Any]
        }
        let plain = try json(SendMessageInput(threadId: "cnv_1", body: "hi"))
        #expect(plain["mentions"] == nil && plain["mentionSpans"] == nil && plain["location"] == nil && plain["contact"] == nil)
        #expect(!plain.values.contains { $0 is NSNull }, "absent inputs are omitted, never explicit nulls")
        let card = try json(SendMessageInput(threadId: "cnv_1", body: "Rally Park", location: SharedLocation(lat: 37.7, lng: -122.4, label: "Rally Park")))
        #expect((card["location"] as? [String: Any])?["lat"] as? Double == 37.7)
        #expect(card["contact"] == nil && card["mentions"] == nil)
    }

    @Test func eventEditSendsClearedFieldsAsNull() throws {
        let edit = EventInput(eventId: "evt_1", title: "Summer camp", description: nil, audience: "all", courtId: nil, locationName: nil, locationNote: nil,
                              schedule: nil, methods: ["cash"], capacity: 30, ageMin: nil, ageMax: nil, level: nil, signupDeadline: nil,
                              refund: .init(fullRefundDaysBefore: 0, lateRefundPct: 0), listed: true, options: [.init(id: "eop_1", label: "Whole camp", priceCents: 0)], waiverBody: nil)
        let json = try JSONSerialization.jsonObject(with: try VamoJSON.encoder().encode(edit)) as! [String: Any]
        for key in ["description", "courtId", "locationName", "locationNote", "ageMin", "ageMax", "level", "signupDeadline"] {
            #expect(json[key] is NSNull, "\(key) is sent as null so the server clears it")
        }
        #expect(json["kind"] == nil && json["schedule"] == nil && json["waiverBody"] == nil)
        var create = edit
        create.eventId = nil
        let created = try JSONSerialization.jsonObject(with: try VamoJSON.encoder().encode(create)) as! [String: Any]
        #expect(["description", "courtId", "ageMin", "level", "signupDeadline"].allSatisfy { created[$0] == nil })
        if let dir = ProcessInfo.processInfo.environment["VAMO_INPUT_SAMPLES"] {
            try VamoJSON.encoder().encode(edit).write(to: URL(fileURLWithPath: dir).appending(path: "events.update.cleared.json"))
        }
    }

    @Test func accountEmailIsKeptSetOrClearedOnPurpose() throws {
        func json(_ change: AccountUpdateInput.EmailChange) throws -> [String: Any] {
            let input = AccountUpdateInput(displayName: "Alex", notifyEmail: true, notifySms: false, notifyPush: true, email: change)
            return try JSONSerialization.jsonObject(with: try VamoJSON.encoder().encode(input)) as! [String: Any]
        }
        #expect(try json(.keep)["email"] == nil, "saving notifications leaves the email alone")
        #expect(try json(.set("a@b.co"))["email"] as? String == "a@b.co")
        #expect(try json(.clear)["email"] is NSNull, "an emptied field removes the saved email")
    }

    @Test func providerUpdateEncodesTheWholeForm() throws {
        let fixture = Bundle.module.url(forResource: "Fixtures", withExtension: nil)!.appending(path: "provider.settings.coach.json")
        let settings: ProviderSettings = try APIClient.decode(try Data(contentsOf: fixture), status: 200, label: "fixture")
        let json = try JSONSerialization.jsonObject(with: try VamoJSON.encoder().encode(ProviderUpdateInput(settings))) as! [String: Any]
        #expect(json.keys.count == 15)
        #expect(json["rateHittingCents"] is NSNull)
        if let dir = ProcessInfo.processInfo.environment["VAMO_INPUT_SAMPLES"] {
            try VamoJSON.encoder().encode(ProviderUpdateInput(settings)).write(to: URL(fileURLWithPath: dir).appending(path: "provider.update.0.json"))
        }
    }
}
