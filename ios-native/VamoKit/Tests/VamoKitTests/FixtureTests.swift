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
        "bookings.mine": { _ = try decode($0, as: [MyBooking].self) },
        "bookings.get": { _ = try decode($0, as: BookingDetail.self) },
        "bookings.markSent": { _ = try decode($0, as: BookingDetail.self) },
        "bookings.notReceived": { _ = try decode($0, as: Booking.self) },
        "events.markSent": { _ = try decode($0, as: RegistrationDetail.self) },
        "events.notReceived": { _ = try decode($0, as: RegistrationView.self) },
        "find.providers": { _ = try decode($0, as: [ProviderCard].self) },
        "find.sessions": { _ = try decode($0, as: [SessionView].self) },
        "schedule.public": { _ = try decode($0, as: PublicSchedule.self) },
        "packages.public": { _ = try decode($0, as: [CreditPackage].self) },
        "credits.mine": { _ = try decode($0, as: [PackagePurchase].self) },
        "coaches.mine": { _ = try decode($0, as: [MyCoach].self) },
        "messages.threads": { _ = try decode($0, as: [MessageThread].self) },
        "messages.read": { _ = try decode($0, as: Conversation.self) },
        "family.list": { _ = try decode($0, as: [Player].self) },
        "provider.settings": { _ = try decode($0, as: ProviderSettings.self) },
        "sessions.list": { _ = try decode($0, as: [SessionView].self) },
        "sessions.get": { _ = try decode($0, as: SessionView.self) },
        "sessions.roster": { _ = try decode($0, as: [RosterEntry].self) },
        "offerings.list": { _ = try decode($0, as: [Offering].self) },
        "offerings.get": { _ = try decode($0, as: Offering.self) },
        "clients.list": { _ = try decode($0, as: [Client].self) },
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
        "account.sendPhoneCode": { _ = try decode($0, as: PhoneCodeSent.self) },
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
    ]

    static func decode<T: Decodable>(_ data: Data, as type: T.Type) throws -> T {
        try APIClient.decode(data, status: 200, label: "fixture")
    }

    @Test func thereAreFixturesForEveryModelledCommand() {
        #expect(Self.fixtures.count > 50)
        for command in Self.decoders.keys { #expect(Self.fixtures.contains { $0.command == command && !$0.isError }, "no fixture for \(command)") }
    }

    @Test(arguments: fixtures) func isAWellFormedEnvelope(_ fixture: Fixture) throws {
        let envelope = try JSONDecoder().decode([String: JSONValue].self, from: fixture.data)
        #expect(Array(envelope.keys) == [fixture.isError ? "error" : "data"])
        func walk(_ value: JSONValue, _ path: String) {
            switch value {
            case .string(let text) where text.range(of: #"^\d{4}-\d{2}-\d{2}(T|$)"#, options: .regularExpression) != nil:
                #expect(VamoJSON.parseDate(text) != nil, "\(fixture.file) \(path): \(text)")
            case .array(let items): for (i, item) in items.enumerated() { walk(item, "\(path)[\(i)]") }
            case .object(let object): for (key, item) in object { walk(item, "\(path).\(key)") }
            default: break
            }
        }
        walk(.object(envelope), "")
    }

    @Test(arguments: fixtures.filter { decoders[$0.command] != nil && !$0.isError })
    func decodesIntoTheModel(_ fixture: Fixture) throws {
        try Self.decoders[fixture.command]!(fixture.data)
    }

    @Test(arguments: fixtures.filter(\.isError))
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

    @Test func owedRowsAndTheRosterCarryTheServersReminderState() throws {
        let money = try #require(Self.fixtures.first { $0.file == "money.summary.coach.json" })
        let owed = try Self.decode(money.data, as: MoneySummary.self).owed
        #expect(!owed.isEmpty && owed.allSatisfy { $0.canRemind != nil && $0.remindersSent != nil })
        let roster = try #require(Self.fixtures.first { $0.file == "sessions.roster.coach.json" })
        #expect(try Self.decode(roster.data, as: [RosterEntry].self).allSatisfy { $0.actions != nil && $0.owedCents != nil })
    }

    @Test func anUnverifiedAccountIsGatedAndItsErrorsCarryReasons() throws {
        let me = try #require(Self.fixtures.first { $0.file == "account.me.newbie.json" })
        let newbie = try #require(try Self.decode(me.data, as: Account?.self))
        #expect(newbie.mustVerifyPhone && newbie.askTexts == true)
        let player = try #require(Self.fixtures.first { $0.file == "account.me.player.json" })
        #expect(try Self.decode(player.data, as: Account?.self)?.mustVerifyPhone == false)
        for (file, reason) in [("account.verifyPhone.newbie.error-code-wrong.json", "code_wrong"), ("bookings.create.newbie.error-phone-not-verified.json", "phone_not_verified")] {
            let fixture = try #require(Self.fixtures.first { $0.file == file })
            do { let _: JSONValue = try APIClient.decode(fixture.data, status: 403, label: file); Issue.record("expected an error") } catch {
                #expect(error.reason == reason, "\(file)")
            }
        }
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
        #expect(Labels.shared.feeLine(151) == "+ $1.51 processing fee")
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
        #expect(roster.contains { $0.sentClaim != nil && $0.actions?.notReceived == true })
        let signups = try detail("events.registrations.coach.sent-claim.json", [RegistrationRow].self)
        #expect(signups.contains { $0.sentClaim != nil && $0.actions.notReceived })
        let money = try detail("money.summary.coach.sent-claim.json", MoneySummary.self)
        #expect(money.owed.contains { $0.sentClaim != nil })
        let refused = try #require(Self.fixtures.first { $0.file == "bookings.notReceived.coach.error-not-marked-sent.json" })
        do { let _: JSONValue = try APIClient.decode(refused.data, status: 400, label: "x"); Issue.record("expected an error") } catch {
            #expect(error.reason == "not_marked_sent")
        }
        let claim = try #require(roster.compactMap(\.sentClaim).first)
        let text = VamoFormat.sentClaim(claim, timeZone: "America/Los_Angeles")
        #expect(text.hasPrefix("Says they paid \(VamoFormat.money(claim.amountCents)) by \(Labels.shared.payMethod(claim.method)) · ") && !text.contains("{"))
        #expect(Labels.shared.pay("notReceivedButton") == "Not received")
        #expect(try detail("bookings.markSent.parent.json", BookingDetail.self).howToPay?.sent?.amountCents == 3500)
        #expect(money.owed.allSatisfy { $0.actions.notReceived == ($0.sentClaim != nil) })
        let eventClaim = try detail("money.summary.coach.event-claim.json", MoneySummary.self)
        #expect(eventClaim.owedEvents?.contains { $0.sentClaim != nil && $0.actions.notReceived } == true)
        #expect(VamoFormat.qrLabel(coach: "Alex Rivera", method: "zelle") == "Alex Rivera’s Zelle QR code")
        let terms = try #require(try detail("events.markSent.parent.json", RegistrationDetail.self).cancelTerms)
        #expect(terms.claimBackCents == 27000 && terms.summary.hasPrefix("You said you sent $270."))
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
        #expect(!moved.summary.isEmpty && moved.registration.status == "confirmed" && moved.registration.payMethod == nil)
        let from = try #require(try detail("events.registration.parent.moved-from.json", RegistrationDetail.self).movedTo)
        #expect(Labels.shared.event("movedTo", ["option": from.optionLabel]) == "Moved to Whole week")
        let fresh = try detail("events.registration.parent.moved.json", RegistrationDetail.self)
        #expect(fresh.registration.id == from.registrationId && fresh.howToPay?.method == nil && fresh.howToPay?.sent == nil && fresh.payByCard != nil)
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
        let item = try #require(money.toRefund.first)
        #expect(item.amountCents > 0 && (item.bookingId != nil) != (item.registrationId != nil) && item.confirm.hasPrefix("Did you send "))
        #expect(VamoFormat.paidLine(paidCents: 38651, refundedCents: 7730) == "Paid $386.51 · $77.30 refunded" && VamoFormat.paidLine(paidCents: 0, refundedCents: 0) == nil)
        #expect(try detail("events.refundSent.coach.json", RefundSentResult.self).sent)
        let family = try detail("events.registration.parent.refund-sent.json", RegistrationDetail.self)
        let sent = try #require(family.refundSent)
        #expect(family.refundDirect == nil && sent.text.hasPrefix("Refund of \(VamoFormat.money(sent.amountCents)) sent by "))
        let direct = RefundDirect(amountCents: 18000, method: "venmo", payeeName: "Alex Rivera", confirm: "Did you send Mia Kim $180 by Venmo?")
        #expect(VamoFormat.refundDirect(direct) == "refund $180 directly (Venmo)" && VamoFormat.askBack(direct) == "Ask Alex Rivera for $180 back.")
        let cancelled = try detail("events.get.coach.cancelled.json", EventDetail.self)
        #expect(cancelled.event.status == "cancelled" && cancelled.event.startDate == nil && cancelled.event.endDate == nil)
        let closed = try #require(try detail("events.registrations.coach.cancelled.json", [RegistrationRow].self).first { $0.refundDirect != nil })
        #expect(closed.closed && closed.refundDirect?.method == "cash" && closed.refundDirect?.amountCents == 10000)
    }

    @Test func sessionActionsAndPriceLimit() throws {
        let coach = try Self.decode(try #require(Self.fixtures.first { $0.file == "sessions.get.coach.json" }).data, as: SessionView.self)
        #expect(coach.actions != nil && coach.ended != nil && coach.started != nil)
        let tooHigh = try #require(Self.fixtures.first { $0.file == "sessions.update.coach.error-price-too-high.json" })
        do { let _: JSONValue = try APIClient.decode(tooHigh.data, status: 400, label: "x"); Issue.record("expected an error") } catch {
            #expect(error.reason == "price_too_high" && error.detail("field") == "priceCents" && error.detailNumber("maxCents") == 100000)
        }
        #expect(Labels.shared.session("moneyOutcome").hasPrefix("Everyone booked"))
    }

    @Test func payHowComesFromTheServer() throws {
        let alex = try Self.decode(try #require(Self.fixtures.first { $0.file == "provider.settings.coach.json" }).data, as: ProviderSettings.self).payHow
        #expect(alex.venmoHandle != nil && alex.venmoQr != nil && alex.zelleQr != nil && alex.methodChoices.map(\.value) == ["card", "venmo", "zelle", "cash"])
        _ = try Self.decode(try #require(Self.fixtures.first { $0.file == "payHow.update.hitter.json" }).data, as: PayHow.self)
        for (file, reason) in [("payHow.update.hitter.error-venmo-handle-invalid.json", "venmo_handle_invalid"), ("payHow.uploadQr.hitter.error-qr-not-found.json", "qr_not_found")] {
            let fixture = try #require(Self.fixtures.first { $0.file == file })
            do { let _: JSONValue = try APIClient.decode(fixture.data, status: 400, label: file); Issue.record("expected an error") } catch {
                #expect(error.reason == reason, "\(file)")
            }
        }
        #expect(Labels.shared.payHow("title") == "Getting paid")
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
