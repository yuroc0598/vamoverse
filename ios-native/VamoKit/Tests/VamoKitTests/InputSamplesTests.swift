import Foundation
import Testing
@testable import VamoKit

struct InputSamplesTests {
    struct Sample: Sendable {
        let command: String
        let encode: @Sendable () throws -> Data
        init<I: Encodable & Sendable, O>(_ call: Call<I, O>, _ input: I) {
            self.command = call.operation.name
            self.encode = { try VamoJSON.encoder().encode(input) }
        }
    }

    static let samples: [Sample] = [
        Sample(.createBooking, CreateBookingInput(sessionId: "ses_1", playerIds: ["ply_1"], useCredit: true, requestId: "8f1d4c52-0d3e-4a59-9a43-2f4d8a6c7b10")),
        Sample(.createBooking, CreateBookingInput(sessionId: "ses_1", playerIds: ["ply_1", "ply_2"], useCredit: false, method: "venmo", requestId: "8f1d4c52-0d3e-4a59-9a43-2f4d8a6c7b11")),
        Sample(.createBooking, CreateBookingInput(sessionId: "ses_1", playerIds: ["ply_1"], useCredit: false, requestId: "8f1d4c52-0d3e-4a59-9a43-2f4d8a6c7b12", waitlistPlayerIds: ["ply_1"], repeat: RepeatInput(untilDate: "2026-12-23"))),
        Sample(.quoteOrder, OrderQuoteInput(sessionId: "ses_1", playerIds: ["ply_1"], repeat: RepeatInput(untilDate: "2026-12-23"))),
        Sample(.quoteOrder, OrderQuoteInput(sessionId: "ses_1", playerIds: ["ply_1", "ply_2"], method: "card")),
        Sample(.quoteOrder, OrderQuoteInput(eventId: "evt_1", entries: [OrderEntry(playerId: "ply_1", optionId: "eop_1")], method: "venmo")),
        Sample(.quoteOrder, OrderQuoteInput(sessionId: "ses_1")),
        Sample(.markOrderSent, OrderMarkSentInput(orderId: "ord_1", method: "venmo")),
        Sample(.markOrderPaid, OrderMarkPaidInput(orderId: "ord_1", method: "venmo")),
        Sample(.startSignIn, AuthPhoneInput(phone: "(415) 555-0199")),
        Sample(.sendSignInCode, AuthSendCodeInput(phone: "+14155550199", purpose: "signIn")),
        Sample(.sendSignInCode, AuthSendCodeInput(phone: "+14155550199", purpose: "resetPassword")),
        Sample(.signIn, AuthSignInInput(phone: "+14155550199", password: "correct horse")),
        Sample(.refreshSession, AuthRefreshInput(refreshToken: "abc")),
        Sample(.signOut, AuthSignOutInput(token: "usr_1.2.sig")),
        Sample(.signOut, AuthSignOutInput(token: "aus_1.refresh-secret", deviceToken: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef")),
        Sample(.setPassword, SetPasswordInput(password: "correct horse")),
        Sample(.setPassword, SetPasswordInput(password: "correct horse", currentPassword: "old horse battery")),
        Sample(.getCoachSetup, NoInput()),
        Sample(.dismissCoachSetup, NoInput()),
        Sample(.setLessonGap, AvailabilitySetGapInput(gapMinutes: 15, revision: 7)),
        Sample(.setLessonGap, AvailabilitySetGapInput(gapMinutes: 30, revision: 7, range: AvailabilityRange(from: "2026-12-04", to: "2026-12-04"))),
        Sample(.blockThread, ThreadActionInput(threadId: "cnv_1")),
        Sample(.unblockThread, ThreadIdInput(threadId: "cnv_1")),
        Sample(.reportThread, ThreadActionInput(threadId: "cnv_1")),
        Sample(.cancelBooking, CancelBookingInput(bookingId: "bkg_1", token: "abc")),
        Sample(.cancelBooking, CancelBookingInput(bookingId: "bkg_1", allInSeries: true)),
        Sample(.changeBookingPaid, BookingChangePaidInput(bookingId: "bkg_1", method: "zelle")),
        Sample(.changeRegistrationPaid, ChangePaidInput(registrationId: "reg_1", method: "cash")),
        Sample(.markBookingNotPaid, BookingNotPaidInput(bookingId: "bkg_1")),
        Sample(.getToPay, NoInput()),
        Sample(.answerPaymentCheck, ClaimAnswerInput(checkId: "clc_1", got: true)),
        Sample(.getCoachTodo, NoInput()),
        Sample(.changePayMethod, ChangeMethodInput(bookingId: "bkg_1", token: "abc", method: "cash")),
        Sample(.createOffering, { var input = OfferingInput(kind: "group", title: "Clinic", description: nil, discipline: nil, audience: "adults", capacity: 8, priceCents: 4000, methods: ["cash"], cardTiming: nil, acceptsCredits: false, levelSystem: nil, levelMin: nil, levelMax: nil, visibility: "public", courtId: nil, locationName: "Club", locationNote: nil, startDate: "2027-01-05", startTime: "18:00", durationMinutes: 60, slotsPerDay: 1, repeatWeekdays: [2], repeatEveryWeeks: 1, endDate: nil); input.holidays = "skip"; return input }()),
        Sample(.addOfferingDate, AddDateInput(offeringId: "off_1", date: "2027-01-06")),
        Sample(.removeEmptyDates, OfferingIdInput(offeringId: "off_1")),
        Sample(.markRegistrationNotPaid, NotPaidInput(registrationId: "reg_1")),
        Sample(.openBookingCheckout, BookingInput(bookingId: "bkg_1")),
        Sample(.payBookingBalance, BookingInput(bookingId: "bkg_1", token: "abc")),
        Sample(.acceptInvite, AcceptInviteInput(bookingId: "bkg_1", token: nil, allInSeries: true)),
        Sample(.acceptInvite, AcceptInviteInput(bookingId: "bkg_1", token: "t", allInSeries: false, method: "card")),
        Sample(.declineInvite, BookingInput(bookingId: "bkg_1")),
        Sample(.listCoaches, FindInput(type: "hitting", area: "Fremont", query: nil)),
        Sample(.joinCoach, JoinInput(code: "k7d2q9")),
        Sample(.textInvites, TextInvitesInput(people: [.init(name: "Tess Park", phone: "(415) 555-0142")])),
        Sample(.textInvites, TextInvitesInput(people: [.init(name: "Tess Park", phone: "+14155550142"), .init(name: "Ray Lee", phone: "415 555 0143")])),
        Sample(.joinCoach, JoinInput(code: "k7d2q9", playerId: "ply_1")),
        Sample(.buyPackage, PackageBuyInput(packageId: "pkg_1")),
        Sample(.buyPackage, PackageBuyInput(packageId: "pkg_1", method: "venmo", seenCents: 50000)),
        Sample(.buyPackage, PackageBuyInput(packageId: "pkg_1", method: "venmo", seenCents: 50000, version: "8f14e45fceea167a")),
        Sample(.sendMessage, SendMessageInput(threadId: "cnv_1", body: "Hi")),
        Sample(.startThread, StartThreadInput(providerId: "pro_1")),
        Sample(.startThread, StartThreadInput(offeringId: "off_1")),
        Sample(.markNotificationsRead, NoInput()),
        Sample(.addJunior, AddJuniorInput(name: "Leo Kim", birthYear: 2014, guardianConsent: true)),
        Sample(.addJunior, AddJuniorInput(name: "Mia Kim", birthYear: 2012, guardianConsent: true)),
        Sample(.removeJunior, PlayerIdInput(playerId: "ply_1")),
        Sample(.updatePlayer, UpdatePlayerInput(playerId: "ply_1", displayName: "Leo", birthDate: "2014-04-02", gender: "male", ntrp: "3.5", utrSingles: "", utrDoubles: "6", utrProfileId: nil)),
        Sample(.updatePlayer, UpdatePlayerInput(playerId: "ply_1", displayName: nil, birthDate: nil, gender: nil, ntrp: "", utrSingles: "", utrDoubles: "", wtn: "", utrProfileId: nil, tier: "beginner")),
        Sample(.updatePlayer, UpdatePlayerInput(playerId: "ply_1", displayName: nil, birthDate: nil, gender: nil, ntrp: "", utrSingles: "", utrDoubles: "", wtn: "24.5", utrProfileId: nil, tier: "beginner")),
        Sample(.setMyLevel, SetLevelInput(playsTennis: true, level: LevelInput(ntrp: 3.5))),
        Sample(.setMyLevel, SetLevelInput(playsTennis: false, level: nil)),
        Sample(.listLevels, TierOptionsInput(playerId: "ply_1")),
        Sample(.listLevels, TierOptionsInput(junior: true)),
        Sample(.completeOnboarding, OnboardingInput(displayName: "Lee Park", username: "leepark", adult: true, playsTennis: true, level: LevelInput(tier: "intermediate"), booksForKids: false, kids: [], offersCoaching: false, offersHitting: false)),
        Sample(.completeOnboarding, OnboardingInput(displayName: "Lee", adult: true, playsTennis: true, level: LevelInput(tier: "intermediate"), booksForKids: false, kids: [], offersCoaching: false, offersHitting: false)),
        Sample(.completeOnboarding, OnboardingInput(displayName: "Maya", adult: true, playsTennis: false, level: nil, booksForKids: false, kids: [], offersCoaching: false, offersHitting: true)),
        Sample(.completeOnboarding, OnboardingInput(displayName: "Dana", adult: true, playsTennis: false, level: nil, booksForKids: true,
                                                    kids: [SetupKidInput(displayName: "Mia", birthDate: "2014-03-09", level: LevelInput(tier: "beginner"), guardianConsent: true),
                                                           SetupKidInput(displayName: "Leo", birthDate: "2017-11-30", level: LevelInput(utrSingles: 2.5), guardianConsent: true)],
                                                    offersCoaching: false, offersHitting: false)),
        Sample(.updatePayMethods, PayHowUpdateInput(venmoHandle: "alex-rivera-tennis", zelleContact: nil)),
        Sample(.setPayQr, UploadQrInput(kind: "zelle", contentType: "image/jpeg", data: "aGVsbG8=")),
        Sample(.removePayQr, QrKindInput(kind: "venmo")),
        Sample(.markBookingSent, MarkSentInput(bookingId: "bkg_1", token: nil, method: "venmo")),
        Sample(.markRegistrationSent, EventMarkSentInput(registrationId: "reg_1", token: "tok", method: "zelle")),
        Sample(.markBookingSent, MarkSentInput(bookingId: "bkg_1", token: nil, method: "venmo", seenAmountCents: 6000)),
        Sample(.markRegistrationSent, EventMarkSentInput(registrationId: "reg_1", token: "tok", method: "zelle", seenAmountCents: 30000)),
        Sample(.markBookingRefundSent, BookingRefundSentInput(bookingId: "bkg_1")),
        Sample(.listCoachSessions, SessionsListInput(days: 14, offsetDays: 28)),
        Sample(.updateSession, UpdateSessionInput(sessionId: "ses_1", date: "2026-12-01", startTime: "16:30", durationMinutes: 60, capacity: 1, note: nil, courtStatus: "booked", courtConfirmation: "A12")),
        Sample(.previewMoveSession, UpdateSessionInput(sessionId: "ses_1", date: "2026-12-02", startTime: "17:00", durationMinutes: 60, capacity: 1, note: nil, courtStatus: "unknown", courtConfirmation: nil)),
        Sample(.moveSession, UpdateSessionInput(sessionId: "ses_1", date: "2026-12-02", startTime: "17:00", durationMinutes: 60, capacity: 1, note: nil, courtStatus: "unknown", courtConfirmation: nil)),
        Sample(.cancelSession, CancelSessionInput(sessionId: "ses_1", reason: "Rain")),
        Sample(.cancelLessonsOnDay, CancelDayInput(date: "2026-12-01", reason: nil)),
        Sample(.addPlayerToSession, AddPlayerInput(sessionId: "ses_1", playerId: "ply_1", allFuture: false)),
        Sample(.setAttendance, AttendanceInput(bookingId: "bkg_1", outcome: "no_show")),
        Sample(.approveBooking, BookingInput(bookingId: "bkg_1")),
        Sample(.markBookingPaid, BookingMarkPaidInput(bookingId: "bkg_1", method: "venmo", seenCents: 9000)),
        Sample(.getClient, PlayerIdInput(playerId: "ply_1")),
        Sample(.createOffering, OfferingInput(kind: "group", title: "Clinic", description: nil, discipline: "doubles", audience: "adults", capacity: 8, priceCents: 4000,
                                               methods: ["card", "venmo"], cardTiming: "at_booking", acceptsCredits: true, levelSystem: "ntrp", levelMin: 3, levelMax: 4, visibility: "public", courtId: nil,
                                               locationName: "Central Park", locationNote: nil, startDate: "2026-12-01", startTime: "18:30", durationMinutes: 90,
                                               slotsPerDay: 1, repeatWeekdays: [2], repeatEveryWeeks: 1, endDate: nil)),
        Sample(.updateOffering, OfferingInput(offeringId: "off_1", title: "Privates", description: "Bring water", discipline: nil, audience: "all", capacity: 1, priceCents: 9000,
                                               methods: ["card", "zelle", "cash"], cardTiming: "after_session", acceptsCredits: false, levelSystem: nil, levelMin: nil, levelMax: nil, visibility: "clients", courtId: "crt_1",
                                               locationName: nil, locationNote: nil, startDate: "2026-12-01", startTime: "16:00", durationMinutes: 60,
                                               slotsPerDay: 3, repeatWeekdays: nil, repeatEveryWeeks: 2, endDate: "2027-03-01")),
        Sample(.previewMoveOffering, OfferingInput(offeringId: "off_1", title: "Privates", description: nil, discipline: nil, audience: "all", capacity: 1, priceCents: 9000,
                                               methods: ["card"], cardTiming: "after_session", acceptsCredits: false, levelSystem: nil, levelMin: nil, levelMax: nil, visibility: "clients", courtId: nil,
                                               locationName: nil, locationNote: nil, startDate: "2026-12-01", startTime: "17:00", durationMinutes: 60,
                                               slotsPerDay: 1, repeatWeekdays: [3], repeatEveryWeeks: 1, endDate: nil)),
        Sample(.moveOffering, OfferingInput(offeringId: "off_1", title: "Privates", description: nil, discipline: nil, audience: "all", capacity: 1, priceCents: 9000,
                                               methods: ["card"], cardTiming: "after_session", acceptsCredits: false, levelSystem: nil, levelMin: nil, levelMax: nil, visibility: "clients", courtId: nil,
                                               locationName: nil, locationNote: nil, startDate: "2026-12-01", startTime: "17:00", durationMinutes: 60,
                                               slotsPerDay: 1, repeatWeekdays: [3], repeatEveryWeeks: 1, endDate: nil)),
        Sample(.stopOffering, ArchiveInput(offeringId: "off_1", cancelBooked: true)),
        Sample(.previewStopOffering, OfferingIdInput(offeringId: "off_1")),
        Sample(.undoMarkBookingPaid, BookingInput(bookingId: "bkg_1")),
        Sample(.undoMarkRegistrationPaid, RegistrationIdInput(registrationId: "reg_1")),
        Sample(.addClientInvites, ImportInvitesInput.text("Maya Chen, maya@example.com")),
        Sample(.addClientInvites, ImportInvitesInput.contacts([.init(name: "Sam Lee", email: nil, phone: "+14155550100")])),
        Sample(.removeClientInvite, InviteIdInput(inviteId: "inv_1")),
        Sample(.previewClientInvites, PreviewImportInput(text: "Maya Chen, maya@example.com")),
        Sample(.updateClient, ClientNotesInput(playerId: "ply_1", note: nil)),
        Sample(.getMoneySummary, MoneyInput()),
        Sample(.updateAccount, AccountUpdateInput(displayName: "Alex", notifyEmail: true, notifySms: false, notifyPush: true)),
        Sample(.updateAccount, AccountUpdateInput(displayName: "Alex", notifyEmail: true, notifySms: false, notifyPush: true, email: .set("alex@example.com"))),
        Sample(.updateAccount, AccountUpdateInput(displayName: "Alex", notifyEmail: true, notifySms: false, notifyPush: true, email: .clear)),
        Sample(.updateAccount, AccountPatchInput(displayName: "Alex Rivera", username: "alex_r")),
        Sample(.updateAccount, AccountPatchInput(findVisibility: .connections)),
        Sample(.updateAccount, AccountPatchInput(findVisibility: FindVisibility.none)),
        Sample(.suggestUsername, SuggestUsernameInput(name: "Nico Newbie")),
        Sample(.setMyPhoto, PhotoSetInput(image: "data:image/jpeg;base64,/9j/4AAQ")),
        Sample(.setPlayerPhoto, PhotoSetInput(playerId: "ply_1", image: "data:image/jpeg;base64,/9j/4AAQ")),
        Sample(.removeMyPhoto, PhotoRemoveInput()),
        Sample(.removePlayerPhoto, PhotoRemoveInput(playerId: "ply_1")),
        Sample(.listOfferings, OfferingsAllInput(kind: "lessons")),
        Sample(.updateOffering, OfferingPriceInput(offeringId: "off_1", priceCents: 9500)),
        Sample(.listOfferings, OfferingsAllInput(kind: "hitting")),
        Sample(.searchClients, ClientsListInput(search: "@maya", includeArchived: true)),
        Sample(.listClients, ClientsListInput(includeArchived: true, booked: true)),
        Sample(.deleteAccount, DeleteAccountInput(confirm: "DELETE")),
        Sample(.setUpCoaching, ProviderSetupInput(offersCoaching: true, offersHitting: false)),
        Sample(.addCourt, CourtInput(name: "Central Park", address: "", notes: "", bookingUrl: "", bookingNote: "")),
        Sample(.removeCourt, CourtIdInput(courtId: "crt_1")),
        Sample(.addCertification, CertificationInput(id: nil, name: "USPTA", level: "Elite", yearEarned: 2019, expiresOn: "2027-03-31", proofUrl: "https://example.com/proof")),
        Sample(.changeCertification, CertificationInput(id: "cer_1", name: "Club pro course", level: nil, yearEarned: 2021, expiresOn: nil, proofUrl: nil)),
        Sample(.removeCertification, CertificationIdInput(certificationId: "cer_1")),
        Sample(.remindToPay, RemindInput(bookingId: "bkg_1")),
        Sample(.getEventDefaults, NoInput()),
        Sample(.createEvent, EventInput(kind: "camp", title: "Summer camp", description: "Mornings", audience: "juniors", courtId: nil, locationName: "Mitchell Park",
                                         locationNote: nil, schedule: .init(startDate: "2027-07-06", endDate: "2027-07-17", weekdays: [1, 2, 3, 4, 5], startTime: "09:00", endTime: "12:00"),
                                         methods: ["card", "venmo"], capacity: 24, ageMin: 8, ageMax: 12, level: .init(system: "utr", min: 2, max: 6, tiers: ["orange_ball", "green_ball"]),
                                         signupDeadline: "2027-07-01T07:00:00Z", refund: .init(fullRefundDaysBefore: 7, lateRefundPct: 50), listed: true,
                                         options: [.init(label: "Whole camp", priceCents: 60000, earlyPriceCents: 50000, earlyUntil: "2027-05-31"),
                                                   .init(label: "Week 1", priceCents: 35000, dates: ["2027-07-06", "2027-07-07", "2027-07-08", "2027-07-09", "2027-07-10"])],
                                         waiverBody: "I agree.")),
        Sample(.updateEvent, EventInput(eventId: "evt_1", title: "Summer camp", description: nil, audience: "all", courtId: "crt_1", locationName: nil, locationNote: "Bring water",
                                         schedule: nil, methods: ["zelle", "cash"], capacity: 30, ageMin: nil, ageMax: nil, level: nil, signupDeadline: nil,
                                         refund: .init(fullRefundDaysBefore: 0, lateRefundPct: 0), listed: false,
                                         options: [.init(id: "eop_1", label: "Whole camp", priceCents: 40000)], waiverBody: nil)),
        Sample(.updateEvent, EventInput(eventId: "evt_1", title: "Summer camp", description: nil, audience: "all", courtId: "crt_1", locationName: nil, locationNote: nil,
                                         schedule: nil, methods: ["cash"], capacity: 30, ageMin: nil, ageMax: nil, level: nil, signupDeadline: nil,
                                         refund: .init(fullRefundDaysBefore: 0, lateRefundPct: 0), listed: true,
                                         options: [.init(id: "eop_1", label: "Week 1", priceCents: 35000, capacity: .unlimited),
                                                   .init(id: "eop_2", label: "Week 2", priceCents: 35000, capacity: .spots(8)),
                                                   .init(label: "Mon–Wed", priceCents: 27000, capacity: 4)], waiverBody: nil)),
        Sample(.getHostedEvent, EventIdInput(eventId: "evt_1")),
        Sample(.publishEvent, EventIdInput(eventId: "evt_1")),
        Sample(.deleteEvent, EventIdInput(eventId: "evt_1")),
        Sample(.leaveEvent, EventIdInput(eventId: "evt_1")),
        Sample(.getEvent, EventIdInput(eventId: "evt_1")),
        Sample(.listHostedEvents, HostingInput(scope: "drafts")),
        Sample(.listEventDays, SessionsListInput(days: 14)),
        Sample(.listEvents, FindEventsInput(kind: "camp", area: "Fremont", query: nil)),
        Sample(.inviteHost, InviteHostInput(eventId: "evt_1", email: "sam@demo.vamoverse.app")),
        Sample(.inviteHost, InviteHostInput(eventId: "evt_1", phone: "(415) 555-0102")),
        Sample(.answerHostInvite, RespondHostInput(eventId: "evt_1", accept: true)),
        Sample(.removeHost, RemoveHostInput(eventId: "evt_1", hostId: "eho_1")),
        Sample(.setWaiver, SetWaiverInput(eventId: "evt_1", body: "New waiver text")),
        Sample(.cancelEventDay, EventDayInput(eventId: "evt_1", dayId: "evd_1", reason: "Rain")),
        Sample(.cancelEvent, CancelEventInput(eventId: "evt_1", reason: nil)),
        Sample(.previewCancelEventDay, EventDayInput(eventId: "evt_1", dayId: "evd_1")),
        Sample(.previewCancelEvent, EventIdInput(eventId: "evt_1")),
        Sample(.markRegistrationRefundSent, RegistrationIdInput(registrationId: "reg_1")),
        Sample(.startThread, StartThreadInput(eventId: "evt_1")),
        Sample(.startThread, StartThreadInput(registrationId: "reg_1")),
        Sample(.registerForEvent, RegisterInput(eventId: "evt_1", requestId: "8f1d4c52-0d3e-4a59-9a43-2f4d8a6c7b12", method: nil, photoConsent: false, waiver: .init(waiverId: "ewv_1", signatureName: "Dave Kim"),
                                              entries: [OrderEntry(playerId: "ply_1", optionId: "eop_1"), OrderEntry(playerId: "ply_2", optionId: "eop_1")])),
        Sample(.registerForEvent, RegisterInput(eventId: "evt_1", requestId: "8f1d4c52-0d3e-4a59-9a43-2f4d8a6c7b13", method: "zelle", photoConsent: true, waiver: nil, entries: [OrderEntry(playerId: "ply_1", optionId: "eop_1")])),
        Sample(.getRegistration, RegistrationInput(registrationId: "reg_1", token: "abc")),
        Sample(.openRegistrationCheckout, RegistrationInput(registrationId: "reg_1")),
        Sample(.payRegistrationBalance, RegistrationInput(registrationId: "reg_1")),
        Sample(.cancelRegistration, RegistrationInput(registrationId: "reg_1")),
        Sample(.cancelRegistration, RegistrationInput(registrationId: "reg_1", version: "v3")),
        Sample(.cancelRegistrationDay, SignupDayCancelInput(registrationId: "reg_1", dayId: "day_2")),
        Sample(.cancelRegistrationDay, SignupDayCancelInput(registrationId: "reg_1", dayId: "day_2", version: "v3", reasonKey: "schedule", note: "Out of town")),
        Sample(.previewCancelRegistrationDay, SignupDayCancelInput(registrationId: "reg_1", dayId: "day_2")),
        Sample(.listRegistrations, MineInput()),
        Sample(.listEventRegistrations, RegistrationsInput(eventId: "evt_1")),
        Sample(.exportEventRegistrations, EventIdInput(eventId: "evt_1")),
        Sample(.getEventAttendance, AttendanceDayInput(eventId: "evt_1", dayId: "evd_1")),
        Sample(.setEventAttendance, MarkAttendanceInput(registrationId: "reg_1", dayId: "evd_1", status: "present")),
        Sample(.setEventAttendance, MarkAttendanceInput(registrationId: "reg_1", dayId: "evd_1", status: "absent")),
        Sample(.listRegistrationMoveTargets, RegistrationIdInput(registrationId: "reg_1")),
        Sample(.moveRegistration, MoveRegistrationInput(registrationId: "reg_1", toOptionId: "eop_2")),
        Sample(.moveRegistration, MoveRegistrationInput(registrationId: "reg_1", toOptionId: "eop_2", refund: "policy")),
        Sample(.removeRegistration, RemoveRegistrationInput(registrationId: "reg_1", refund: "policy")),
        Sample(.markRegistrationPaid, MarkPaidInput(registrationId: "reg_1", method: "cash")),
        Sample(.waiveRegistrationFee, RegistrationIdInput(registrationId: "reg_1")),
        Sample(.withdrawRegistration, RegistrationIdInput(registrationId: "reg_1")),
        Sample(.remindToPay, RemindInput(registrationId: "reg_1")),
        Sample(.createCalendarFeed, NoInput()),
        Sample(.getEvent, EventIdInput(eventId: "evt_1", partner: "abc123")),
        Sample(.createEvent, EventInput(kind: "match", title: "Fall Open", description: nil, audience: "all", courtId: nil, locationName: "Club", locationNote: nil,
                                         schedule: .init(startDate: "2027-10-02", endDate: "2027-10-03", weekdays: nil, startTime: "08:00", endTime: "18:00"),
                                         methods: ["cash"], capacity: 64, ageMin: nil, ageMax: nil, level: nil, signupDeadline: nil,
                                         refund: .init(fullRefundDaysBefore: 3, lateRefundPct: 0), listed: true,
                                         options: [.init(label: "Boys 14U singles", priceCents: 4500, capacity: 16, division: .init(format: "singles", gender: "boys", ageMax: 14)),
                                                   .init(label: "Open doubles", priceCents: 3000, capacity: 16,
                                                         division: .init(format: "doubles", gender: "open", level: .init(system: "ntrp", min: 3, max: 5, tiers: nil)))],
                                         waiverBody: nil)),
        Sample(.registerForEvent, RegisterInput(eventId: "evt_1", requestId: "8f1d4c52-0d3e-4a59-9a43-2f4d8a6c7b14", method: nil, photoConsent: true, waiver: nil, entries: [OrderEntry(playerId: "ply_1", optionId: "eop_1", partnerCode: "abc123")])),
        Sample(.registerForEvent, RegisterInput(eventId: "evt_1", requestId: "8f1d4c52-0d3e-4a59-9a43-2f4d8a6c7b15", method: nil, photoConsent: true, waiver: nil, entries: [OrderEntry(playerId: "ply_1", optionId: "eop_1", lookingForPartner: true)])),
        Sample(.pairRegistration, PairInput(registrationId: "reg_1", partnerRegistrationId: "reg_2")),
        Sample(.unpairRegistration, RegistrationIdInput(registrationId: "reg_1")),
        Sample(.getDraw, DrawInput(eventId: "evt_1", optionId: "eop_1")),
        Sample(.makeDraw, GenerateDrawInput(optionId: "eop_1", format: "single_elimination", seeding: "rating")),
        Sample(.publishDraw, OptionIdInput(optionId: "eop_1")),
        Sample(.scheduleMatch, ScheduleMatchInput(matchId: "mat_1", startsAt: Date(timeIntervalSince1970: 1_800_000_000), courtLabel: "Court 2")),
        Sample(.scheduleMatch, ScheduleMatchInput(matchId: "mat_1", startsAt: nil, courtLabel: nil)),
        Sample(.setMatchResult, MatchResultInput(matchId: "mat_1", outcome: "completed", winner: "a", sets: [.init(a: 6, b: 3), .init(a: 7, b: 6, tiebreak: 5)], matchTiebreak: nil)),
        Sample(.setMatchResult, MatchResultInput(matchId: "mat_1", outcome: "walkover", winner: "b", sets: nil, matchTiebreak: nil)),
        Sample(.clearMatchResult, MatchIdInput(matchId: "mat_1")),
        Sample(.resetCalendarFeed, NoInput()),
        Sample(.getMoneyMonth, MonthInput(month: "2026-11")),
        Sample(.exportMoneyMonth, MonthInput(month: "2026-10")),
        Sample(.submitSafetyCheck, SafetyInput(method: "usta_safe_play", reference: "123456")),
        Sample(.addPackage, PackageInput(name: "10 privates", credits: 10, priceCents: 80000, validDays: nil, durationMinutes: 60, kinds: ["private"])),
        Sample(.changePackage, ChangePackageInput(packageId: "pkg_1", active: false)),
        Sample(.removePackage, PackageIdInput(packageId: "pkg_1")),
        Sample(.connectPayouts, NoInput()),
        Sample(.refreshPayouts, NoInput()),
        Sample(.registerDevice, RegisterDeviceInput(token: deviceTokenHex(Data(repeating: 0xAB, count: 32)), environment: "sandbox")),
        Sample(.unregisterDevice, DeviceTokenInput(token: String(repeating: "0f", count: 32))),
        Sample(.getSignOutProof, AuthSignOutProofInput(deviceToken: String(repeating: "ab", count: 32))),
        Sample(.getSignOutProof, AuthSignOutProofInput(deviceToken: nil)),
        Sample(.signOutWithProof, SignOutWithProofInput(proof: "sop_" + String(repeating: "1", count: 32) + "-" + String(repeating: "2", count: 64))),
        Sample(.sendAssistantMessage, AssistantSendInput(text: "What do I have today?")),
        Sample(.resolveAssistantAction, AssistantResolveInput(actionId: "act_1", decision: "confirm")),
        Sample(.clearAssistant, NoInput()),
        Sample(.listAssistantMessages, NoInput()),
        Sample(.search, FindSearchInput()),
        Sample(.search, FindSearchInput(what: ["group", "semi_private"], forPlayer: .player("ply_1"), matchLevel: true, q: "Fremont", maxPriceCents: 9000)),
        Sample(.search, FindSearchInput(forPlayer: .browse, matchLevel: false)),
        Sample(.search, FindSearchInput(audience: "kids")),
        Sample(.searchPeople, PlayersSearchInput(query: "")),
        Sample(.searchPeople, PlayersSearchInput(query: "", nearMiles: 20)),
        Sample(.searchPeople, PlayersSearchInput(query: "@dave", adultOnly: true, role: "hitter", level: "high", area: "San Jose")),
        Sample(.getPerson, PlayerProfileInput(userId: "usr_2")),
    ]

    struct ManifestField: Decodable, Sendable {
        let name: String
        let required: Bool
        let place: String

        enum Keys: String, CodingKey { case name, required, place = "in" }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            name = try c.decode(String.self, forKey: .name)
            required = try c.decode(Bool.self, forKey: .required)
            place = try c.decode(String.self, forKey: .place)
        }
    }

    struct ManifestEntry: Decodable, Sendable {
        let name: String
        let fields: [ManifestField]
    }

    static let manifest: [String: ManifestEntry] = {
        let url: URL
        if let override = ProcessInfo.processInfo.environment["VAMO_FIXTURES_DIR"] {
            url = URL(fileURLWithPath: override).appending(path: "V1/v1-operations.json")
        } else {
            url = Bundle.module.url(forResource: "V1", withExtension: nil)!.appending(path: "v1-operations.json")
        }
        let text = try! String(contentsOf: url, encoding: .utf8)
        var out: [String: ManifestEntry] = [:]
        for line in text.split(separator: "\n") {
            let entry = try! JSONDecoder().decode(ManifestEntry.self, from: Data(line.utf8))
            out[entry.name] = entry
        }
        return out
    }()

    @Test func everySampleFitsItsOperation() throws {
        for sample in Self.samples {
            let entry = try #require(Self.manifest[sample.command], "no manifest for \(sample.command)")
            let json = try #require(JSONSerialization.jsonObject(with: sample.encode()) as? [String: Any], "not an object: \(sample.command)")
            let sent = Set(json.keys)
            for field in entry.fields where field.place == "query" { #expect(!(json[field.name] is NSNull), "\(sample.command) loses the empty \(field.name): an address cannot carry it") }
            for key in sent {
                #expect(entry.fields.contains { $0.name == key }, "\(sample.command) sends unknown field \(key)")
            }
            for field in entry.fields where field.required {
                #expect(sent.contains(field.name), "\(sample.command) misses required field \(field.name)")
            }
        }
    }

    @Test func everySampleEncodes() throws {
        let dir = ProcessInfo.processInfo.environment["VAMO_INPUT_SAMPLES"].map { URL(fileURLWithPath: $0) }
        if let dir { try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true) }
        for (index, sample) in Self.samples.enumerated() {
            let data = try sample.encode()
            #expect(try JSONSerialization.jsonObject(with: data) is [String: Any], "\(sample.command)")
            if let dir { try data.write(to: dir.appending(path: "\(sample.command).\(index).json")) }
        }
    }

    @Test func markPaidSendsTheSeenSum() throws {
        func json(_ input: BookingMarkPaidInput) throws -> [String: Any] {
            try JSONSerialization.jsonObject(with: VamoJSON.encoder().encode(input)) as! [String: Any]
        }
        let shown = try json(BookingMarkPaidInput(bookingId: "bkg_1", method: "venmo", seenCents: 9000))
        #expect(shown["seenCents"] as? Int == 9000)
        let hidden = try json(BookingMarkPaidInput(bookingId: "bkg_1", method: "venmo"))
        #expect(hidden["seenCents"] == nil)
        #expect(!hidden.values.contains { $0 is NSNull })
    }

    @Test func markPaidAnswerWithoutSeenStillReads() throws {
        let result = try VamoJSON.decoder().decode(MarkPaidResult.self, from: Data("""
        {"message":"Marked as received."}
        """.utf8))
        #expect(result.message == "Marked as received.")
        #expect(result.booking == nil)
    }

    @Test func messageSendsOmitAbsentInputs() throws {        func json(_ input: SendMessageInput) throws -> [String: Any] {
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
            try VamoJSON.encoder().encode(edit).write(to: URL(fileURLWithPath: dir).appending(path: "updateEvent.cleared.json"))
        }
    }

    @Test func offeringCreateSendsPickedStudentAsForPlayerId() throws {
        var input = OfferingInput(kind: "private", title: "Private lesson", description: nil, discipline: nil, audience: "adults", capacity: 1, priceCents: 9000,
                                  methods: ["cash"], cardTiming: nil, acceptsCredits: false, levelSystem: nil, levelMin: nil, levelMax: nil, visibility: "public",
                                  courtId: nil, locationName: nil, locationNote: nil, startDate: "2027-01-05", startTime: "18:00", durationMinutes: 60, slotsPerDay: 1,
                                  repeatWeekdays: nil, repeatEveryWeeks: 1, endDate: nil)
        input.forPlayerId = "ply_1"
        let json = try JSONSerialization.jsonObject(with: VamoJSON.encoder().encode(input)) as! [String: Any]
        #expect(json["forPlayerId"] as? String == "ply_1")
        #expect(json["playerId"] == nil, "the server refuses playerId; only forPlayerId is sent")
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
        #expect(json.keys.count == 18)
        #expect(json["rateHittingCents"] is NSNull)
        #expect(json["privateMinutes"] as? Int == 60)
        #expect(json["groupCapacity"] == nil)
        if let dir = ProcessInfo.processInfo.environment["VAMO_INPUT_SAMPLES"] {
            try VamoJSON.encoder().encode(ProviderUpdateInput(settings)).write(to: URL(fileURLWithPath: dir).appending(path: "updateCoachSettings.0.json"))
        }
    }
}
