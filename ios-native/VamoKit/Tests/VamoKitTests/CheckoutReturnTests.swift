import Foundation
import Testing
@testable import VamoKit

struct CheckoutReturnTests {
    private let active = ActiveCheckout(bookingId: "bkg_abc123", viewerKey: "usr_1#4")

    private func verdict(_ text: String?, viewer: String = "usr_1#4", consumed: Bool = false) -> CheckoutReturn.Verdict {
        CheckoutReturn.evaluate(text.flatMap(URL.init(string:)), active: active, viewerKey: viewer, consumed: consumed)
    }

    @Test func theExpectedBookingReturnForTheSameViewerIsAccepted() {
        let result = verdict("vamoverse://b/bkg_abc123?t=sig&paid=1")
        #expect(result == .accepted)
    }

    @Test func noFlagInTheUrlEverChangesTheVerdict() {
        let withFlag = verdict("vamoverse://b/bkg_abc123?t=sig&paid=1")
        let withoutFlag = verdict("vamoverse://b/bkg_abc123?t=sig")
        let falseFlag = verdict("vamoverse://b/bkg_abc123?t=sig&paid=0")
        let statusPaid = verdict("vamoverse://b/bkg_abc123?t=sig&status=paid")
        let saved = verdict("vamoverse://b/bkg_abc123?t=sig&saved=1&status=card_saved")
        let cancelled = verdict("vamoverse://b/bkg_abc123?t=sig&status=cancelled")
        #expect(withFlag == .accepted && withoutFlag == .accepted && falseFlag == .accepted)
        #expect(statusPaid == .accepted && saved == .accepted && cancelled == .accepted)
    }

    @Test func aReturnForAnotherBookingIsStale() {
        let result = verdict("vamoverse://b/bkg_other?t=sig&paid=1")
        #expect(result == .otherBooking)
    }

    @Test func aReturnAfterTheViewerChangedIsRefused() {
        let signedOut = verdict("vamoverse://b/bkg_abc123?t=sig", viewer: "usr_2#5")
        let newSignIn = verdict("vamoverse://b/bkg_abc123?t=sig", viewer: "usr_1#5")
        #expect(signedOut == .otherViewer && newSignIn == .otherViewer)
    }

    @Test func aSecondReturnForTheSameCheckoutIsADuplicate() {
        let again = verdict("vamoverse://b/bkg_abc123?t=sig&paid=1", consumed: true)
        #expect(again == .duplicate)
    }

    @Test func aCancelledOrFailedSessionHasNoUrlAndIsNotAReturn() {
        let cancelled = verdict(nil)
        let cancelledAfterReturn = verdict(nil, consumed: true)
        #expect(cancelled == .notAReturn && cancelledAfterReturn == .notAReturn)
    }

    @Test func otherSchemesHostsAndShapesAreNotAReturn() {
        let web = verdict("https://app.example/b/bkg_abc123")
        let registration = verdict("vamoverse://r/bkg_abc123")
        let session = verdict("vamoverse://s/ses_1")
        let extra = verdict("vamoverse://b/bkg_abc123/more")
        let bare = verdict("vamoverse://b")
        #expect(web == .notAReturn && registration == .notAReturn && session == .notAReturn && extra == .notAReturn && bare == .notAReturn)
    }

    @Test func theBookingIdIsReadExactlyAsSentIncludingItsCase() {
        let upper = CheckoutReturn.bookingId(in: URL(string: "vamoverse://b/BKG_ABC123?t=x")!)
        let lower = CheckoutReturn.bookingId(in: URL(string: "vamoverse://b/bkg_abc123")!)
        #expect(upper == "BKG_ABC123" && lower == "bkg_abc123")
        let wrongCase = verdict("vamoverse://b/BKG_ABC123?t=sig")
        #expect(wrongCase == .otherBooking)
    }

    private let page = UUID()
    private let url = URL(string: "vamoverse://b/bkg_abc123?t=sig&paid=1")!
    private let viewer = "usr_1#4"

    private func started() -> CheckoutTracker {
        var tracker = CheckoutTracker()
        _ = tracker.begin(page, expected: active, currentViewer: viewer)
        return tracker
    }

    @Test func aCheckoutCanOnlyBeStartedOnce() {
        var tracker = CheckoutTracker()
        let first = tracker.begin(page, expected: active, currentViewer: viewer)
        let again = tracker.begin(page, expected: active, currentViewer: viewer)
        #expect(first == .started && again == .duplicate)
    }

    @Test func anAcceptedReturnIsHandledOnceAndALaterCopyIsIgnored() {
        var tracker = started()
        let first = tracker.complete(page, url: url, viewer: viewer)
        let second = tracker.complete(page, url: url, viewer: viewer)
        let cancelledAfter = tracker.complete(page, url: nil, viewer: viewer)
        #expect(first == .returned(url))
        #expect(second == nil && cancelledAfter == nil)
        #expect(tracker.hasFinished(page))
    }

    @Test func aCancelledOrFailedSessionForTheSameViewerClosesWithoutAReturn() {
        var tracker = started()
        let result = tracker.complete(page, url: nil, viewer: viewer)
        #expect(result == .closed)
    }

    @Test func aReturnForAnotherBookingOrAForeignUrlForTheSameViewerClosesWithoutAReturn() {
        var other = started()
        var foreign = started()
        let otherResult = other.complete(page, url: URL(string: "vamoverse://b/bkg_other?t=x")!, viewer: viewer)
        let foreignResult = foreign.complete(page, url: URL(string: "https://evil.example/b/bkg_abc123")!, viewer: viewer)
        #expect(otherResult == .closed)
        #expect(foreignResult == .closed)
    }

    @Test func theViewerIsCheckedBeforeAnyCompletionIsInterpretedIncludingCancelAndForeignUrls() {
        var cancel = started()
        var foreign = started()
        var other = started()
        var matching = started()
        let cancelResult = cancel.complete(page, url: nil, viewer: "usr_2#1")
        let foreignResult = foreign.complete(page, url: URL(string: "https://evil.example/x")!, viewer: "usr_2#1")
        let otherResult = other.complete(page, url: URL(string: "vamoverse://b/bkg_other")!, viewer: "usr_2#1")
        let matchingResult = matching.complete(page, url: url, viewer: "usr_2#1")
        #expect(cancelResult == .refused && foreignResult == .refused)
        #expect(otherResult == .refused && matchingResult == .refused)
    }

    @Test func aSignOutWithTheSheetOpenRefusesEveryCompletion() {
        var cancel = started()
        var matching = started()
        let cancelResult = cancel.complete(page, url: nil, viewer: nil)
        let matchingResult = matching.complete(page, url: url, viewer: nil)
        #expect(cancelResult == .refused && matchingResult == .refused)
    }

    @Test func aNewSignInGenerationForTheSameUserIsAnotherViewer() {
        var tracker = started()
        let result = tracker.complete(page, url: url, viewer: "usr_1#5")
        #expect(result == .refused)
    }

    @Test func aRefusedCompletionIsIgnoredAndIsNeverRoutedAgain() {
        var tracker = started()
        let first = tracker.complete(page, url: url, viewer: "usr_2#1")
        let later = tracker.complete(page, url: url, viewer: viewer)
        let linkAfter = tracker.match(url)
        #expect(first == .refused && first?.isIgnored == true)
        #expect(later == nil && linkAfter == nil)
    }

    @Test func onlyARefusedOutcomeIsIgnoredByTheCallers() {
        let returned = CheckoutTracker.Result.returned(url)
        let closed = CheckoutTracker.Result.closed
        let refused = CheckoutTracker.Result.refused
        #expect(!returned.isIgnored && !closed.isIgnored && refused.isIgnored)
    }

    @Test func anAppLinkMatchesOnlyTheInFlightCheckoutForThatBooking() {
        let tracker = started()
        let match = tracker.match(url)
        let otherBooking = tracker.match(URL(string: "vamoverse://b/bkg_other")!)
        let notABooking = tracker.match(URL(string: "vamoverse://s/ses_1")!)
        let web = tracker.match(URL(string: "https://app.example/b/bkg_abc123")!)
        #expect(match == page)
        #expect(otherBooking == nil && notABooking == nil && web == nil)
    }

    @Test func anAppLinkAfterTheViewerChangedStillFindsTheRunSoItCanBeSwallowedAndRefused() {
        var tracker = started()
        let match = tracker.match(url)
        let result = tracker.complete(page, url: url, viewer: "usr_2#1")
        #expect(match == page)
        #expect(result == .refused)
    }

    @Test func theAppLinkAndTheBrowserCallbackAreHandledExactlyOnceWhicheverComesFirst() {
        var linkFirst = started()
        var browserFirst = started()
        let fromLink = linkFirst.complete(page, url: url, viewer: viewer)
        let browserAfterLink = linkFirst.complete(page, url: nil, viewer: viewer)
        let fromBrowser = browserFirst.complete(page, url: url, viewer: viewer)
        let linkAfterBrowser = browserFirst.match(url)
        #expect(fromLink == .returned(url) && browserAfterLink == nil)
        #expect(fromBrowser == .returned(url) && linkAfterBrowser == nil)
    }

    @Test func aFinishedCheckoutNoLongerMatchesAnAppLink() {
        var tracker = started()
        _ = tracker.complete(page, url: nil, viewer: viewer)
        let match = tracker.match(url)
        #expect(match == nil)
    }

    @Test func aStaleCompletionForAnUnknownCheckoutIsDropped() {
        var tracker = started()
        let unknown = tracker.complete(UUID(), url: url, viewer: viewer)
        #expect(unknown == nil)
        #expect(!tracker.hasFinished(page))
    }

    @Test func onlyAnOwnerReadOfAConfirmedPaidBookingIsConfirmedPaid() {
        let owner = PaidReadback.state(access: "owner", status: "confirmed", paymentStatus: "paid", tone: "good")
        let provider = PaidReadback.state(access: "provider", status: "confirmed", paymentStatus: "paid", tone: "good")
        #expect(owner == .confirmedPaid)
        #expect(provider == .notPaid)
    }

    @Test func aSavedCardAFailureAndAnUnsettledChargeAreNeverConfirmedPaid() {
        let cardSaved = PaidReadback.state(access: "owner", status: "confirmed", paymentStatus: "due", tone: "good")
        let failed = PaidReadback.state(access: "owner", status: "held", paymentStatus: "failed", tone: "bad")
        let charging = PaidReadback.state(access: "owner", status: "confirmed", paymentStatus: "charging", tone: "wait")
        let held = PaidReadback.state(access: "owner", status: "held", paymentStatus: "due", tone: "wait")
        let cancelled = PaidReadback.state(access: "owner", status: "cancelled", paymentStatus: "refunded", tone: "bad")
        #expect(cardSaved == .notPaid && failed == .notPaid && cancelled == .notPaid)
        #expect(charging == .pending && held == .pending)
    }

    @Test func theCheckoutReadbackAsksTheServerAsTheSignedInViewerWithNoSignedLink() throws {
        let data = try JSONEncoder().encode(PaidReadback.input(bookingId: "bkg_abc123"))
        let object = (try JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        #expect(object["bookingId"] as? String == "bkg_abc123")
        #expect(object["token"] == nil)
    }

    @Test func aCheckoutIsBoundOnlyToTheViewerCapturedBeforeTheRequestWasSent() {
        let same = ActiveCheckout.bind(bookingId: "bkg_abc123", capturedViewer: "usr_1#4", currentViewer: "usr_1#4")
        let other = ActiveCheckout.bind(bookingId: "bkg_abc123", capturedViewer: "usr_1#4", currentViewer: "usr_2#1")
        let generation = ActiveCheckout.bind(bookingId: "bkg_abc123", capturedViewer: "usr_1#4", currentViewer: "usr_1#5")
        #expect(same == ActiveCheckout(bookingId: "bkg_abc123", viewerKey: "usr_1#4"))
        #expect(other == nil && generation == nil)
    }

    @Test func aLateResponseForASignedOutOrUnconfirmedViewerIsNeverBound() {
        let signedOutNow = ActiveCheckout.bind(bookingId: "bkg_abc123", capturedViewer: "usr_1#4", currentViewer: nil)
        let signedOutThen = ActiveCheckout.bind(bookingId: "bkg_abc123", capturedViewer: nil, currentViewer: "usr_1#4")
        let neither = ActiveCheckout.bind(bookingId: "bkg_abc123", capturedViewer: nil, currentViewer: nil)
        #expect(signedOutNow == nil && signedOutThen == nil && neither == nil)
    }

    @Test func theRunnerRefusesToStartWhenTheViewerChangedAfterBindingAndNothingIsRecorded() {
        var tracker = CheckoutTracker()
        let refused = tracker.begin(page, expected: active, currentViewer: "usr_2#1")
        let signedOut = tracker.begin(page, expected: active, currentViewer: nil)
        let later = tracker.match(url)
        #expect(refused == .refused && signedOut == .refused)
        #expect(later == nil && !tracker.hasFinished(page))
    }

    @Test func aRefusedStartDoesNotConsumeTheCheckoutIdSoItCanNeverBeRoutedAsAFreshResult() {
        var tracker = CheckoutTracker()
        _ = tracker.begin(page, expected: active, currentViewer: "usr_2#1")
        let completion = tracker.complete(page, url: url, viewer: viewer)
        #expect(completion == nil)
    }

    @Test func afterAnAcceptedReturnTheRenderReadCarriesNoSignedLink() throws {
        let after = PaidReadback.renderInput(bookingId: "bkg_abc123", token: "sig", afterAcceptedReturn: true)
        let before = PaidReadback.renderInput(bookingId: "bkg_abc123", token: "sig", afterAcceptedReturn: false)
        let afterData = try JSONEncoder().encode(after)
        let beforeData = try JSONEncoder().encode(before)
        let afterObject = (try JSONSerialization.jsonObject(with: afterData)) as? [String: Any] ?? [:]
        let beforeObject = (try JSONSerialization.jsonObject(with: beforeData)) as? [String: Any] ?? [:]
        #expect(afterObject["bookingId"] as? String == "bkg_abc123")
        #expect(afterObject["token"] == nil)
        #expect(beforeObject["token"] as? String == "sig")
    }

    @Test func aRenderReadWithoutAnyTokenStaysTokenlessEitherWay() throws {
        let after = PaidReadback.renderInput(bookingId: "bkg_abc123", token: nil, afterAcceptedReturn: true)
        let before = PaidReadback.renderInput(bookingId: "bkg_abc123", token: nil, afterAcceptedReturn: false)
        let afterData = try JSONEncoder().encode(after)
        let beforeData = try JSONEncoder().encode(before)
        let afterObject = (try JSONSerialization.jsonObject(with: afterData)) as? [String: Any] ?? [:]
        let beforeObject = (try JSONSerialization.jsonObject(with: beforeData)) as? [String: Any] ?? [:]
        #expect(afterObject["token"] == nil && beforeObject["token"] == nil)
    }

    @Test func anOrdinaryBookingLinkIsOnlyHeldWhileThatBookingsCheckoutIsOpen() {
        var tracker = started()
        let whileOpen = tracker.match(url)
        let otherBooking = tracker.match(URL(string: "vamoverse://b/bkg_other?t=sig")!)
        _ = tracker.complete(page, url: nil, viewer: viewer)
        let afterFinish = tracker.match(url)
        #expect(whileOpen == page)
        #expect(otherBooking == nil && afterFinish == nil)
    }

    private func lines(paid: Int, refunded: Int = 0, status: String, method: PayMethod? = nil) -> BookingPaymentLines {
        BookingPaymentLines.make(paidCents: paid, refundedCents: refunded, paymentStatus: status, payMethod: method)
    }

    private func outcome(_ access: String = "owner", _ status: String, _ payment: String, paid: Int, balance: Int? = nil) -> CheckoutConfirmation.Outcome {
        CheckoutConfirmation.outcome(access: access, status: status, paymentStatus: payment, paidCents: paid, balanceDueCents: balance)
    }

    @Test func anImmediatelyPaidOwnerBookingRendersThePaidLineAndIsSettled() {
        let shown = lines(paid: 3500, status: "paid")
        let expected = VamoFormat.paidLine(paidCents: 3500, refundedCents: 0)
        #expect(shown.paid == expected && expected != nil)
        #expect(shown.external == nil && shown.credit == nil)
        #expect(outcome("confirmed", "paid", paid: 3500) == .settled)
    }

    @Test func aSavedCardOrADueBalanceRendersNoPaidLineAndIsNotSettled() {
        let saved = lines(paid: 0, status: "due")
        #expect(saved.paid == nil && saved.external == nil && saved.credit == nil)
        #expect(outcome("confirmed", "due", paid: 0, balance: 3500) == .notSettled)
        #expect(outcome("confirmed", "due", paid: 0) == .notSettled)
    }

    @Test func aFailedPaymentRendersNoPaidLineAndIsNotSettled() {
        let failed = lines(paid: 0, status: "failed")
        #expect(failed.paid == nil)
        #expect(outcome("held", "failed", paid: 0) == .notSettled)
        #expect(outcome("confirmed", "failed", paid: 0) == .notSettled)
    }

    @Test func aChargeStillSettlingIsCheckingNeverSettled() {
        #expect(outcome("confirmed", "charging", paid: 0) == .checking)
        #expect(outcome("held", "due", paid: 0) == .checking)
        #expect(outcome("held", "charging", paid: 0) == .checking)
    }

    @Test func aPositiveAmountOrAConfirmedStatusAloneDoesNotSettleTheReturn() {
        let partial = lines(paid: 1000, status: "due")
        let expected = VamoFormat.paidLine(paidCents: 1000, refundedCents: 0)
        #expect(partial.paid == expected && expected != nil)
        #expect(outcome("confirmed", "due", paid: 1000, balance: 2500) == .notSettled)
        #expect(outcome("confirmed", "paid", paid: 3500, balance: 500) == .notSettled)
        #expect(outcome("confirmed", "paid", paid: 0) == .notSettled)
        #expect(outcome("confirmed", "refunded", paid: 3500) == .notSettled)
    }

    @Test func aProviderReadOrAnotherStatusIsNeverSettled() {
        #expect(outcome("provider", "confirmed", "paid", paid: 3500) == .notSettled)
        #expect(outcome("cancelled", "paid", paid: 3500) == .notSettled)
    }

    @Test func theExistingPaidLineKeepsServingAsTheHistoricalReceiptWithRefundsAndExternalPayments() {
        let refunded = lines(paid: 3500, refunded: 1500, status: "refunded")
        let expected = VamoFormat.paidLine(paidCents: 3500, refundedCents: 1500)
        #expect(refunded.paid == expected && refunded.paid?.contains(VamoFormat.money(1500)) == true)
        let external = lines(paid: 0, status: "paid_external", method: "venmo")
        let credit = lines(paid: 0, status: "credit")
        #expect(external.external == Labels.shared.paymentLabel("paid_external", method: "venmo"))
        #expect(credit.credit == "Paid with your package.")
        #expect(external.paid == nil && credit.paid == nil)
    }

    @Test func anOlderOverlappingReadNeverReplacesANewerOne() {
        var order = BookingReadOrder()
        let older = order.begin(viewer: viewer, returnEpoch: 0)
        let newer = order.begin(viewer: viewer, returnEpoch: 0)
        let olderLast = order.accepts(older, currentViewer: viewer, currentEpoch: 0)
        let newerFirst = order.accepts(newer, currentViewer: viewer, currentEpoch: 0)
        #expect(!olderLast && newerFirst)
    }

    @Test func aReadStartedBeforeTheAcceptedReturnIsRejectedEvenBeforeAnyPostReturnReadStarts() {
        var order = BookingReadOrder()
        let beforeReturn = order.begin(viewer: viewer, returnEpoch: 0)
        let stillOnlyRead = order.accepts(beforeReturn, currentViewer: viewer, currentEpoch: 0)
        let afterReturnNoNewRead = order.accepts(beforeReturn, currentViewer: viewer, currentEpoch: 1)
        #expect(stillOnlyRead)
        #expect(!afterReturnNoNewRead)
    }

    @Test func aReadStartedAfterTheAcceptedReturnIsAccepted() {
        var order = BookingReadOrder()
        let beforeReturn = order.begin(viewer: viewer, returnEpoch: 0)
        let afterReturn = order.begin(viewer: viewer, returnEpoch: 1)
        let oldOne = order.accepts(beforeReturn, currentViewer: viewer, currentEpoch: 1)
        let newOne = order.accepts(afterReturn, currentViewer: viewer, currentEpoch: 1)
        #expect(!oldOne && newOne)
    }

    @Test func aReadFromAChangedViewerOrGenerationOrASignOutIsRejected() {
        var order = BookingReadOrder()
        let ticket = order.begin(viewer: viewer, returnEpoch: 0)
        let otherUser = order.accepts(ticket, currentViewer: "usr_2#1", currentEpoch: 0)
        let newGeneration = order.accepts(ticket, currentViewer: "usr_1#5", currentEpoch: 0)
        let signedOut = order.accepts(ticket, currentViewer: nil, currentEpoch: 0)
        let same = order.accepts(ticket, currentViewer: viewer, currentEpoch: 0)
        #expect(!otherUser && !newGeneration && !signedOut && same)
    }

    @Test func aReadStartedBeforeTheSignInWasConfirmedKeepsTodaysBehavior() {
        var order = BookingReadOrder()
        let unconfirmed = order.begin(viewer: nil, returnEpoch: 0)
        let afterConfirm = order.accepts(unconfirmed, currentViewer: viewer, currentEpoch: 0)
        let stillUnconfirmed = order.accepts(unconfirmed, currentViewer: nil, currentEpoch: 0)
        #expect(afterConfirm && stillUnconfirmed)
    }

    private func recorded(_ file: String) throws -> BookingDetail {
        let match = FixtureTests.fixtures.first(where: { $0.file == file })
        let fixture = try #require(match)
        return try FixtureTests.decode(fixture.data, as: BookingDetail.self)
    }

    @Test func theRecordedPaidOwnerBookingRendersItsPaidLineAndIsCurrentlySettledButItsHeadlineAloneIsNotProof() throws {
        let detail = try recorded("bookings.get.player.json")
        let shown = BookingPaymentLines.make(detail)
        let text = BookingHeadlineText.make(detail)
        let outcome = CheckoutConfirmation.outcome(detail)
        let expectedPaid = VamoFormat.paidLine(paidCents: detail.paidCents, refundedCents: detail.refundedCents)
        #expect(detail.access == "owner" && detail.booking.status == "confirmed" && detail.booking.paymentStatus == "paid")
        #expect(shown.paid == expectedPaid && expectedPaid != nil)
        #expect(text.title == detail.headline.title && text.title == "You’re booked")
        #expect(outcome == .settled)
    }

    @Test func theRecordedFailedCardBookingRendersNoPaidLineAndTheServersDeclinedHeadline() throws {
        let detail = try recorded("bookings.get.player.how-to-pay-card-first.json")
        let shown = BookingPaymentLines.make(detail)
        let text = BookingHeadlineText.make(detail)
        let outcome = CheckoutConfirmation.outcome(detail)
        #expect(detail.booking.paymentStatus == "failed" && detail.paidCents == 0 && detail.refundedCents == 0)
        #expect(shown.paid == nil && shown.external == nil && shown.credit == nil)
        #expect(text.title.hasPrefix("Card didn’t go through"))
        #expect(outcome == .notSettled)
    }

    @Test func theRecordedUnpaidOrderBookingShowsTheServersWaitHeadlineAndNoPaidLine() throws {
        let detail = try recorded("bookings.get.parent.order.json")
        let shown = BookingPaymentLines.make(detail)
        let text = BookingHeadlineText.make(detail)
        let outcome = CheckoutConfirmation.outcome(detail)
        #expect(detail.booking.paymentStatus == "due" && detail.paidCents == 0 && detail.headline.tone == "wait")
        #expect(shown.paid == nil)
        #expect(text.title == detail.headline.title)
        #expect(outcome == .notSettled)
    }

    @Test func theHeadlineSubtitleIsTheServersSummaryOrPlayerAndSessionWithoutAnyClientRelabeling() {
        let summary = BookingHeadlineText.make(title: "You’re booked", body: "x", summaryText: "Mia · Orange ball · Sat", playerName: "Mia", sessionTitle: "Orange ball")
        let plain = BookingHeadlineText.make(title: "You’re booked", body: nil, summaryText: nil, playerName: "Mia", sessionTitle: "Orange ball")
        let withBody = BookingHeadlineText.make(title: "You’re booked", body: "pay Alex", summaryText: nil, playerName: "Mia", sessionTitle: "Orange ball")
        #expect(summary.subtitle == "Mia · Orange ball · Sat")
        #expect(plain.subtitle == "Mia · Orange ball")
        #expect(withBody.subtitle == "Mia · Orange ball · pay Alex")
    }

    @Test func anOrderMemberWithAPriorPaymentKeepsItsHistoricalPaidLineAndOnlyReadsAsCurrentlySettledWhenPaidInFull() {
        let memberPaidEarlier = lines(paid: 2000, status: "paid")
        let expected = VamoFormat.paidLine(paidCents: 2000, refundedCents: 0)
        #expect(memberPaidEarlier.paid == expected && expected != nil)
        #expect(outcome("confirmed", "paid", paid: 2000, balance: 0) == .settled)
        #expect(outcome("confirmed", "due", paid: 2000, balance: 6000) == .notSettled)
    }
}
