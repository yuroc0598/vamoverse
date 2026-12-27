import Foundation
import Testing
@testable import VamoKit

struct FixtureTests {
    struct Fixture: CustomTestStringConvertible, Sendable {
        let file: String
        let data: Data
        var command: String { file.split(separator: ".").prefix(2).joined(separator: ".") }
        var isError: Bool { file.contains(".error-") }
        var testDescription: String { file }
    }

    static let fixtures: [Fixture] = {
        let dir: URL
        if let override = ProcessInfo.processInfo.environment["VAMO_FIXTURES_DIR"] {
            dir = URL(fileURLWithPath: override)
        } else {
            dir = Bundle.module.url(forResource: "Fixtures", withExtension: nil)!
        }
        let files = (try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? []
        return files.filter { $0.hasSuffix(".json") }.sorted().map { Fixture(file: $0, data: try! Data(contentsOf: dir.appending(path: $0))) }
    }()

    static let decoders: [String: @Sendable (Data) throws -> Void] = [
        "account.me": { _ = try decode($0, as: Account?.self) },
        "notifications.list": { _ = try decode($0, as: NotificationsPage.self) },
        "sessions.view": { _ = try decode($0, as: SessionPage.self) },
        "series.get": { _ = try decode($0, as: SeriesView.self) },
        "bookings.mine": { _ = try decode($0, as: [MyBooking].self) },
        "bookings.get": { _ = try decode($0, as: BookingDetail.self) },
        "bookings.markSent": { _ = try decode($0, as: BookingDetail.self) },
        "events.markSent": { _ = try decode($0, as: RegistrationDetail.self) },
        "find.providers": { _ = try decode($0, as: [ProviderCard].self) },
        "find.sessions": { _ = try decode($0, as: [SessionView].self) },
        "schedule.public": { _ = try decode($0, as: PublicSchedule.self) },
        "packages.public": { _ = try decode($0, as: [CreditPackage].self) },
        "credits.mine": { _ = try decode($0, as: [PackagePurchase].self) },
        "coaches.mine": { _ = try decode($0, as: [MyCoach].self) },
        "messages.threads": { _ = try decode($0, as: [MessageThread].self) },
        "messages.read": { _ = try decode($0, as: Conversation.self) },
        "messages.members": { _ = try decode($0, as: GroupMembership.self) },
        "messages.reportGroup": { _ = try decode($0, as: Ignored.self) },
        "messages.setShowName": { _ = try decode($0, as: ShowNameResult.self) },
        "messages.leave": { _ = try decode($0, as: LeaveResult.self) },
        "messages.mute": { _ = try decode($0, as: ThreadMuteResult.self) },
        "messages.send": { _ = try decode($0, as: ChatMessage.self) },
        "messages.search": { _ = try decode($0, as: ChatSearchResult.self) },
        "connections.requests": { _ = try decode($0, as: ConnectionRequests.self) },
        "messages.contacts": { _ = try decode($0, as: ChatContacts.self) },
        "connections.accept": { _ = try decode($0, as: ConnectionAccepted.self) },
        "connections.decline": { _ = try decode($0, as: ConnectionDeclined.self) },
        "connections.block": { _ = try decode($0, as: Ignored.self) },
        "connections.report": { _ = try decode($0, as: Ignored.self) },
        "family.list": { _ = try decode($0, as: [Player].self) },
        "provider.settings": { _ = try decode($0, as: ProviderSettings.self) },
        "sessions.list": { _ = try decode($0, as: [SessionView].self) },
        "sessions.get": { _ = try decode($0, as: SessionView.self) },
        "sessions.roster": { _ = try decode($0, as: [RosterEntry].self) },
        "offerings.list": { _ = try decode($0, as: [Offering].self) },
        "coach.nav": { _ = try decode($0, as: CoachNav.self) },
        "calendar.days": { _ = try decode($0, as: CalendarDays.self) },
        "calendar.weeks": { _ = try decode($0, as: CalendarWeeks.self) },
        "offerings.tab": { _ = try decode($0, as: OfferingsTab.self) },
        "offerings.get": { _ = try decode($0, as: Offering.self) },
        "clients.list": { _ = try decode($0, as: [Client].self) },
        "clients.get": { _ = try decode($0, as: ClientDetail.self) },
        "clients.invites": { _ = try decode($0, as: [Invite].self) },
        "courts.list": { _ = try decode($0, as: [Court].self) },
        "money.summary": { _ = try decode($0, as: MoneySummary.self) },
        "plan.get": { _ = try decode($0, as: PlanInfo.self) },
        "credits.sold": { _ = try decode($0, as: [SoldPackage].self) },
        "packages.list": { _ = try decode($0, as: [OwnPackage].self) },
        "payments.mine": { _ = try decode($0, as: MyPayments.self) },
        "account.get": { _ = try decode($0, as: AccountDetails.self) },
        "assistant.history": { _ = try decode($0, as: AssistantHistory.self) },
        "certifications.list": { _ = try decode($0, as: [Certification].self) },
        "money.month": { _ = try decode($0, as: MoneyMonth.self) },
        "auth.start": { _ = try decode($0, as: AuthStart.self) },
        "todo.list": { _ = try decode($0, as: TodoList.self) },
        "me.get": { _ = try decode($0, as: MePage.self) },
        "auth.sendCode": { _ = try decode($0, as: PhoneCodeSent.self) },
        "auth.signIn": { _ = try decode($0, as: AuthSignedIn.self) },
        "bookings.create": { _ = try decode($0, as: BookingCreated.self) },
        "orders.quote": { _ = try decode($0, as: OrderQuote.self) },
        "orders.markSent": { _ = try decode($0, as: OrderSent.self) },
        "orders.markPaid": { _ = try decode($0, as: OrderSent.self) },
        "coach.setup": { _ = try decode($0, as: CoachSetup?.self) },
        "profile.tierOptions": { _ = try decode($0, as: TierOptions.self) },
        "events.newDefaults": { _ = try decode($0, as: EventNewDefaults.self) },
        "events.hosting": { _ = try decode($0, as: HostingList.self) },
        "events.get": { _ = try decode($0, as: EventDetail.self) },
        "events.view": { _ = try decode($0, as: EventPublic.self) },
        "events.schedule": { _ = try decode($0, as: [EventDaySlot].self) },
        "find.events": { _ = try decode($0, as: [EventCard].self) },
        "events.registrations": { _ = try decode($0, as: [RegistrationRow].self) },
        "events.registration": { _ = try decode($0, as: RegistrationDetail.self) },
        "events.mine": { _ = try decode($0, as: [MyRegistration].self) },
        "events.attendance": { _ = try decode($0, as: EventAttendance.self) },
        "events.moveTargets": { _ = try decode($0, as: MoveTargets.self) },
        "events.moveRegistration": { _ = try decode($0, as: MoveResult.self) },
        "events.registrationsCsv": { _ = try decode($0, as: CSVExport.self) },
        "calendar.feed": { _ = try decode($0, as: CalendarFeed.self) },
        "draws.view": { _ = try decode($0, as: DrawView.self) },
        "money.monthCsv": { _ = try decode($0, as: CSVExport.self) },
        "offerings.all": { _ = try decode($0, as: AllOfferings.self) },
        "invites.page": { _ = try decode($0, as: InvitePage.self) },
        "invites.text": { let sent = try decode($0, as: TextInvitesResult.self); #expect(sent.message == "Invite sent by text.") },
        "account.suggestUsername": { let s = try decode($0, as: SuggestedUsername.self); #expect(s.username.count >= 3) },
    ]

    @Test func accountCarriesUsernameAndTheFourTabs() throws {
        for who in ["coach", "hitter", "player", "parent"] {
            let account = try #require(try detail("account.me.\(who).json", Account?.self))
            #expect(account.username?.isEmpty == false)
            #expect(account.tabs?.map(\.key) == ["calendar", "chat", "find", "me"])
            let details = try detail("account.get.\(who).json", AccountDetails.self)
            #expect(details.username == account.username)
        }
    }

    @Test func meRowsForCoachAndHitter() throws {
        let coach = try detail("me.get.coach.json", MePage.self).groups.first { $0.key == "coaching" }?.rows.map(\.key) ?? []
        #expect(coach.prefix(2) == ["lessons", "students"])
        #expect(!coach.contains("bio") && !coach.contains("places") && !coach.contains("certifications"))
        let hitter = try detail("me.get.hitter.json", MePage.self).groups.first { $0.key == "coaching" }?.rows ?? []
        #expect(hitter.first?.key == "hitting")
        #expect(hitter.contains { $0.key == "students" && $0.title.hasPrefix("Players · ") })
    }

    @Test func aBadInviteNumberPointsAtItsRow() throws {
        let error = try #require(Self.apiError("invites.text.coach.error-invalid-phone.json"))
        #expect(error.detail("field") == "people.1.phone")
        #expect(error.message.contains("Bad Number"))
    }

    @Test func theMoneyRowIsTitledMoney() throws {
        for who in ["coach", "hitter", "player", "parent"] {
            let row = try detail("me.get.\(who).json", MePage.self).groups.flatMap(\.rows).first { $0.key == "money" }
            #expect(row?.title == "Money")
            #expect(row?.detail?.isEmpty == false)
        }
    }

    @Test func usernameErrorsCarryTheirReason() throws {
        for (file, reason) in [("account.update.player.error-username-taken.json", "username_taken"), ("account.update.player.error-username-reserved.json", "username_reserved")] {
            let error = try #require(Self.apiError(file))
            #expect(error.reason == reason)
            #expect(error.detail("field") == "username")
        }
    }

    @Test func theInviteLinkCarriesTheCodeIntoTheProviderPage() throws {
        let page = try detail("invites.page.coach.phone.json", InvitePage.self)
        guard case .provider(let slug, let invite?) = AppLink.parse(page.inviteUrl) else { Issue.record("not a provider link: \(page.inviteUrl)"); return }
        #expect(!slug.isEmpty && !invite.isEmpty)
        #expect(AppLink.provider(slug: slug, invite: invite).path == "/p/\(slug)?invite=\(invite)")
    }

    @Test func studentsAreTheBookedClientsWithRatings() throws {
        let booked = try detail("clients.list.coach.booked.json", [Client].self)
        let active = try detail("clients.list.coach.json", [Client].self)
        #expect(!booked.isEmpty && booked.count <= active.count + booked.filter { $0.status == "archived" }.count)
        #expect(booked.contains { $0.ratingText != nil })
    }

    @Test func aSignedInViewerSeesTheirOwnStateOnACoachsPage() throws {
        let guest = try detail("schedule.public.guest.coach.json", PublicSchedule.self).sessions
        #expect(guest.allSatisfy { $0.mine == nil })
        for who in ["player", "parent"] {
            let sessions = try detail("schedule.public.\(who).coach.json", PublicSchedule.self).sessions
            #expect(sessions.contains { $0.mine == "booked" })
            #expect(sessions.compactMap(\.mine).allSatisfy { ["booked", "invited", "waitlisted", "requested"].contains($0) })
        }
    }

    @Test func offeringsAllSplitsCurrentAndPast() throws {
        let lessons = try detail("offerings.all.coach.json", AllOfferings.self)
        #expect(!lessons.current.isEmpty)
        #expect(lessons.current.allSatisfy { $0.kind != "hitting" && !$0.priceText.isEmpty && !$0.cancelText.isEmpty })
        #expect((lessons.current + lessons.past).contains { $0.isEvent && ["camp", "match"].contains($0.kind) })
        #expect((lessons.current + lessons.past).allSatisfy { ["offering", "event"].contains($0.type) })
        let hitting = try detail("offerings.all.hitter.json", AllOfferings.self)
        #expect((hitting.current + hitting.past).allSatisfy { $0.kind == "hitting" && !$0.isEvent })
    }

    static func decode<T: Decodable>(_ data: Data, as type: T.Type) throws -> T {
        try APIClient.decode(data, status: 200, label: "fixture")
    }

    func detail<T: Decodable>(_ file: String, _ type: T.Type) throws -> T {
        try Self.decode(try #require(Self.fixtures.first { $0.file == file }, "missing \(file)").data, as: type)
    }

    static func apiError(_ file: String) -> APIError? {
        guard let fixture = fixtures.first(where: { $0.file == file }) else { return nil }
        do {
            let _: JSONValue = try APIClient.decode(fixture.data, status: 400, label: fixture.command)
            return nil
        } catch {
            return error
        }
    }

    @Test func zelleWithOnlyAContactDecodes() throws {
        let json = #"{"method":"zelle","payNow":true,"amountCents":3500,"amountText":"35.00","note":"Lesson","payeeName":"Alex","venmo":null,"zelle":{"qr":null,"contact":"alex@example.com"},"cash":false,"sent":null,"notReceivedAt":null,"canMarkSent":true,"sentLabel":"I’ve sent it by Zelle"}"#
        let how = try Self.decode(Data(json.utf8), as: HowToPay.self)
        #expect(how.zelle?.qr == nil && how.zelle?.contact == "alex@example.com")
    }

    @Test func thereAreFixturesForEveryModelledCommand() {
        #expect(Self.fixtures.count > 50)
        for command in Self.decoders.keys { #expect(Self.fixtures.contains { $0.command == command && !$0.isError }, "no fixture for \(command)") }
    }

    @Test(arguments: fixtures) func isAWellFormedPayload(_ fixture: Fixture) throws {
        let payload = try JSONDecoder().decode(JSONValue.self, from: fixture.data)
        if fixture.isError {
            guard case .object(let envelope) = payload else { Issue.record("\(fixture.file) is not an object"); return }
            #expect(Array(envelope.keys) == ["error"])
        }
        func walk(_ value: JSONValue, _ path: String) {
            switch value {
            case .string(let text) where text.range(of: #"^\d{4}-\d{2}-\d{2}(T|$)"#, options: .regularExpression) != nil:
                #expect(VamoJSON.parseDate(text) != nil, "\(fixture.file) \(path): \(text)")
            case .array(let items): for (i, item) in items.enumerated() { walk(item, "\(path)[\(i)]") }
            case .object(let object): for (key, item) in object { walk(item, "\(path).\(key)") }
            default: break
            }
        }
        walk(payload, "")
    }

    // The argument arrays are precomputed because Swift 6.0.3 on Linux crashes (signal 11 in swift-frontend,
    // ExpandPeerMacroRequest / FragileFunctionKindRequest) on a closure or key path inside @Test(arguments:).
    static let decodableFixtures: [Fixture] = fixtures.filter { decoders[$0.command] != nil && !$0.isError }
    static let errorFixtures: [Fixture] = fixtures.filter(\.isError)

    @Test(arguments: decodableFixtures)
    func decodesIntoTheModel(_ fixture: Fixture) throws {
        try Self.decoders[fixture.command]!(fixture.data)
    }

    @Test(arguments: errorFixtures)
    func errorFixturesBecomeAPIErrors(_ fixture: Fixture) {
        do {
            let _: JSONValue = try APIClient.decode(fixture.data, status: 400, label: fixture.command)
            Issue.record("expected an error")
        } catch {
            #expect(!error.code.isEmpty && !error.message.isEmpty && error.code != "internal")
        }
    }

    @Test func certificationsShowExpiredToTheCoachOnlyAndCurrentOnesPublicly() throws {
        let own = try #require(Self.fixtures.first { $0.file == "certifications.list.coach.json" })
        let list = try Self.decode(own.data, as: [Certification].self)
        #expect(list.contains(where: \.expired) && list.contains { !$0.expired })
        let page = try #require(Self.fixtures.first { $0.file == "schedule.public.guest.coach.json" })
        let shown = try #require(try Self.decode(page.data, as: PublicSchedule.self).provider.certifications)
        #expect(shown.count == list.filter { !$0.expired }.count)
    }

    @Test func theCoachLayoutComesFromTheServer() throws {
        func detail<T: Decodable>(_ file: String, _ type: T.Type) throws -> T {
            try Self.decode(try #require(Self.fixtures.first { $0.file == file }).data, as: type)
        }
        let nav = try detail("coach.nav.coach.json", CoachNav.self)
        #expect(nav.tabs.first?.key == "calendar" && nav.tabs.last?.key == "money" && nav.add.contains { $0.key == "lesson" })
        let hitter = try detail("coach.nav.hitter.json", CoachNav.self)
        #expect(hitter.tabs.contains { $0.key == "hitting" } && !hitter.tabs.contains { $0.key == "lessons" })
        let days = try detail("calendar.days.coach.json", CalendarDays.self)
        #expect(!days.days.isEmpty && days.days.allSatisfy { !$0.title.isEmpty && !$0.emptyText.isEmpty })
        let week = try detail("calendar.days.coach.week.json", CalendarDays.self)
        #expect(week.days.count == 7)
        let items = week.days.flatMap(\.items)
        #expect(items.allSatisfy { item in
            let l = item.link
            return [l.sessionId != nil, l.eventId != nil && l.dayId != nil, l.bookingId != nil, l.registrationId != nil].filter { $0 }.count == 1
        })
        #expect(items.allSatisfy { ["lesson", "group_lesson", "hitting", "camp", "tournament", "booking"].contains($0.kind) && !$0.kindLabel.isEmpty })
        let weeks = try detail("calendar.weeks.coach.json", CalendarWeeks.self)
        #expect(weeks.weeks.first?.title.hasPrefix("This week · ") == true)
        let tab = try detail("offerings.tab.coach.json", OfferingsTab.self)
        #expect(!tab.offerings.isEmpty && tab.upcoming.allSatisfy { !$0.items.isEmpty })
        #expect(Labels.shared.coachCalendar("free") == "Free" && Labels.shared.coachCalendar("byWeek") == "By week")
        let match = try detail("events.get.coach.match.json", EventDetail.self)
        #expect(match.options.compactMap(\.division).allSatisfy { ["Run the draw", "Finish the draw", "See the draw"].contains($0.drawLinkLabel ?? "") })
        let invited = try detail("bookings.get.parent.invited-methods.json", BookingDetail.self)
        let invite = try #require(invited.invite)
        #expect(invited.booking.status == "invited" && invite.payOptions.count > 1 && invite.preferredMethod.map { m in invite.payOptions.contains { $0.method == m } } == true)
        #expect(invite.cardAtBooking == nil && invited.confirmAll != nil && invite.payOptions.contains { $0.method == "card" && $0.cardTiming == "day_before" })
        #expect(Labels.shared.cardTiming("day_before") != "day_before")
        #expect(invite.payTitle == Labels.shared.inviteCopy("howPay", fallback: ""))
        let single = try detail("bookings.get.parent.invited-one-method.json", BookingDetail.self)
        #expect(single.invite?.payOptions.count == 1 && single.invite?.cardAtBooking == nil && single.confirmAll == nil)
        let nextInvite = try #require(try detail("bookings.get.parent.series-waiting.json", BookingDetail.self).seriesWaiting)
        #expect(nextInvite.text.hasSuffix(" waiting for you to confirm") && !nextInvite.nextBookingId.isEmpty && nextInvite.nextToken != nil)
        #expect(Labels.shared.inviteCopy("payAnotherWay", fallback: "") == "Pay another way")
        #expect(invited.invite?.seriesText?.contains(" lessons · ") == true)
        let fixRows = try detail("events.registrations.coach.json", [RegistrationRow].self)
        let outside: Set<String> = ["venmo", "zelle", "cash"]
        #expect(fixRows.contains { $0.markPaidMethods?.isEmpty == false })
        #expect(fixRows.allSatisfy { Set($0.markPaidMethods ?? []).isSubset(of: outside) })
        let owed = try detail("money.summary.coach.json", MoneySummary.self).owed
        #expect(owed.contains { $0.markPaidMethods == ["venmo"] }, "only the ways the lesson takes, no default cash")
        #expect(owed.allSatisfy { Set($0.markPaidMethods ?? []).isSubset(of: outside) })
        let rosterFix = try #require(try detail("sessions.roster.coach.paid-outside.json", [RosterEntry].self).compactMap(\.paidFix).first)
        #expect(rosterFix.target.bookingId != nil && rosterFix.current == "cash" && rosterFix.methods.contains("venmo") && !rosterFix.notPaidConfirm.isEmpty)
        #expect(try detail("clients.get.coach.paid-outside.json", ClientDetail.self).paid?.rows.contains { $0.fix != nil } == true)
        #expect(try detail("money.month.coach.paid-outside.json", MoneyMonth.self).rows.contains { $0.type == "paid_outside" && $0.fix != nil })
        #expect(try detail("events.registrations.coach.paid-outside.json", [RegistrationRow].self).contains { $0.paidFix?.target.registrationId != nil })
        let campFix = try #require(try detail("events.registrations.coach.paid-outside.json", [RegistrationRow].self).first { $0.paidFix != nil })
        let campEntry = RosterEntry(eventRegistration: campFix)
        #expect(campEntry.paidFix?.target.registrationId == campFix.registrationId && campEntry.markPaidMethods == campFix.markPaidMethods)
        #expect(try detail("bookings.changePaid.coach.json", PaidFixResult.self).message == "Changed to Venmo.")
        #expect(try detail("bookings.get.parent.json", BookingDetail.self).cancelConfirm?.hasPrefix("Cancel ") == true)
        #expect(try detail("events.view.parent.json", EventPublic.self).options.allSatisfy { $0.publicLine != nil })
        #expect(try detail("events.mine.parent.json", [MyRegistration].self).allSatisfy { $0.groupLine != nil && $0.statusText?.hasPrefix("Signed up") == true })
        #expect(try detail("events.view.parent.json", EventPublic.self).family.allSatisfy { ["pick", "signed_up", "hidden"].contains($0.attend ?? "") })
        #expect(Labels.shared.myCoaches("remove", ["coach": "Alex Rivera"], fallback: "") == "Remove Alex Rivera from your coaches")
        #expect(try detail("offerings.get.coach.json", Offering.self).upcoming?.contains { $0.statusLabel?.hasPrefix("Invited") == true } == true)
        #expect(try detail("events.get.coach.json", EventDetail.self).counts.text?.contains(" signed up") == true)
        let holidays = try #require(Self.fixtures.first { $0.file == "offerings.create.coach.error-holidays.json" })
        do { let _: JSONValue = try APIClient.decode(holidays.data, status: 409, label: "x"); Issue.record("expected an error") } catch {
            #expect(error.reason == "holidays" && error.choice("skip") != nil && error.choice("keep") != nil)
        }
        #expect(try detail("events.registration.parent.moved-from.json", RegistrationDetail.self).claimState?.text.isEmpty == false)
        let toPay = try detail("payments.toPay.parent.json", ToPay.self)
        #expect(toPay.title.hasPrefix("To pay · ") && toPay.count == toPay.items.count && toPay.items.allSatisfy { AppLink.parse($0.link) != .home })
        #expect(try detail("bookings.get.parent.json", BookingDetail.self).priceText?.hasPrefix("$") == true)
        let comingUp = try #require(try detail("clients.get.coach.json", ClientDetail.self).comingUp)
        #expect(comingUp.title.hasPrefix("Coming up · ") && comingUp.rows.allSatisfy { !$0.sessionId.isEmpty && !$0.whenText.isEmpty })
        #expect(try detail("offerings.get.coach.json", Offering.self).gaps.map { $0.allSatisfy { $0.text.contains(" · ") } } == true)
        #expect(try detail("sessions.roster.coach.json", [RosterEntry].self).allSatisfy { $0.removeConfirm?.hasPrefix("Remove ") ?? true })
        #expect(try detail("events.registrations.coach.json", [RegistrationRow].self).contains { $0.freedText?.contains("gets the spot") == true })
        #expect(try detail("money.summary.coach.json", MoneySummary.self).owedEvents?.allSatisfy { $0.methodText != nil } == true)
        let camp = try detail("events.get.coach.json", EventDetail.self)
        #expect(camp.options.contains { $0.groupCapacity == nil } && camp.options.contains { $0.groupCapacity == 1 && $0.capacity == 1 })
        let settings = try detail("provider.settings.coach.json", ProviderSettings.self)
        #expect(settings.defaultStart?.time.count == 5 && settings.defaultStart?.date.count == 10)
        #expect(week.days.allSatisfy { day in (day.addStart != nil) == (day.canAdd == true) && (day.canAdd != true || day.date >= week.today) })
        #expect(week.days.compactMap(\.addStart).allSatisfy { $0.time.count == 5 })
        let signups = try detail("events.registrations.coach.json", [RegistrationRow].self)
        let waiting = try #require(signups.first { $0.actions.admit == true })
        #expect(waiting.admitLabel?.hasPrefix("Admit ") == true && waiting.admitConfirm?.contains("Admit ") == true)
        #expect(signups.filter { $0.actions.admit != true }.allSatisfy { $0.admitLabel == nil })
        let student = try detail("clients.get.coach.json", ClientDetail.self)
        #expect(!student.playerName.isEmpty && student.threadTarget?.playerId == student.playerId && student.notPaid?.text.hasSuffix(" not paid") != false)
        #expect(student.lastSessionAt == Date(timeIntervalSince1970: 1_796_083_200))
        let roster = try detail("sessions.roster.coach.json", [RosterEntry].self)
        #expect(roster.contains { $0.markPaidConfirm?.hasSuffix("How did they pay?") == true && $0.paymentText?.hasSuffix(" not paid") == true })
        #expect(Labels.shared.offeringRepeat("biweekly") == "Every 2 weeks" && Labels.shared.offeringCopy("onlyForStudent", ["name": "Sarah Patel"]) == "Only Sarah Patel can see this lesson")
        let created = try detail("offerings.create.coach.student.json", OfferingSaved.self)
        #expect(created.sessionId != nil && created.booking?.status == "invited")
    }

    @Test func owedRowsAndTheRosterCarryTheServersReminderState() throws {
        let money = try #require(Self.fixtures.first { $0.file == "money.summary.coach.json" })
        let summary = try Self.decode(money.data, as: MoneySummary.self)
        let owed = summary.owed
        #expect(owed.contains { $0.remindedText?.hasPrefix("Reminded ") == true })
        #expect(!owed.isEmpty && owed.allSatisfy { $0.canRemind != nil && $0.remindersSent != nil })
        let amount = try #require(summary.notPaidTitle.components(separatedBy: "Not paid yet · ").last)
        #expect(summary.notPaidPlayers > 0 && summary.notPaidTitle.hasPrefix("Not paid yet · $"))
        #expect(summary.notPaidTodo?.hasPrefix("\(summary.notPaidPlayers) player") == true && summary.notPaidTodo?.hasSuffix(" · \(amount)") == true)
        #expect(VamoFormat.notPaid(18000) == "$180 not paid" && Labels.shared.rosterPayment("due") == "Not paid")
        let me = try #require(Self.fixtures.first { $0.file == "account.me.coach.json" })
        #expect(try #require(try Self.decode(me.data, as: Account?.self)).phoneText == "(415) 555-0101")
        #expect(Labels.shared.eventNoun("match") == "tournament" && Labels.shared.eventOptionNoun("camp") == "group" && Labels.shared.offeringNoun("hitting") == "paid hitting session")
        let roster = try #require(Self.fixtures.first { $0.file == "sessions.roster.coach.json" })
        #expect(try Self.decode(roster.data, as: [RosterEntry].self).allSatisfy { $0.actions != nil && $0.owedCents != nil })
    }

    @Test func toDoCardsAndTheMePageComeFromTheServer() throws {
        func load<T: Decodable>(_ file: String, as type: T.Type) throws -> T {
            try Self.decode(try #require(Self.fixtures.first { $0.file == file }).data, as: type)
        }
        let todo = try load("todo.list.coach.json", as: TodoList.self)
        #expect(todo.badge == todo.cards.filter(\.badge).count)
        #expect(todo.cards.flatMap(\.actions).contains { $0.command != nil && $0.input != nil && $0.path == nil })
        #expect(todo.cards.flatMap(\.actions).allSatisfy { ($0.command == nil) != ($0.path == nil) })
        let me = try load("me.get.parent.json", as: MePage.self)
        #expect(me.groups.map(\.key).first == "you" && me.groups.contains { $0.key == "settings" })
        #expect(me.groups.flatMap(\.rows).contains { $0.action == "signOut" })
    }

    @Test func oneOrderForSeveralKidsComesFromTheServer() throws {
        func load<T: Decodable>(_ file: String, as type: T.Type) throws -> T {
            try Self.decode(try #require(Self.fixtures.first { $0.file == file }).data, as: type)
        }
        let quote = try load("orders.quote.parent.two-kids.json", as: OrderQuote.self)
        #expect(quote.lines.count == 2 && quote.feeText != nil && quote.totalCents > 0)
        let created = try load("bookings.create.parent.two-kids.json", as: BookingCreated.self)
        #expect(created.bookings.count == 2 && created.order?.playersText == quote.playersText)
        let detail = try load("bookings.get.parent.order.json", as: BookingDetail.self)
        #expect(detail.order?.id == created.order?.id)
        let money = try load("money.summary.coach.order-claim.json", as: MoneySummary.self)
        #expect(money.claims?.rows.contains { $0.orderId != nil } == true)
        let started = try load("auth.start.guest.has-password.json", as: AuthStart.self)
        #expect(started.step == "password" && started.code == nil)
        #expect(try load("coach.setup.coach.json", as: CoachSetup?.self) == nil)
    }

    @Test func aHalfSetUpAccountIsSentToSetup() throws {
        let me = try #require(Self.fixtures.first { $0.file == "account.me.newbie.json" })
        let newbie = try #require(try Self.decode(me.data, as: Account?.self))
        #expect(newbie.next == "setup" && !newbie.onboarded)
        let player = try #require(Self.fixtures.first { $0.file == "account.me.player.json" })
        #expect(try Self.decode(player.data, as: Account?.self)?.next == "done")
    }

    @Test func cardFeeOnTopOfThePrice() throws {
        let mine = try Self.decode(try #require(Self.fixtures.first { $0.file == "payments.mine.player.json" }).data, as: MyPayments.self)
        let paid = try #require(mine.payments.first { $0.processingFeeCents > 0 })
        #expect(paid.totalCents == paid.amountCents + paid.processingFeeCents)
        let packages = try Self.decode(try #require(Self.fixtures.first { $0.file == "packages.public.guest.coach.json" }).data, as: [CreditPackage].self)
        #expect(packages.allSatisfy { $0.totalCents == $0.priceCents + $0.processingFeeCents && $0.processingFeeCents > 0 })
        let registration = try Self.decode(try #require(Self.fixtures.first { $0.file == "events.registration.parent.how-to-pay.json" }).data, as: RegistrationDetail.self)
        let quote = try #require(registration.payByCard)
        #expect(quote.totalCents == quote.amountCents + quote.processingFeeCents && quote.processingFeeCents > 0)
        let month = try Self.decode(try #require(Self.fixtures.first { $0.file == "money.month.coach.json" }).data, as: MoneyMonth.self)
        #expect(month.processingFeesCents > 0 && month.processingFeesCents == month.rows.map(\.processingFeeCents).reduce(0, +))
        #expect(Labels.shared.feeLine(151) == "+ $1.51 card fee")
    }

    @Test func howToPayAndSentClaimsComeFromTheServer() throws {
        func detail<T: Decodable>(_ file: String, _ type: T.Type) throws -> T {
            try Self.decode(try #require(Self.fixtures.first { $0.file == file }, "\(file)").data, as: type)
        }
        let venmo = try #require(try detail("bookings.get.parent.how-to-pay.json", BookingDetail.self).howToPay)
        #expect(venmo.method == "venmo" && venmo.venmo != nil && venmo.zelle != nil && venmo.cash && venmo.canMarkSent && venmo.sent == nil)
        let cardFirst = try detail("bookings.get.player.how-to-pay-card-first.json", BookingDetail.self)
        #expect(cardFirst.howToPay?.method == nil && cardFirst.howToPay != nil && cardFirst.payByCard != nil)
        let cash = try #require(try detail("events.registration.parent.cash-only.json", RegistrationDetail.self).howToPay)
        #expect(cash.cash && !cash.canMarkSent && cash.venmo == nil && cash.zelle == nil)
        #expect(try detail("bookings.markSent.parent.json", BookingDetail.self).howToPay?.sent != nil)
        #expect(try detail("events.markSent.parent.json", RegistrationDetail.self).howToPay?.sent != nil)
        #expect(try detail("bookings.get.parent.not-received.json", BookingDetail.self).howToPay?.showNotReceived == true)
        #expect(try detail("events.registration.parent.not-received.json", RegistrationDetail.self).howToPay?.showNotReceived == true)
        let roster = try detail("sessions.roster.coach.sent-claim.json", [RosterEntry].self)
        #expect(roster.contains { $0.sentClaim != nil })
        let signups = try detail("events.registrations.coach.sent-claim.json", [RegistrationRow].self)
        #expect(signups.contains { $0.sentClaim != nil })
        let money = try detail("money.summary.coach.sent-claim.json", MoneySummary.self)
        #expect(money.claims?.title.hasPrefix("To confirm · ") == true && money.claims?.rows.contains { $0.text.hasPrefix("Says they sent") && $0.markPaidConfirm != nil } == true)
        let claim = try #require(roster.compactMap(\.sentClaim).first)
        let text = VamoFormat.sentClaim(claim, timeZone: "America/Los_Angeles")
        #expect(text.hasPrefix("Says they sent \(VamoFormat.money(claim.amountCents)) by \(Labels.shared.payMethod(claim.method)) · ") && !text.contains("{"))
        #expect(try detail("bookings.markSent.parent.json", BookingDetail.self).howToPay?.sent?.amountCents == 3500)
        let eventClaim = try detail("money.summary.coach.event-claim.json", MoneySummary.self)
        #expect(eventClaim.claims?.rows.contains { $0.registrationId != nil && $0.markPaidConfirm != nil } == true)
        #expect(eventClaim.owedEvents?.contains { row in row.sentClaim.map { $0.amountCents >= row.amountCents } ?? false } != true)
        #expect(VamoFormat.qrLabel(coach: "Alex Rivera", method: "zelle") == "Alex Rivera’s Zelle QR code")
        let terms = try #require(try detail("events.markSent.parent.json", RegistrationDetail.self).cancelTerms)
        #expect(terms.claimBackCents == 27000 && terms.summary.contains("$270"))
        #expect(try detail("bookings.get.parent.json", BookingDetail.self).cancelTerms?.claimBackCents == 0)
        #expect(Labels.shared.paymentLabel("paid_external", method: "venmo") == "Paid · Venmo")
        #expect(Labels.shared.paymentLabel("paid_external", method: "card") == Labels.shared.rosterPayment("paid_external"))
        #expect(Labels.shared.paymentLabel("paid_external", method: nil) == Labels.shared.rosterPayment("paid_external"))
    }

    @Test func switchingCancelsAndSignsUpAgainAtTheFullPrice() throws {
        func detail<T: Decodable>(_ file: String, _ type: T.Type) throws -> T {
            try Self.decode(try #require(Self.fixtures.first { $0.file == file }, "\(file)").data, as: type)
        }
        let targets = try detail("events.moveTargets.coach.refund.json", MoveTargets.self).targets
        let whole = try #require(targets.first { $0.allowed })
        #expect(whole.refundChoice && whole.refundOptions?.none == "No refund" && whole.refundOptions?.policy == nil && whole.confirm.contains("$375"))
        let fifty = try #require(try detail("events.moveTargets.coach.policy.json", MoveTargets.self).targets.first { $0.refundOptions != nil })
        #expect(fifty.refundOptions?.policy?.hasPrefix("Per policy") == true && fifty.refundOptions?.full.hasPrefix("Full refund") == true)
        #expect(targets.contains { !$0.allowed && $0.reason == "same_option" && $0.message != nil })
        let moved = try detail("events.moveRegistration.coach.json", MoveResult.self)
        #expect(!moved.summary.isEmpty && moved.registration.status == "confirmed" && moved.registration.payMethod == "venmo")
        let from = try #require(try detail("events.registration.parent.moved-from.json", RegistrationDetail.self).movedTo)
        #expect(Labels.shared.event("movedTo", ["option": from.optionLabel]) == "Moved to Whole week")
        let fresh = try detail("events.registration.parent.moved.json", RegistrationDetail.self)
        #expect(fresh.registration.id == from.registrationId && fresh.howToPay?.method == "venmo" && fresh.howToPay?.sent == nil && fresh.payByCard != nil)
    }

    @Test func cancelPreviewsAndDirectRefundsComeFromTheServer() throws {
        func detail<T: Decodable>(_ file: String, _ type: T.Type) throws -> T {
            try Self.decode(try #require(Self.fixtures.first { $0.file == file }, "\(file)").data, as: type)
        }
        let day = try detail("events.cancelDayPreview.coach.json", EventCancelled.self)
        #expect(!day.summary.isEmpty && !day.summary.hasPrefix("Day cancelled"))
        #expect(day.directRefunds.allSatisfy { $0.amountCents > 0 && ["venmo", "zelle", "cash"].contains($0.method) })
        let event = try detail("events.cancelPreview.coach.json", EventCancelled.self)
        #expect(!event.summary.isEmpty && !event.summary.hasPrefix("Event cancelled"))
        let money = try detail("money.summary.coach.to-refund.json", MoneySummary.self)
        #expect(money.toRefund.allSatisfy { $0.amountCents > 0 && ($0.bookingId != nil) != ($0.registrationId != nil) && $0.confirm.hasPrefix("Did you send ") })
        let check = try #require(try detail("money.summary.coach.claim-check.json", MoneySummary.self).claimChecks?.rows.first)
        #expect(check.text.hasPrefix("Did you get ") && !check.yesLabel.isEmpty && (check.bookingId != nil) != (check.registrationId != nil))
        #expect(VamoFormat.paidLine(paidCents: 38651, refundedCents: 7730) == "Paid $386.51 · $77.30 refunded" && VamoFormat.paidLine(paidCents: 0, refundedCents: 0) == nil)
        #expect(try detail("events.refundSent.coach.json", RefundSentResult.self).sent)
        let family = try detail("events.registration.parent.refund-sent.json", RegistrationDetail.self)
        let sent = try #require(family.refundSent)
        #expect(family.refundDirect == nil && sent.text.hasPrefix("Alex Rivera sent your \(VamoFormat.money(sent.amountCents)) back by "))
        #expect(try detail("money.summary.coach.claim-check.json", MoneySummary.self).claimChecks?.rows.isEmpty == false)
        #expect(try detail("money.claimAnswer.coach.json", ClaimAnswered.self).message.isEmpty == false)
        #expect(try detail("money.summary.coach.json", MoneySummary.self).feeLabel?.hasPrefix("Vamoverse fee") == true)
        let direct = RefundDirect(amountCents: 18000, method: "venmo", payeeName: "Alex Rivera", confirm: "Did you send Mia Kim $180 by Venmo?")
        #expect(VamoFormat.refundDirect(direct) == "send $180 back by Venmo" && VamoFormat.askBack(direct) == "Ask Alex Rivera for $180 back.")
        let cancelled = try detail("events.get.coach.cancelled.json", EventDetail.self)
        #expect(cancelled.event.status == "cancelled" && cancelled.event.startDate == nil && cancelled.event.endDate == nil)
        let closed = try #require(try detail("events.registrations.coach.cancelled.json", [RegistrationRow].self).first { $0.refundDirect != nil })
        #expect(closed.closed && closed.refundDirect?.method == "cash" && closed.refundDirect?.amountCents == 10000)
    }

    @Test func sessionActionsAndPriceLimit() throws {
        let coach = try Self.decode(try #require(Self.fixtures.first { $0.file == "sessions.get.coach.json" }).data, as: SessionView.self)
        #expect(coach.actions != nil && coach.ended != nil && coach.started != nil)
        #expect(coach.bookedCount == 2)
        let coachFile = try #require(Self.fixtures.first { $0.file == "sessions.get.coach.json" })
        let raw = try #require(String(data: coachFile.data, encoding: .utf8))
        let offered = try Self.decode(Data(raw.replacingOccurrences(of: "\"invitedCount\": 0", with: "\"invitedCount\": 0,\n  \"offeredCount\": 1").utf8), as: SessionView.self)
        #expect(offered.offeredCount == 1 && offered.bookedCount == 1)
        let tooHigh = try #require(Self.fixtures.first { $0.file == "sessions.update.coach.error-price-too-high.json" })
        do { let _: JSONValue = try APIClient.decode(tooHigh.data, status: 400, label: "x"); Issue.record("expected an error") } catch {
            #expect(error.reason == "price_too_high" && error.detail("field") == "priceCents" && error.detailNumber("maxCents") == 100000)
        }
    }

    @Test func payHowComesFromTheServer() throws {
        let alex = try Self.decode(try #require(Self.fixtures.first { $0.file == "provider.settings.coach.json" }).data, as: ProviderSettings.self).payHow
        #expect(alex.venmoHandle != nil && alex.venmoQr != nil && alex.zelleQr != nil && alex.methodChoices.map(\.value) == ["card", "venmo", "zelle", "cash"])
        _ = try Self.decode(try #require(Self.fixtures.first { $0.file == "payHow.update.hitter.json" }).data, as: PayHow.self)
        let saved = try Self.decode(try #require(Self.fixtures.first { $0.file == "payHow.uploadQr.hitter.json" }).data, as: PayHow.self)
        #expect(saved.zelleQr != nil && saved.methodChoices.first { $0.value == "zelle" }?.allowed == true)
        let notFound = try #require(Self.fixtures.first { $0.file == "payHow.uploadQr.hitter.error-qr-not-found.json" })
        let serverWords: String? = {
            guard case .object(let top) = try? Self.decode(notFound.data, as: JSONValue.self),
                  case .object(let err) = top["error"], case .string(let msg) = err["message"] else { return nil }
                return msg
        }()
        #expect(serverWords != nil && Labels.shared.errorReason("qr_not_found") == serverWords)
        #expect(Labels.shared.payHow("qrSaved") != "qrSaved")
        for (file, reason) in [("payHow.update.hitter.error-venmo-handle-invalid.json", "venmo_handle_invalid"), ("payHow.uploadQr.hitter.error-qr-not-found.json", "qr_not_found")] {
            let fixture = try #require(Self.fixtures.first { $0.file == file })
            do { let _: JSONValue = try APIClient.decode(fixture.data, status: 400, label: file); Issue.record("expected an error") } catch {
                #expect(error.reason == reason, "\(file)")
            }
        }
        #expect(Labels.shared.payHow("title") == "How you get paid")
    }

    @Test func levelsComeFromTheServer() throws {
        let lee = try #require(Self.fixtures.first { $0.file == "account.me.lee.json" })
        #expect(try Self.decode(lee.data, as: Account?.self)?.mustSetLevel == true)
        let adult = try #require(Self.fixtures.first { $0.file == "profile.tierOptions.guest.adult.json" })
        let junior = try #require(Self.fixtures.first { $0.file == "profile.tierOptions.guest.junior.json" })
        let adultTiers = try Self.decode(adult.data, as: TierOptions.self).tiers
        let juniorTiers = try Self.decode(junior.data, as: TierOptions.self).tiers
        #expect(!adultTiers.contains(where: \.juniorsOnly) && juniorTiers.contains(where: \.juniorsOnly))
        let page = try #require(Self.fixtures.first { $0.file == "sessions.view.parent.json" })
        let family = try Self.decode(page.data, as: SessionPage.self).family
        #expect(family.contains { $0.needsRatingOrTier == true } && family.allSatisfy { $0.eligibility != nil })
        let refused = try #require(Self.fixtures.first { $0.file == "bookings.create.parent.error-rating-or-tier-missing.json" })
        do { let _: JSONValue = try APIClient.decode(refused.data, status: 403, label: "x"); Issue.record("expected an error") } catch {
            #expect(error.reason == "rating_or_tier_missing" && error.detail("playerId") != nil)
        }
    }

    @Test func coHostsGetNoMoneyActionsAndHostsSeeNoPhotos() throws {
        let coach = try Self.decode(try #require(Self.fixtures.first { $0.file == "events.registrations.coach.json" }).data, as: [RegistrationRow].self)
        let cohost = try Self.decode(try #require(Self.fixtures.first { $0.file == "events.registrations.hitter.json" }).data, as: [RegistrationRow].self)
        #expect(coach.contains { $0.noPhotos })
        #expect(cohost.allSatisfy { !$0.actions.markPaid && !$0.actions.waive && !$0.actions.remove && !$0.actions.remind })
        let attendance = try Self.decode(try #require(Self.fixtures.first { $0.file == "events.attendance.coach.json" }).data, as: EventAttendance.self)
        #expect(attendance.rows.contains { $0.noPhotos })
    }

    @Test func drawsAndNextMatchDecode() throws {
        let draw = try Self.decode(try #require(Self.fixtures.first { $0.file == "draws.view.guest.json" }).data, as: DrawView.self)
        #expect(draw.status == "published" && !draw.rounds.isEmpty && !draw.permissions.canRunDraw)
        #expect(draw.rounds.flatMap(\.matches).contains { $0.scoreLabel != nil })
        let host = try Self.decode(try #require(Self.fixtures.first { $0.file == "draws.view.coach.json" }).data, as: DrawView.self)
        #expect(host.permissions.canScore)
        let mine = try Self.decode(try #require(Self.fixtures.first { $0.file == "events.mine.parent.json" }).data, as: [MyRegistration].self)
        #expect(mine.contains { $0.nextMatch != nil })
        let view = try Self.decode(try #require(Self.fixtures.first { $0.file == "events.view.parent.match.json" }).data, as: EventPublic.self)
        #expect(view.options.allSatisfy { $0.division != nil })
    }

    @Test func theMonthsRowsAddUpToItsTotals() throws {
        for file in ["money.month.coach.json", "money.month.coach.previous.json"] {
            let fixture = try #require(Self.fixtures.first { $0.file == file })
            let m = try Self.decode(fixture.data, as: MoneyMonth.self)
            #expect(m.firstMonth <= m.month)
            let counted = m.rows.filter { $0.type == "payment" || $0.type == "refund" }
            #expect(counted.reduce(0) { $0 + $1.netCents } == m.netCents, "\(file)")
        }
    }

    @Test func signedOutAccountIsNil() throws {
        let guest = try #require(Self.fixtures.first { $0.file == "account.me.guest.json" })
        #expect(try Self.decode(guest.data, as: Account?.self) == nil)
        let player = try #require(Self.fixtures.first { $0.file == "account.me.player.json" })
        let account = try #require(try Self.decode(player.data, as: Account?.self))
        #expect(account.firstName == "Maya" && !account.isProvider && account.onboarded)
        let coach = try #require(Self.fixtures.first { $0.file == "account.me.coach.json" })
        #expect(try Self.decode(coach.data, as: Account?.self)?.isProvider == true)
    }
}
