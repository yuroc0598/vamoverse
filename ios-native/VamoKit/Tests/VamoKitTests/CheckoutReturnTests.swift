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
        #expect(result == .closed(.noCallback))
    }

    @Test func aReturnForAnotherBookingOrAForeignUrlForTheSameViewerClosesWithoutAReturn() {
        var other = started()
        var foreign = started()
        let otherResult = other.complete(page, url: URL(string: "vamoverse://b/bkg_other?t=x")!, viewer: viewer)
        let foreignResult = foreign.complete(page, url: URL(string: "https://evil.example/b/bkg_abc123")!, viewer: viewer)
        #expect(otherResult == .closed(.unmatched))
        #expect(foreignResult == .closed(.unmatched))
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
        let closed = CheckoutTracker.Result.closed(.noCallback)
        let refused = CheckoutTracker.Result.refused
        #expect(!returned.isIgnored && !closed.isIgnored && refused.isIgnored)
    }

    @Test func everyActualCloseOfTheSameViewersCheckoutRefreshesTheBookingAndOnlyARefusedOneDoesNot() {
        let returned = CheckoutTracker.Result.returned(url)
        let noCallback = CheckoutTracker.Result.closed(.noCallback)
        let unmatched = CheckoutTracker.Result.closed(.unmatched)
        let cancelled = CheckoutTracker.Result.closed(.cancelled)
        let refused = CheckoutTracker.Result.refused
        #expect(returned.refreshesBooking && noCallback.refreshesBooking)
        #expect(unmatched.refreshesBooking && cancelled.refreshesBooking)
        #expect(!refused.refreshesBooking && refused.isIgnored)
    }

    @Test func everyEndKindForTheSameViewerGetsTheSameRefreshAndNeverAChangedViewer() {
        let ends: [CheckoutEnd] = [
            .cancelled, .failed,
            .url(URL(string: "vamoverse://b/bkg_abc123?t=sig&paid=1")!),
            .url(URL(string: "vamoverse://b/bkg_abc123?t=sig")!),
            .url(URL(string: "vamoverse://b/bkg_abc123")!),
            .url(URL(string: "vamoverse://s/ses_1")!),
            .url(URL(string: "vamoverse://b/bkg_other?t=x")!),
            .url(URL(string: "https://evil.example/b/bkg_abc123")!),
        ]
        var sameViewer: [Bool] = []
        var otherViewer: [Bool] = []
        var signedOut: [Bool] = []
        for end in ends {
            var same = started()
            var other = started()
            var out = started()
            sameViewer.append(same.complete(page, end: end, viewer: viewer)?.refreshesBooking == true)
            otherViewer.append(other.complete(page, end: end, viewer: "usr_2#1") == .refused)
            signedOut.append(out.complete(page, end: end, viewer: nil) == .refused)
        }
        #expect(sameViewer == Array(repeating: true, count: ends.count))
        #expect(otherViewer == Array(repeating: true, count: ends.count))
        #expect(signedOut == Array(repeating: true, count: ends.count))
    }

    @Test func eachEndKindFinishesTheCheckoutExactlyOnceSoALateSecondEndOrALinkIsInert() {
        let ends: [CheckoutEnd] = [.cancelled, .failed, .url(url), .url(URL(string: "vamoverse://s/ses_1")!), .url(URL(string: "vamoverse://b/bkg_other")!)]
        var firstResults: [Bool] = []
        var secondResults: [Bool] = []
        var matchAfter: [Bool] = []
        var restart: [Bool] = []
        for end in ends {
            var tracker = started()
            firstResults.append(tracker.complete(page, end: end, viewer: viewer) != nil)
            secondResults.append(tracker.complete(page, end: .cancelled, viewer: viewer) == nil)
            matchAfter.append(tracker.match(url) == nil)
            restart.append(tracker.begin(page, expected: active, currentViewer: viewer) == .duplicate)
        }
        #expect(firstResults == Array(repeating: true, count: ends.count))
        #expect(secondResults == Array(repeating: true, count: ends.count))
        #expect(matchAfter == Array(repeating: true, count: ends.count))
        #expect(restart == Array(repeating: true, count: ends.count))
    }

    @Test func aPlatformConfirmedCancellationClosesAsCancelledAndNeverAsAReturn() {
        var tracker = started()
        let result = tracker.complete(page, end: .cancelled, viewer: viewer)
        #expect(result == .closed(.cancelled))
        #expect(tracker.hasFinished(page))
    }

    @Test func aCloseWithoutAUsableCallbackIsNotACancellation() {
        var failed = started()
        var nilUrl = started()
        let failedResult = failed.complete(page, end: .failed, viewer: viewer)
        let nilResult = nilUrl.complete(page, url: nil, viewer: viewer)
        #expect(failedResult == .closed(.noCallback))
        #expect(nilResult == .closed(.noCallback))
    }

    @Test func aSessionRouteCallbackIsNeverTreatedAsACancellation() {
        var session = started()
        var nested = started()
        var foreign = started()
        var otherBooking = started()
        let sessionResult = session.complete(page, url: URL(string: "vamoverse://s/ses_1")!, viewer: viewer)
        let nestedResult = nested.complete(page, url: URL(string: "vamoverse://s/ses_1/extra")!, viewer: viewer)
        let foreignResult = foreign.complete(page, url: URL(string: "https://evil.example/s/ses_1")!, viewer: viewer)
        let otherResult = otherBooking.complete(page, url: URL(string: "vamoverse://b/bkg_other?t=x")!, viewer: viewer)
        #expect(sessionResult == .closed(.unmatched) && nestedResult == .closed(.unmatched))
        #expect(foreignResult == .closed(.unmatched) && otherResult == .closed(.unmatched))
        #expect(sessionResult?.refreshesBooking == true)
    }

    @Test func aBalanceCancelShapedLinkForTheBoundBookingIsAnAmbiguousReturnThatOnlyWarrantsAnAuthenticatedRead() {
        var tracker = started()
        let cancelShaped = URL(string: "vamoverse://b/bkg_abc123?t=sig")!
        let result = tracker.complete(page, url: cancelShaped, viewer: viewer)
        let evidence = CheckoutReturn.evaluate(cancelShaped, active: ActiveCheckout(bookingId: "bkg_abc123", viewerKey: viewer), viewerKey: viewer, consumed: false)
        #expect(result == .returned(cancelShaped))
        #expect(evidence == .accepted)
        #expect(result?.refreshesBooking == true)
    }

    @Test func onlyThePlatformsOwnCancelledLoginEverClosesAsACancellation() {
        var platform = started()
        var failed = started()
        var returned = started()
        let platformResult = platform.complete(page, end: .cancelled, viewer: viewer)
        let failedResult = failed.complete(page, end: .failed, viewer: viewer)
        let returnedResult = returned.complete(page, end: .url(url), viewer: viewer)
        #expect(platformResult == .closed(.cancelled) && platformResult?.refreshesBooking == true)
        #expect(failedResult != .closed(.cancelled) && returnedResult != .closed(.cancelled))
    }

    @Test func aCallbackWithTheWrongRouteStillClosesAsAnUnmatchedCloseThatRefreshesTheBoundBooking() {
        var tracker = started()
        let result = tracker.complete(page, end: .url(URL(string: "vamoverse://b/bkg_other")!), viewer: viewer)
        #expect(result == .closed(.unmatched))
        #expect(result?.refreshesBooking == true)
    }

    @Test func theViewerIsCheckedBeforeAnyEndKindSoAForeignViewerNeverRefreshesOrNavigates() {
        var cancelled = started()
        var failed = started()
        var unmatched = started()
        var matching = started()
        let cancelledResult = cancelled.complete(page, end: .cancelled, viewer: "usr_2#1")
        let failedResult = failed.complete(page, end: .failed, viewer: "usr_2#1")
        let unmatchedResult = unmatched.complete(page, end: .url(URL(string: "vamoverse://b/bkg_other")!), viewer: "usr_2#1")
        let matchingResult = matching.complete(page, end: .url(url), viewer: nil)
        #expect(cancelledResult == .refused && failedResult == .refused)
        #expect(unmatchedResult == .refused && matchingResult == .refused)
        #expect(cancelledResult?.refreshesBooking == false && matchingResult?.refreshesBooking == false)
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

    @Test func anImmediatelyPaidOwnerBookingRendersThePaidLine() {
        let shown = lines(paid: 3500, status: "paid")
        let expected = VamoFormat.paidLine(paidCents: 3500, refundedCents: 0)
        #expect(shown.paid == expected && expected != nil)
        #expect(shown.external == nil && shown.credit == nil)
    }

    @Test func aSavedCardOrADueBalanceRendersNoPaidLine() {
        let saved = lines(paid: 0, status: "due")
        #expect(saved.paid == nil && saved.external == nil && saved.credit == nil)
    }

    @Test func aFailedPaymentRendersNoPaidLine() {
        let failed = lines(paid: 0, status: "failed")
        #expect(failed.paid == nil && failed.external == nil && failed.credit == nil)
    }

    @Test func aChargeStillSettlingRendersNoPaidLineAndKeepsThePollGoing() {
        let charging = lines(paid: 0, status: "charging")
        let polling = PaidReadback.state(access: "owner", status: "confirmed", paymentStatus: "charging", tone: "wait")
        #expect(charging.paid == nil)
        #expect(polling == .pending)
    }

    @Test func aPartialPaymentRendersItsHistoricalAmountButTheReadbackDoesNotCallItPaid() {
        let partial = lines(paid: 1000, status: "due")
        let expected = VamoFormat.paidLine(paidCents: 1000, refundedCents: 0)
        let state = PaidReadback.state(access: "owner", status: "confirmed", paymentStatus: "due", tone: "good")
        #expect(partial.paid == expected && expected != nil)
        #expect(state == .notPaid)
    }

    @Test func theExistingPaidLineKeepsServingAsTheHistoricalReceiptWithRefundsAndExternalPayments() {
        let refunded = lines(paid: 3500, refunded: 1500, status: "refunded")
        let expected = VamoFormat.paidLine(paidCents: 3500, refundedCents: 1500)
        #expect(refunded.paid == expected && refunded.paid?.contains(VamoFormat.money(1500)) == true)
        let external = lines(paid: 0, status: "paid_external", method: "venmo")
        let credit = lines(paid: 0, status: "credit")
        #expect(external.external == Labels.shared.paymentLabel("paid_external", method: "venmo"))
        #expect(credit.credit == "Prepaid")
        #expect(external.paid == nil && credit.paid == nil)
    }

    private let scopeA = ReadScope.confirmed(viewer: "usr_1#4", generation: 4)
    private let scopeB = ReadScope.confirmed(viewer: "usr_2#5", generation: 5)

    @Test func anOlderOverlappingReadNeverReplacesANewerOne() {
        var order = BookingReadOrder()
        let older = order.begin(scope: scopeA, returnEpoch: 0)
        let newer = order.begin(scope: scopeA, returnEpoch: 0)
        let olderLast = order.accepts(older, current: scopeA, currentEpoch: 0)
        let newerFirst = order.accepts(newer, current: scopeA, currentEpoch: 0)
        #expect(!olderLast && newerFirst)
    }

    @Test func aReadStartedBeforeTheAcceptedReturnIsRejectedEvenBeforeAnyPostReturnReadStarts() {
        var order = BookingReadOrder()
        let beforeReturn = order.begin(scope: scopeA, returnEpoch: 0)
        let stillOnlyRead = order.accepts(beforeReturn, current: scopeA, currentEpoch: 0)
        let afterReturnNoNewRead = order.accepts(beforeReturn, current: scopeA, currentEpoch: 1)
        #expect(stillOnlyRead)
        #expect(!afterReturnNoNewRead)
    }

    @Test func aReadStartedAfterTheAcceptedReturnIsAccepted() {
        var order = BookingReadOrder()
        let beforeReturn = order.begin(scope: scopeA, returnEpoch: 0)
        let afterReturn = order.begin(scope: scopeA, returnEpoch: 1)
        let oldOne = order.accepts(beforeReturn, current: scopeA, currentEpoch: 1)
        let newOne = order.accepts(afterReturn, current: scopeA, currentEpoch: 1)
        #expect(!oldOne && newOne)
    }

    @Test func aConfirmedReadFromAChangedViewerOrGenerationOrASignOutIsRejected() {
        var order = BookingReadOrder()
        let ticket = order.begin(scope: scopeA, returnEpoch: 0)
        let otherUser = order.accepts(ticket, current: scopeB, currentEpoch: 0)
        let newGeneration = order.accepts(ticket, current: .confirmed(viewer: "usr_1#5", generation: 5), currentEpoch: 0)
        let signedOut = order.accepts(ticket, current: .signedOut, currentEpoch: 0)
        let unconfirmedNow = order.accepts(ticket, current: .unconfirmed(generation: 4), currentEpoch: 0)
        let same = order.accepts(ticket, current: scopeA, currentEpoch: 0)
        #expect(!otherUser && !newGeneration && !signedOut && !unconfirmedNow && same)
    }

    @Test func anUnconfirmedReadIsAcceptedOnlyByTheConfirmationOfTheSameRawSignInGeneration() {
        var order = BookingReadOrder()
        let ticket = order.begin(scope: .unconfirmed(generation: 6), returnEpoch: 0)
        let stillUnconfirmed = order.accepts(ticket, current: .unconfirmed(generation: 6), currentEpoch: 0)
        let sameGenerationConfirmed = order.accepts(ticket, current: .confirmed(viewer: "usr_3#6", generation: 6), currentEpoch: 0)
        let laterGenerationConfirmed = order.accepts(ticket, current: .confirmed(viewer: "usr_3#7", generation: 7), currentEpoch: 0)
        let earlierGenerationConfirmed = order.accepts(ticket, current: .confirmed(viewer: "usr_1#4", generation: 4), currentEpoch: 0)
        let laterUnconfirmed = order.accepts(ticket, current: .unconfirmed(generation: 7), currentEpoch: 0)
        let signedOut = order.accepts(ticket, current: .signedOut, currentEpoch: 0)
        #expect(stillUnconfirmed && sameGenerationConfirmed)
        #expect(!laterGenerationConfirmed && !earlierGenerationConfirmed && !laterUnconfirmed && !signedOut)
    }

    @Test func aSignedOutReadIsAcceptedOnlyWhileStillSignedOut() {
        var order = BookingReadOrder()
        let ticket = order.begin(scope: .signedOut, returnEpoch: 0)
        let stillOut = order.accepts(ticket, current: .signedOut, currentEpoch: 0)
        let confirmed = order.accepts(ticket, current: scopeA, currentEpoch: 0)
        let unconfirmed = order.accepts(ticket, current: .unconfirmed(generation: 4), currentEpoch: 0)
        #expect(stillOut && !confirmed && !unconfirmed)
    }

    @Test func onlyAConfirmedScopeHasAViewerForTheTokenlessAndEpochBookkeeping() {
        let confirmed = scopeA.viewer
        let unconfirmed = ReadScope.unconfirmed(generation: 4).viewer
        let out = ReadScope.signedOut.viewer
        #expect(confirmed == "usr_1#4" && unconfirmed == nil && out == nil)
    }

    @Test func aSuccessfulReadIsReturnedOnlyWhenTheGateAcceptsIt() {
        let kept = BookingReadGate.settle(Result<Int, APIError>.success(7), accepted: true)
        let dropped = BookingReadGate.settle(Result<Int, APIError>.success(7), accepted: false)
        guard case .value(let value) = kept else { Issue.record("expected a value"); return }
        guard case .dropped = dropped else { Issue.record("expected the read to be dropped"); return }
        #expect(value == 7)
    }

    @Test func aStaleUnauthorizedOrOrdinaryFailureIsDroppedSoItNeverReachesTheGenericHandler() {
        let unauthorized = APIError(code: "unauthorized", message: "Signed out", status: 401)
        let ordinary = APIError(code: "network", message: "Offline", status: 0)
        let staleUnauthorized = BookingReadGate.settle(Result<Int, APIError>.failure(unauthorized), accepted: false)
        let staleOrdinary = BookingReadGate.settle(Result<Int, APIError>.failure(ordinary), accepted: false)
        guard case .dropped = staleUnauthorized else { Issue.record("a stale 401 must be dropped"); return }
        guard case .dropped = staleOrdinary else { Issue.record("a stale ordinary error must be dropped"); return }
    }

    @Test func aFailureFromTheLatestAcceptedReadStillPropagatesItsError() {
        let unauthorized = APIError(code: "unauthorized", message: "Signed out", status: 401)
        let ordinary = APIError(code: "network", message: "Offline", status: 0)
        let latest401 = BookingReadGate.settle(Result<Int, APIError>.failure(unauthorized), accepted: true)
        let latestOrdinary = BookingReadGate.settle(Result<Int, APIError>.failure(ordinary), accepted: true)
        guard case .failure(let first) = latest401 else { Issue.record("a latest 401 must propagate"); return }
        guard case .failure(let second) = latestOrdinary else { Issue.record("a latest error must propagate"); return }
        #expect(first.code == "unauthorized" && second.code == "network")
    }

    private func state(at scope: ReadScope) -> CheckoutReturnState {
        var state = CheckoutReturnState()
        state.transition(to: scope)
        return state
    }

    private let viewerA = "usr_1#4"
    private let viewerB = "usr_2#5"

    @Test func tokenlessReadsLastForThePendingReturnAndTheRefreshAndNoLonger() {
        var state = state(at: scopeA)
        let beforeAnything = state.readsTokenless(bookingId: "bkg_1", viewer: viewerA)
        let noted = state.noteReturn(bookingId: "bkg_1", viewer: viewerA)
        let pending = state.readsTokenless(bookingId: "bkg_1", viewer: viewerA)
        let taken = state.takePending(bookingId: "bkg_1", viewer: viewerA)
        let afterTake = state.readsTokenless(bookingId: "bkg_1", viewer: viewerA)
        let token = state.beginRefresh(bookingId: "bkg_1", viewer: viewerA)
        let during = state.readsTokenless(bookingId: "bkg_1", viewer: viewerA)
        state.endRefresh(token)
        let after = state.readsTokenless(bookingId: "bkg_1", viewer: viewerA)
        #expect(!beforeAnything && noted && pending && taken && !afterTake && token != nil && during && !after)
    }

    @Test func anOldRefreshCompletingNeverInvalidatesANewerOverlappingRefresh() {
        var state = state(at: scopeA)
        let first = state.beginRefresh(bookingId: "bkg_1", viewer: viewerA)
        let second = state.beginRefresh(bookingId: "bkg_1", viewer: viewerA)
        state.endRefresh(first)
        let whileSecondRuns = state.readsTokenless(bookingId: "bkg_1", viewer: viewerA)
        state.endRefresh(second)
        let whenBothDone = state.readsTokenless(bookingId: "bkg_1", viewer: viewerA)
        #expect(first != second && whileSecondRuns && !whenBothDone)
    }

    @Test func endingTheSameRefreshTwiceOrANilTokenChangesNothing() {
        var state = state(at: scopeA)
        let first = state.beginRefresh(bookingId: "bkg_1", viewer: viewerA)
        let second = state.beginRefresh(bookingId: "bkg_1", viewer: viewerA)
        state.endRefresh(first)
        state.endRefresh(first)
        state.endRefresh(nil)
        let stillOwned = state.readsTokenless(bookingId: "bkg_1", viewer: viewerA)
        state.endRefresh(second)
        let afterBoth = state.readsTokenless(bookingId: "bkg_1", viewer: viewerA)
        #expect(stillOwned && !afterBoth)
    }

    @Test func anExplicitTransitionToAnotherConfirmedViewerClearsTheOldViewersStateAndTheNewViewerOwnsItsOwn() {
        var state = state(at: scopeA)
        state.noteReturn(bookingId: "bkg_1", viewer: viewerA)
        let oldRefresh = state.beginRefresh(bookingId: "bkg_1", viewer: viewerA)
        state.transition(to: scopeB)
        let newViewerRefresh = state.beginRefresh(bookingId: "bkg_1", viewer: viewerB)
        let oldPending = state.takePending(bookingId: "bkg_1", viewer: viewerA)
        let oldReads = state.readsTokenless(bookingId: "bkg_1", viewer: viewerA)
        let oldEpoch = state.epoch(bookingId: "bkg_1", viewer: viewerA)
        state.endRefresh(oldRefresh)
        let newStillOwned = state.readsTokenless(bookingId: "bkg_1", viewer: viewerB)
        #expect(newViewerRefresh != nil && !oldPending && !oldReads && oldEpoch == 0)
        #expect(newStillOwned)
    }

    @Test func aStaleNoteReturnIsRejectedAndNeverClearsTheCurrentViewersState() {
        var state = state(at: scopeB)
        state.noteReturn(bookingId: "bkg_1", viewer: viewerB)
        let refresh = state.beginRefresh(bookingId: "bkg_1", viewer: viewerB)
        let epochBefore = state.epoch(bookingId: "bkg_1", viewer: viewerB)
        let stale = state.noteReturn(bookingId: "bkg_1", viewer: viewerA)
        let epochAfter = state.epoch(bookingId: "bkg_1", viewer: viewerB)
        let refreshStillOwned = state.readsTokenless(bookingId: "bkg_1", viewer: viewerB)
        let pendingStillThere = state.takePending(bookingId: "bkg_1", viewer: viewerB)
        let staleEpoch = state.epoch(bookingId: "bkg_1", viewer: viewerA)
        #expect(!stale && refresh != nil)
        #expect(epochBefore == 1 && epochAfter == 1 && staleEpoch == 0)
        #expect(refreshStillOwned && pendingStillThere && state.current == scopeB)
    }

    @Test func aStaleTakePendingIsRejectedAndNeverClearsTheCurrentViewersState() {
        var state = state(at: scopeB)
        state.noteReturn(bookingId: "bkg_1", viewer: viewerB)
        let refresh = state.beginRefresh(bookingId: "bkg_1", viewer: viewerB)
        let stale = state.takePending(bookingId: "bkg_1", viewer: viewerA)
        let staleNil = state.takePending(bookingId: "bkg_1", viewer: nil)
        let refreshStillOwned = state.readsTokenless(bookingId: "bkg_1", viewer: viewerB)
        let epoch = state.epoch(bookingId: "bkg_1", viewer: viewerB)
        let pendingStillThere = state.takePending(bookingId: "bkg_1", viewer: viewerB)
        #expect(!stale && !staleNil && refresh != nil)
        #expect(refreshStillOwned && epoch == 1 && pendingStillThere && state.current == scopeB)
    }

    @Test func aStaleBeginRefreshIsRejectedAndNeverClearsTheCurrentViewersState() {
        var state = state(at: scopeB)
        state.noteReturn(bookingId: "bkg_1", viewer: viewerB)
        let current = state.beginRefresh(bookingId: "bkg_1", viewer: viewerB)
        let stale = state.beginRefresh(bookingId: "bkg_1", viewer: viewerA)
        let staleNil = state.beginRefresh(bookingId: "bkg_1", viewer: nil)
        let stillOwned = state.readsTokenless(bookingId: "bkg_1", viewer: viewerB)
        let epoch = state.epoch(bookingId: "bkg_1", viewer: viewerB)
        let pendingStillThere = state.takePending(bookingId: "bkg_1", viewer: viewerB)
        #expect(stale == nil && staleNil == nil && current != nil)
        #expect(stillOwned && epoch == 1 && pendingStillThere && state.current == scopeB)
    }

    @Test func anOldTokenReleaseIsInertAfterATransitionAndNeverEndsTheNewViewersRefresh() {
        var state = state(at: scopeA)
        let oldToken = state.beginRefresh(bookingId: "bkg_1", viewer: viewerA)
        state.transition(to: scopeB)
        let newToken = state.beginRefresh(bookingId: "bkg_1", viewer: viewerB)
        state.endRefresh(oldToken)
        state.endRefresh(oldToken)
        let stillOwned = state.readsTokenless(bookingId: "bkg_1", viewer: viewerB)
        state.endRefresh(newToken)
        let released = state.readsTokenless(bookingId: "bkg_1", viewer: viewerB)
        #expect(oldToken != newToken && stillOwned && !released)
    }

    @Test func aSignOutTransitionClearsEverythingAndEveryOldCallerIsRejected() {
        var state = state(at: scopeA)
        state.noteReturn(bookingId: "bkg_1", viewer: viewerA)
        let token = state.beginRefresh(bookingId: "bkg_1", viewer: viewerA)
        state.transition(to: .signedOut)
        let take = state.takePending(bookingId: "bkg_1", viewer: viewerA)
        let note = state.noteReturn(bookingId: "bkg_1", viewer: viewerA)
        let begin = state.beginRefresh(bookingId: "bkg_1", viewer: viewerA)
        let reads = state.readsTokenless(bookingId: "bkg_1", viewer: viewerA)
        let epoch = state.epoch(bookingId: "bkg_1", viewer: viewerA)
        state.endRefresh(token)
        #expect(!take && !note && begin == nil && !reads && epoch == 0 && state.current == .signedOut)
    }

    @Test func anUnconfirmedTransitionClearsEverythingAndNoViewerOwnsAnythingUntilItConfirms() {
        var state = state(at: scopeA)
        state.noteReturn(bookingId: "bkg_1", viewer: viewerA)
        state.transition(to: .unconfirmed(generation: 5))
        let oldNote = state.noteReturn(bookingId: "bkg_1", viewer: viewerA)
        let oldBegin = state.beginRefresh(bookingId: "bkg_1", viewer: viewerA)
        let oldReads = state.readsTokenless(bookingId: "bkg_1", viewer: viewerA)
        state.transition(to: scopeB)
        let oldTakeAfterConfirm = state.takePending(bookingId: "bkg_1", viewer: viewerA)
        let newNote = state.noteReturn(bookingId: "bkg_1", viewer: viewerB)
        #expect(!oldNote && oldBegin == nil && !oldReads && !oldTakeAfterConfirm && newNote)
    }

    @Test func repeatingTheSameTransitionKeepsTheCurrentViewersState() {
        var state = state(at: scopeA)
        state.noteReturn(bookingId: "bkg_1", viewer: viewerA)
        let token = state.beginRefresh(bookingId: "bkg_1", viewer: viewerA)
        state.transition(to: scopeA)
        let reads = state.readsTokenless(bookingId: "bkg_1", viewer: viewerA)
        let epoch = state.epoch(bookingId: "bkg_1", viewer: viewerA)
        state.endRefresh(token)
        #expect(reads && epoch == 1)
    }

    @Test func aFreshStateAcceptsNothingUntilItIsTransitionedToAConfirmedViewer() {
        var state = CheckoutReturnState()
        let note = state.noteReturn(bookingId: "bkg_1", viewer: viewerA)
        let begin = state.beginRefresh(bookingId: "bkg_1", viewer: viewerA)
        let take = state.takePending(bookingId: "bkg_1", viewer: viewerA)
        #expect(!note && begin == nil && !take && state.current == .signedOut)
    }

    @Test func tokensStayUniqueAcrossResetsSoALateEndNeverClearsANewerOwnerEvenWhenTheSameViewerReturns() {
        var state = state(at: scopeA)
        let firstStint = state.beginRefresh(bookingId: "bkg_1", viewer: viewerA)
        state.transition(to: scopeB)
        state.transition(to: scopeA)
        let secondStint = state.beginRefresh(bookingId: "bkg_1", viewer: viewerA)
        state.endRefresh(firstStint)
        let secondStillOwned = state.readsTokenless(bookingId: "bkg_1", viewer: viewerA)
        state.endRefresh(secondStint)
        let released = state.readsTokenless(bookingId: "bkg_1", viewer: viewerA)
        #expect(firstStint != nil && secondStint != nil && firstStint != secondStint)
        #expect(secondStillOwned && !released)
    }

    @Test func comingBackToAnEarlierViewerNeverRestoresItsOldPendingReturnOrEpoch() {
        var state = state(at: scopeA)
        state.noteReturn(bookingId: "bkg_1", viewer: viewerA)
        state.transition(to: scopeB)
        state.transition(to: scopeA)
        let pending = state.takePending(bookingId: "bkg_1", viewer: viewerA)
        let epoch = state.epoch(bookingId: "bkg_1", viewer: viewerA)
        #expect(!pending && epoch == 0)
    }

    @Test func staleCallsBeforeTheTransitionAreOrdinaryAndStaleCallsAfterItAreInertWithTheNewStateIntact() {
        var state = state(at: scopeA)
        let before = state.noteReturn(bookingId: "bkg_1", viewer: viewerA)
        let oldToken = state.beginRefresh(bookingId: "bkg_1", viewer: viewerA)
        state.transition(to: scopeB)
        let newNote = state.noteReturn(bookingId: "bkg_1", viewer: viewerB)
        let newToken = state.beginRefresh(bookingId: "bkg_1", viewer: viewerB)
        let staleNote = state.noteReturn(bookingId: "bkg_1", viewer: viewerA)
        let staleBegin = state.beginRefresh(bookingId: "bkg_1", viewer: viewerA)
        let staleTake = state.takePending(bookingId: "bkg_1", viewer: viewerA)
        state.endRefresh(oldToken)
        let newReads = state.readsTokenless(bookingId: "bkg_1", viewer: viewerB)
        let newEpoch = state.epoch(bookingId: "bkg_1", viewer: viewerB)
        let newPending = state.takePending(bookingId: "bkg_1", viewer: viewerB)
        state.endRefresh(newToken)
        #expect(before && oldToken != nil && newNote && newToken != nil)
        #expect(!staleNote && staleBegin == nil && !staleTake)
        #expect(newReads && newEpoch == 1 && newPending && state.current == scopeB)
    }

    @Test func theNewViewersCallsFirstThenTheOldViewersLateCallsLeaveTheNewStateIntact() {
        var state = state(at: scopeA)
        state.transition(to: scopeB)
        let newNote = state.noteReturn(bookingId: "bkg_1", viewer: viewerB)
        let newToken = state.beginRefresh(bookingId: "bkg_1", viewer: viewerB)
        let lateOldNote = state.noteReturn(bookingId: "bkg_1", viewer: viewerA)
        let lateOldTake = state.takePending(bookingId: "bkg_1", viewer: viewerA)
        let lateOldBegin = state.beginRefresh(bookingId: "bkg_1", viewer: viewerA)
        state.endRefresh(nil)
        let reads = state.readsTokenless(bookingId: "bkg_1", viewer: viewerB)
        let epoch = state.epoch(bookingId: "bkg_1", viewer: viewerB)
        #expect(newNote && newToken != nil && !lateOldNote && !lateOldTake && lateOldBegin == nil)
        #expect(reads && epoch == 1)
    }

    @Test func anOldTokenReleasedAfterAResetToSignedOutIsInertAndASignedInViewerAfterwardsIsUnaffected() {
        var state = state(at: scopeA)
        let oldToken = state.beginRefresh(bookingId: "bkg_1", viewer: viewerA)
        state.transition(to: .signedOut)
        state.endRefresh(oldToken)
        state.transition(to: scopeB)
        let newToken = state.beginRefresh(bookingId: "bkg_1", viewer: viewerB)
        state.endRefresh(oldToken)
        let stillOwned = state.readsTokenless(bookingId: "bkg_1", viewer: viewerB)
        #expect(oldToken != newToken && stillOwned)
    }

    @Test func theReturnEpochCountsAcceptedReturnsPerViewerAndBooking() {
        var state = state(at: scopeA)
        let zero = state.epoch(bookingId: "bkg_1", viewer: viewerA)
        state.noteReturn(bookingId: "bkg_1", viewer: viewerA)
        let one = state.epoch(bookingId: "bkg_1", viewer: viewerA)
        state.noteReturn(bookingId: "bkg_1", viewer: viewerA)
        let two = state.epoch(bookingId: "bkg_1", viewer: viewerA)
        let otherBooking = state.epoch(bookingId: "bkg_2", viewer: viewerA)
        #expect(zero == 0 && one == 1 && two == 2 && otherBooking == 0)
    }

    private func recorded(_ file: String) throws -> BookingDetail {
        let match = FixtureTests.fixtures.first(where: { $0.file == file })
        let fixture = try #require(match)
        return try FixtureTests.decode(fixture.data, as: BookingDetail.self)
    }

    @Test func theRecordedPaidOwnerBookingRendersItsPaidLineAndItsServerHeadlineAloneIsNotPaidProof() throws {
        let detail = try recorded("bookings.get.player.json")
        let shown = BookingPaymentLines.make(detail)
        let text = BookingHeadlineText.make(detail)
        let expectedPaid = VamoFormat.paidLine(paidCents: detail.paidCents, refundedCents: detail.refundedCents)
        #expect(detail.access == "owner" && detail.booking.status == "confirmed" && detail.booking.paymentStatus == "paid")
        #expect(shown.paid == expectedPaid && expectedPaid != nil)
        #expect(text.title == detail.headline.title && text.title == "You’re booked")
    }

    @Test func theRecordedFailedCardBookingRendersNoPaidLineAndTheServersDeclinedHeadline() throws {
        let detail = try recorded("bookings.get.player.how-to-pay-card-first.json")
        let shown = BookingPaymentLines.make(detail)
        let text = BookingHeadlineText.make(detail)
        #expect(detail.booking.paymentStatus == "failed" && detail.paidCents == 0 && detail.refundedCents == 0)
        #expect(shown.paid == nil && shown.external == nil && shown.credit == nil)
        #expect(text.title.hasPrefix("Card didn’t go through"))
    }

    @Test func theRecordedUnpaidOrderBookingShowsTheServersWaitHeadlineAndNoPaidLine() throws {
        let detail = try recorded("bookings.get.parent.order.json")
        let shown = BookingPaymentLines.make(detail)
        let text = BookingHeadlineText.make(detail)
        #expect(detail.booking.paymentStatus == "due" && detail.paidCents == 0 && detail.headline.tone == "wait")
        #expect(shown.paid == nil)
        #expect(text.title == detail.headline.title)
    }

    @Test func theHeadlineSubtitleIsTheServersSummaryOrPlayerAndSessionWithoutAnyClientRelabeling() {
        let summary = BookingHeadlineText.make(title: "You’re booked", body: "x", summaryText: "Mia · Orange ball · Sat", playerName: "Mia", sessionTitle: "Orange ball")
        let plain = BookingHeadlineText.make(title: "You’re booked", body: nil, summaryText: nil, playerName: "Mia", sessionTitle: "Orange ball")
        let withBody = BookingHeadlineText.make(title: "You’re booked", body: "pay Alex", summaryText: nil, playerName: "Mia", sessionTitle: "Orange ball")
        #expect(summary.subtitle == "Mia · Orange ball · Sat")
        #expect(plain.subtitle == "Mia · Orange ball")
        #expect(withBody.subtitle == "Mia · Orange ball · pay Alex")
    }

    @Test func anOrderMemberWithAPriorPaymentKeepsItsHistoricalPaidLine() {
        let memberPaidEarlier = lines(paid: 2000, status: "paid")
        let expected = VamoFormat.paidLine(paidCents: 2000, refundedCents: 0)
        #expect(memberPaidEarlier.paid == expected && expected != nil)
    }

    @Test func ownerReappearingMidCheckoutEndsOnce() {
        var tracker = CheckoutTracker()
        let id = UUID()
        #expect(tracker.begin(id, expected: active, currentViewer: "usr_1#4") == .started)
        #expect(tracker.begin(id, expected: active, currentViewer: "usr_1#4") == .duplicate)
        let done = tracker.complete(id, end: .cancelled, viewer: "usr_1#4")
        #expect(done == .closed(.cancelled))
        #expect(tracker.complete(id, end: .cancelled, viewer: "usr_1#4") == nil)
        #expect(tracker.hasFinished(id))
    }

    @Test func pollStopsAtTheFirstSettledRead() async {
        var reads = 0
        let states: [PaidReadback.State] = [.pending, .pending, .confirmedPaid, .confirmedPaid]
        let end = await CheckoutPoll.untilSettled(fetch: { reads += 1; return states[min(reads - 1, states.count - 1)] }, sleep: {})
        #expect(end == .confirmedPaid)
        #expect(reads == 3)
    }

    @Test func pollGivesUpAfterFourPendingReads() async {
        var reads = 0
        let end = await CheckoutPoll.untilSettled(fetch: { () -> PaidReadback.State in reads += 1; return .pending }, sleep: {})
        #expect(end == .pending)
        #expect(reads == 4)
    }
}
