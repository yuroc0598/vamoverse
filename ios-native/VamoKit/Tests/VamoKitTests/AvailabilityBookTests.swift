import Foundation
import Testing
@testable import VamoKit

struct AvailabilityBookTests {
    private static let json = """
    {"provider":{"slug":"alex-rivera","name":"Alex Rivera","photoUrl":null},"role":"private","timezone":"America/Los_Angeles","today":"2026-11-30",
     "lengthMinutes":60,"priceCents":9000,"priceText":"$90","canBook":{"ok":true,"reason":null},
     "days":[{"date":"2026-11-30","slots":[{"slotToken":"tok-1","startsAt":"2026-12-01T02:00:00Z","endsAt":"2026-12-01T03:00:00Z","courtName":null,"priceCents":9000,"priceText":"$90"}]},
             {"date":"2026-12-01","slots":[]},
             {"date":"2026-12-02","slots":[{"slotToken":"tok-2","startsAt":"2026-12-02T18:00:00Z","endsAt":"2026-12-02T19:00:00Z","courtName":"Court 4","priceCents":9000,"priceText":"$90"}]}],
     "nextAvailableDate":"2026-11-30"}
    """

    private static func open() throws -> OpenAvailability {
        try VamoJSON.decoder().decode(OpenAvailability.self, from: Data(json.utf8))
    }

    private struct FakeTransport: AvailabilityBookTransport {
        let reads: [OpenAvailability]
        let failure: APIError?
        func open(_ input: AvailabilityOpenInput) async throws(APIError) -> OpenAvailability { reads[0] }
        func bookTime(_ input: BookTimeInput) async throws(APIError) -> BookingCreated {
            if let failure { throw failure }
            throw APIError(code: "unavailable", message: "fake", status: 500)
        }
    }

    @Test func theContractDecodesIntoTheModel() throws {
        let open = try Self.open()
        #expect(open.provider.name == "Alex Rivera" && open.timezone == "America/Los_Angeles" && open.today == "2026-11-30" && open.lengthMinutes == 60 && open.canBook.ok)
        #expect(open.days.count == 3 && open.days[0].slots[0].slotToken == "tok-1" && open.days[2].slots[0].courtName == "Court 4")
    }

    @Test func theInputOmitsEveryUnsetKeyAndTheCommandsUseTheContractNames() throws {
        let data = try JSONEncoder().encode(AvailabilityOpenInput(slug: "alex-rivera", role: "private", days: 42))
        let object = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
        #expect(Set(object.keys) == ["slug", "role", "days"])
        let book = try JSONSerialization.jsonObject(with: JSONEncoder().encode(BookTimeInput(slotToken: "t"))) as? [String: Any]
        #expect(Set((book ?? [:]).keys) == ["slotToken"])
        #expect(Call<AvailabilityOpenInput, OpenAvailability>.listOpenTimes.operation == .listOpenTimes)
        #expect(Call<BookTimeInput, BookingCreated>.bookOpenTime.operation == .bookOpenTime)
    }

    @Test func theStripStartsOnTheProviderLocalTodayWithWeekdaysAndDayNumbers() throws {
        let open = try Self.open()
        let strip = AvailabilityBook.strip(open)
        #expect(strip.count == AvailabilityBook.stripDays && strip.prefix(3).map(\.date) == ["2026-11-30", "2026-12-01", "2026-12-02"], "consecutive days from today even when the server returns only some of them")
        #expect(strip[0].topLabel == "Today" && strip[0].dayNumber == 30 && strip[1].topLabel == "Tue" && strip[2].topLabel == "Wed")
        #expect(AvailabilityBook.weekday(of: "2026-11-30") == "Mon" && AvailabilityBook.weekday(of: "2026-12-06") == "Sun" && AvailabilityBook.weekday(of: "1970-01-01") == "Thu")
    }

    private static let fixtures: URL = {
        if let override = ProcessInfo.processInfo.environment["VAMO_FIXTURES_DIR"] { return URL(fileURLWithPath: override, isDirectory: true) }
        return URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("Fixtures", isDirectory: true)
    }()

    private static func recorded(_ name: String) -> Data? { try? Data(contentsOf: fixtures.appendingPathComponent(name)) }

    @Test(.enabled(if: AvailabilityBookTests.recorded("availability.open.player.json") != nil), arguments: ["availability.open.guest.json", "availability.open.player.json", "availability.open.parent.child.json", "availability.open.coach.own-profile.json", "availability.open.player.unavailable.json"])
    func theRecordedAvailabilityFixturesDecodeAndStartTheStripOnToday(_ file: String) throws {
        let open: OpenAvailability = try APIClient.decode(try #require(Self.recorded(file)), status: 200, label: "fixture")
        let strip = AvailabilityBook.strip(open)
        #expect(strip.first?.date == open.today && strip.first?.isToday == true && strip.count == AvailabilityBook.stripDays)
        #expect(open.canBook.ok || open.canBook.reason != nil)
        #expect(AvailabilityBook.bookable(open) == open.canBook.ok)
    }

    @Test(.enabled(if: AvailabilityBookTests.recorded("bookings.bookTime.player.json") != nil), arguments: ["bookings.bookTime.player.json", "bookings.bookTime.player.card.json", "bookings.bookTime.parent.child.json"])
    func theRecordedBookTimeFixturesDecodeAsTheExistingBookingResult(_ file: String) throws {
        let made: BookingCreated = try APIClient.decode(try #require(Self.recorded(file)), status: 200, label: "fixture")
        #expect(!made.manageUrl.isEmpty && !made.bookings.isEmpty)
        #expect((made.checkoutUrl != nil) == file.contains("card"))
    }

    @Test(.enabled(if: AvailabilityBookTests.recorded("bookings.bookTime.player.error-time-unavailable.json") != nil)) func theRecordedConflictCarriesTheNextDate() throws {
        do {
            let _: BookingCreated = try APIClient.decode(try #require(Self.recorded("bookings.bookTime.player.error-time-unavailable.json")), status: 409, label: "fixture")
            Issue.record("expected the conflict")
        } catch let error as APIError {
            #expect(AvailabilityBook.conflictNextDate(error) != nil)
        }
    }

    @Test func aProviderWithNoReturnedDaysStillShowsFortyTwoEmptyDaysFromToday() throws {
        let bare = """
        {"provider":{"slug":"maria","name":"Maria Lopez","photoUrl":null},"role":"private","timezone":"America/Los_Angeles","today":"2026-11-30","lengthMinutes":60,"priceCents":9000,"priceText":"$90","canBook":{"ok":true,"reason":null},"days":[],"nextAvailableDate":"2026-12-02"}
        """
        let empty = try VamoJSON.decoder().decode(OpenAvailability.self, from: Data(bare.utf8))
        let strip = AvailabilityBook.strip(empty)
        #expect(strip.count == AvailabilityBook.stripDays && strip.first?.date == "2026-11-30" && strip.last?.date == "2027-01-10")
    }

    @Test func headingsAndSlotRowsUseTheProviderZoneAndTheApprovedText() throws {
        let open = try Self.open()
        #expect(AvailabilityBook.heading("2026-11-30", today: open.today) == "Today · Mon, Nov 30")
        #expect(AvailabilityBook.heading("2026-12-01", today: open.today) == "Tue, Dec 1")
        let slot = open.days[0].slots[0]
        #expect(AvailabilityBook.slotRow(slot, zone: open.timezone) == "6:00 PM · 60 min · $90", "02:00Z is 6:00 PM in Los Angeles")
        #expect(AvailabilityBook.slotRow(slot, zone: "UTC") == "2:00 AM · 60 min · $90")
    }

    @Test func anEmptyDayOffersTheNextAvailableDateAndASlottedDayDoesNot() throws {
        let open = try Self.open()
        let morning = AvailabilityPayloads.at("2026-11-30", 6)
        #expect(AvailabilityBook.slots(open, on: "2026-12-01").isEmpty)
        let shifted = try VamoJSON.decoder().decode(OpenAvailability.self, from: Data(Self.json.replacingOccurrences(of: #""nextAvailableDate":"2026-11-30""#, with: #""nextAvailableDate":"2026-12-02""#).utf8))
        let next = try #require(AvailabilityBook.next(shifted, selected: "2026-12-01", now: morning))
        #expect(next.date == "2026-12-02" && next.label == "Next available · Wed, Dec 2")
        #expect(AvailabilityBook.next(shifted, selected: "2026-12-02", now: morning) == nil && AvailabilityBook.next(shifted, selected: "2026-11-30", now: morning) == nil)
        #expect(AvailabilityBook.next(open, selected: "2026-12-01", now: morning)?.date == "2026-11-30")
        #expect(AvailabilityBook.emptyDay == "No open times this day.")
    }

    @Test func todayDropsCachedPastSlotsButKeepsLaterOnes() throws {
        let open = try Self.open()
        let evening = AvailabilityPayloads.at("2026-11-30", 19)
        #expect(AvailabilityBook.liveSlots(open, on: "2026-11-30", now: evening).isEmpty, "6 PM tok-1 is before the 7:30 PM cutoff")
        #expect(AvailabilityBook.liveSlots(open, on: "2026-11-30", now: AvailabilityPayloads.at("2026-11-30", 6)).map(\.slotToken) == ["tok-1"])
        #expect(AvailabilityBook.liveSlots(open, on: "2026-12-02", now: evening).map(\.slotToken) == ["tok-2"], "other days pass through unfiltered")
    }

    @Test func aTimeUnavailableAnswerCarriesTheNextDateForTheReReadAndOtherErrorsDoNot() async throws {
        let conflict = APIError(code: "conflict", message: "taken", status: 409, details: .object(["reason": .string("time_unavailable"), "nextAvailableDate": .string("2026-12-02")]))
        #expect(AvailabilityBook.conflictNextDate(conflict) == "2026-12-02")
        let other = APIError(code: "conflict", message: "x", status: 409, details: .object(["reason": .string("prepaid_unavailable"), "nextAvailableDate": .string("2026-12-02")]))
        #expect(AvailabilityBook.conflictNextDate(other) == nil, "only time_unavailable carries a re-read date")
        #expect(AvailabilityBook.conflictNextDate(APIError(code: "forbidden", message: "x", status: 403, details: .object(["reason": .string("rating_or_tier_missing")]))) == nil)
        let fake = FakeTransport(reads: [try Self.open()], failure: conflict)
        do throws(APIError) { _ = try await fake.bookTime(BookTimeInput(slotToken: "tok-1")); Issue.record("expected a conflict") } catch { #expect(error.reason == "time_unavailable") }
    }

    @Test func profileEntryShowsOneBookForAViewerWhoCanBookAndNeverOnTheOwnProfile() {
        #expect(ProviderBookEntry.role(offersCoaching: true, offersHitting: true) == "private" && ProviderBookEntry.role(offersCoaching: false, offersHitting: true) == "hitting" && ProviderBookEntry.role(offersCoaching: false, offersHitting: false) == nil)
        #expect(ProviderBookEntry.shows(isSelf: false, offersCoaching: true, offersHitting: false) && !ProviderBookEntry.shows(isSelf: true, offersCoaching: true, offersHitting: false) && !ProviderBookEntry.shows(isSelf: false, offersCoaching: false, offersHitting: false))
    }

    private static let directory: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String { (try? String(contentsOf: directory.appendingPathComponent(name), encoding: .utf8)) ?? "" }

    @Test(.enabled(if: !AvailabilityBookTests.source("AvailabilityBookScreen.swift").isEmpty)) func theScreenAndTheProfileUseTheSharedStripConfirmationAndNoInlineTimes() {
        let screen = Self.source("AvailabilityBookScreen.swift")
        for token in ["AvailabilityBook.strip(open)", "AvailabilityBook.heading(selected, today: open.today)", "AvailabilityBook.next(open, selected: selected, now: Business.now())", "selected = result.today", "BookTimeInput(slotToken: slot.slotToken, playerId: playerId", "AvailabilityBook.conflictNextDate(error)",
                      ".accessibilityIdentifier(\"book.nextAvailable\")", ".accessibilityIdentifier(\"book.slot\")", "HostedPage.booking(url: url, bookingId: bookingId", "visitorSignUp?.start(Resume(link: .openTimes(", "family.count > 1"] {
            #expect(screen.contains(token), "\(token)")
        }

        let provider = Self.source("ProviderScreen.swift")
        #expect(provider.contains("Text(\"Full calendar\")") && provider.contains(".accessibilityIdentifier(\"provider.fullCalendar\")") && provider.contains("AvailabilityBookScreen(slug: provider.slug, role: ProviderBookEntry.role("))
        #expect(!provider.contains("VamoFormat.groupByDay(data.schedule.sessions)"), "private and hitting times are no longer listed inline")
    }

    @Test(.enabled(if: !AvailabilityBookTests.source("AvailabilityBookScreen.swift").isEmpty)) func theTakenSlotRefetchesSilentlyAndShowsTheServerCopyInline() {
        let screen = Self.source("AvailabilityBookScreen.swift")
        for token in ["@State private var notice: String?", "if let notice {",
                      "Text(notice).font(.subheadline).accessibilityIdentifier(\"book.takenNotice\")",
                      "if old != nil && new == nil {\n                Task { await load(from: nil) }",
                      ".onChange(of: selected) { _, _ in notice = nil }",
                      "if AvailabilityBook.conflictNextDate(error) != nil {\n                    confirming = nil\n                    notice = error.message"] {
            #expect(screen.contains(token), "\(token)")
        }
        #expect(!screen.contains("await load(from: nil)\n                    selected = next"), "the conflict refetch keeps the selected day instead of jumping")
    }

    @Test(.enabled(if: !AvailabilityBookTests.source("AvailabilityBookScreen.swift").isEmpty)) func theConfirmationSheetMatchesTheLockedPrivateLessonCopy() {
        let screen = Self.source("AvailabilityBookScreen.swift")
        for token in ["kindTitle", ".accessibilityIdentifier(\"book.kind\")", ".accessibilityIdentifier(\"book.when\")",
                      ".accessibilityIdentifier(\"book.price\")", ".accessibilityIdentifier(\"book.total\")",
                      "EPModalTitleBand(title: invite != nil ? \"Send invite\" : kindTitle)"] {
            #expect(screen.contains(token), "\(token)")
        }
    }

    @Test(.enabled(if: !AvailabilityBookTests.source("AvailabilityBookScreen.swift").isEmpty)) func theWhitePageOfTimesKeepsItsLightWordsInTheDark() throws {
        let screen = Self.source("AvailabilityBookScreen.swift")
        let start = try #require(screen.range(of: "private func content(_ open: OpenAvailability) -> some View {"))
        let end = try #require(screen.range(of: "private func timesContent(", range: start.upperBound..<screen.endIndex))
        let content = screen[start.upperBound..<end.lowerBound]
        #expect(content.contains("LessonAskSection(") && content.contains("timesContent(open)") && content.contains("        }\n        .environment(\\.colorScheme, .light)\n    }"))
        #expect(screen.components(separatedBy: ".environment(\\.colorScheme, .light)").count == 2, "the page behind it follows the phone")
    }

    @Test(.enabled(if: !AvailabilityBookTests.source("AvailabilityBookScreen.swift").isEmpty)) func theTotalWithTheCardFeeStandsAboveBook() throws {
        let screen = Self.source("AvailabilityBookScreen.swift")
        let box = try #require(screen.range(of: "                if invite == nil && (step == .who || !creditPays) {\n                    Section(header: SageHeader(\"Price\")) {"))
        let total = try #require(screen.range(of: "if step == .pay, let total = chosen?.totalCents {", range: box.upperBound..<screen.endIndex))
        let between = screen[box.upperBound..<total.lowerBound]
        #expect(between.contains("if !creditPays {") && !between.contains("step == .who"), "the pay step shows the total of the chosen way, a prepaid lesson shows none")
        #expect(screen.components(separatedBy: ".accessibilityIdentifier(\"book.total\")").count == 2)
        #expect(screen.contains("                        }\n                        .foregroundStyle(EP.ink)\n                    }\n                }\n            }\n            .onAppear {"), "the box is white in the dark too, so its words need the palette's ink")
    }

    @Test(.enabled(if: !AvailabilityBookTests.source("AvailabilityBookScreen.swift").isEmpty)) func theConfirmationSheetTakesTwoStepsWithASlotQuotePayStep() {
        let screen = Self.source("AvailabilityBookScreen.swift")
        for token in ["private enum Step { case who, pay }", "@State private var slotQuote: SlotQuote?", "session.api.run(.quoteOpenTime, SlotQuoteInput(slotToken: slot.slotToken))",
                      "PayOptionPicker(options: payOptions", "PrepaidOptionRow(left: slotQuote?.credits ?? 0",
                      ".accessibilityIdentifier(\"book.pay\")", ".accessibilityIdentifier(\"book.back\")",
                      "step == .who ? \"book.next\" : \"book.submit\"", "useCredit: creditPays ? true : nil, method: creditPays ? nil : chosen?.method",
                      "slotTaken", "invite != nil { sendInvite(slot, open) } else if step == .who { next() } else { book(priced) }"] {
            #expect(screen.contains(token), "\(token)")
        }
    }

    @Test(.enabled(if: !AvailabilityBookTests.source("AvailabilityBookScreen.swift").isEmpty)) func bookSendsTheTermsVersionAndShowsChangedTerms() {
        let screen = Self.source("AvailabilityBookScreen.swift")
        for token in ["termsVersion: slotQuote?.termsVersion", "error.reason == \"terms_changed\"",
                      "error.termsChangedConflict()", "quoteNews = conflict.lines.joined(separator: \" \")",
                      ".accessibilityIdentifier(\"book.quoteChanged\")"] {
            #expect(screen.contains(token), "\(token)")
        }
        #expect(!screen.contains("(invite != nil ? \"Invite\" : \"Book\"))"), "the who step advances to pay instead of booking directly")
    }

    @Test func theFollowUpAfterBookingDecidesTheBranchAndOpensOnlyAfterTheConfirmationClosed() {
        let slot = OpenAvailability.Slot(slotToken: "t", startsAt: Date(), endsAt: Date().addingTimeInterval(3600), courtId: nil, courtName: nil, priceCents: 9000, priceText: "$90")
        let link = AppLink.booking(id: "b1", token: nil)
        let checkout = BookFollowUp.decide(checkoutUrl: URL(string: "https://pay.example/c/1")!, link: link, viewer: "v")
        #expect(checkout == .checkout(url: URL(string: "https://pay.example/c/1")!, bookingId: "b1", link: link, viewer: "v"))
        let direct = BookFollowUp.decide(checkoutUrl: nil, link: link, viewer: "v")
        #expect(direct == .link(link))
        #expect(BookFollowUp.decide(checkoutUrl: URL(string: "https://pay.example/c/1")!, link: .provider(slug: "alex", invite: nil), viewer: "v") == .link(.provider(slug: "alex", invite: nil)))
        for pending in [checkout, direct] {
            #expect(BookFollowUp.flush(confirming: slot, pending: pending) == nil)
            #expect(BookFollowUp.flush(confirming: nil, pending: pending) == pending)
        }
        #expect(BookFollowUp.flush(confirming: nil, pending: nil) == nil)
    }

    @Test func theSlotQuoteCarriesPayeeAddressesForVenmoAndZelle() throws {
        let quote = try VamoJSON.decoder().decode(SlotQuote.self, from: Data("""
{"priceCents":8000,"payOptions":[{"method":"venmo","priceCents":8000,"processingFeeCents":0,"totalCents":8000},{"method":"zelle","priceCents":8000,"processingFeeCents":0,"totalCents":8000}],"suggestedMethod":"venmo","credits":0,"bookable":true,"howToPay":{"method":"venmo","payNow":true,"amountCents":8000,"amountText":"$80","note":"Private lesson Dec 9 – Noah","payeeName":"Alex Rivera","venmo":{"handle":"alex-tennis","appUrl":"venmo://x","webUrl":"https://venmo.com/x","qr":null},"zelle":{"qr":null,"contact":"alex@example.com"},"cash":false,"sent":null,"notReceivedAt":null,"canMarkSent":true}}
""".utf8))
        #expect(quote.howToPay?.venmo?.handle == "alex-tennis")
        #expect(quote.howToPay?.zelle?.contact == "alex@example.com")
        #expect(quote.howToPay?.note == "Private lesson Dec 9 – Noah")
    }

    @Test func theSlotQuoteWithoutAddressesOffersNoPayeeBlock() throws {
        let quote = try VamoJSON.decoder().decode(SlotQuote.self, from: Data("""
{"priceCents":8000,"payOptions":[],"suggestedMethod":null,"credits":0,"bookable":true,"howToPay":null}
""".utf8))
        #expect(quote.howToPay == nil)
    }

    @Test func eachBookedTimeShowsItsOwnCoachVenmoName() throws {
        let alex = try VamoJSON.decoder().decode(SlotQuote.self, from: Data("""
{"priceCents":8000,"payOptions":[],"suggestedMethod":"venmo","credits":0,"bookable":true,"howToPay":{"method":"venmo","payNow":true,"amountCents":8000,"amountText":"$80","note":"Private lesson Dec 9 – Maya","payeeName":"Alex Rivera","venmo":{"handle":"alex-tennis","appUrl":"venmo://x","webUrl":"https://venmo.com/x","qr":null},"zelle":null,"cash":false,"sent":null,"notReceivedAt":null,"canMarkSent":true}}
""".utf8))
        let sam = try VamoJSON.decoder().decode(SlotQuote.self, from: Data("""
{"priceCents":5000,"payOptions":[],"suggestedMethod":"venmo","credits":0,"bookable":true,"howToPay":{"method":"venmo","payNow":true,"amountCents":5000,"amountText":"$50","note":"Paid hitting Dec 10 – Maya","payeeName":"Sam Okafor","venmo":{"handle":"sam-tennis","appUrl":"venmo://y","webUrl":"https://venmo.com/y","qr":null},"zelle":null,"cash":false,"sent":null,"notReceivedAt":null,"canMarkSent":true}}
""".utf8))
        #expect(alex.howToPay?.venmo?.handle == "alex-tennis" && alex.howToPay?.payeeName == "Alex Rivera")
        #expect(sam.howToPay?.venmo?.handle == "sam-tennis" && sam.howToPay?.payeeName == "Sam Okafor")
        #expect(alex.howToPay?.venmo?.handle != sam.howToPay?.venmo?.handle)
    }

    @Test func slotCancelSentencePicksServerWords() throws {
        let quote = try VamoJSON.decoder().decode(SlotQuote.self, from: Data("""
        {"priceCents":9000,"payOptions":[],"suggestedMethod":null,"credits":0,"bookable":true,"howToPay":null,
         "terms":{"sentences":{"venmo":"Free to cancel until Tue 3 PM.","card":"Free to cancel until Tue 3 PM. Your card is charged now."}}}
        """.utf8))
        #expect(SlotCancelCopy.sentence(sentences: quote.terms?.sentences, method: "venmo", kidFirstName: nil) == "Free to cancel until Tue 3 PM.")
        #expect(SlotCancelCopy.sentence(sentences: quote.terms?.sentences, method: "card", kidFirstName: "Kai") == "Free to cancel until Tue 3 PM. Your card is charged now. Kai has no login. Only you can change or cancel this booking.")
        #expect(SlotCancelCopy.sentence(sentences: quote.terms?.sentences, method: nil, kidFirstName: nil) == nil)
        #expect(SlotCancelCopy.sentence(sentences: quote.terms?.sentences, method: "zelle", kidFirstName: nil) == nil)
    }
}
