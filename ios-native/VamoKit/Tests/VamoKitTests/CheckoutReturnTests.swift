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

    @Test func thePaidFlagInTheUrlNeverChangesTheVerdict() {
        let withFlag = verdict("vamoverse://b/bkg_abc123?t=sig&paid=1")
        let withoutFlag = verdict("vamoverse://b/bkg_abc123?t=sig")
        let falseFlag = verdict("vamoverse://b/bkg_abc123?t=sig&paid=0")
        #expect(withFlag == .accepted && withoutFlag == .accepted && falseFlag == .accepted)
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

    @Test func aCheckoutCanOnlyBeStartedOnce() {
        var tracker = CheckoutTracker()
        let first = tracker.begin(page, expected: active)
        let again = tracker.begin(page, expected: active)
        #expect(first && !again)
    }

    @Test func anAcceptedReturnIsHandledOnceAndALaterCopyIsIgnored() {
        var tracker = CheckoutTracker()
        _ = tracker.begin(page, expected: active)
        let first = tracker.complete(page, url: url, viewer: "usr_1#4")
        let second = tracker.complete(page, url: url, viewer: "usr_1#4")
        let cancelledAfter = tracker.complete(page, url: nil, viewer: "usr_1#4")
        #expect(first == .returned(url))
        #expect(second == nil && cancelledAfter == nil)
        #expect(tracker.hasFinished(page))
    }

    @Test func aCancelledOrFailedSessionClosesWithoutAReturn() {
        var tracker = CheckoutTracker()
        _ = tracker.begin(page, expected: active)
        let result = tracker.complete(page, url: nil, viewer: "usr_1#4")
        #expect(result == .closed)
    }

    @Test func aReturnForAnotherBookingOrAForeignUrlClosesWithoutAReturn() {
        var other = CheckoutTracker()
        var foreign = CheckoutTracker()
        _ = other.begin(page, expected: active)
        _ = foreign.begin(page, expected: active)
        let otherResult = other.complete(page, url: URL(string: "vamoverse://b/bkg_other?t=x")!, viewer: "usr_1#4")
        let foreignResult = foreign.complete(page, url: URL(string: "https://evil.example/b/bkg_abc123")!, viewer: "usr_1#4")
        #expect(otherResult == .closed)
        #expect(foreignResult == .closed)
    }

    @Test func aReturnAfterTheViewerOrSignInGenerationChangedIsRefused() {
        var tracker = CheckoutTracker()
        _ = tracker.begin(page, expected: active)
        let result = tracker.complete(page, url: url, viewer: "usr_1#5")
        #expect(result == .refused)
    }

    @Test func aCheckoutWithoutAnExpectationKeepsTodaysBehavior() {
        var returned = CheckoutTracker()
        var closed = CheckoutTracker()
        _ = returned.begin(page, expected: nil)
        _ = closed.begin(page, expected: nil)
        let any = URL(string: "vamoverse://r/reg_1?t=x")!
        let anyResult = returned.complete(page, url: any, viewer: nil)
        let nilResult = closed.complete(page, url: nil, viewer: nil)
        #expect(anyResult == .returned(any))
        #expect(nilResult == .closed)
    }

    @Test func aDeepLinkMatchesOnlyTheInFlightCheckoutThatExpectsIt() {
        var tracker = CheckoutTracker()
        _ = tracker.begin(page, expected: active)
        let match = tracker.match(url, viewer: "usr_1#4")
        let otherBooking = tracker.match(URL(string: "vamoverse://b/bkg_other")!, viewer: "usr_1#4")
        let otherViewer = tracker.match(url, viewer: "usr_2#1")
        let legacy = CheckoutTracker().match(url, viewer: "usr_1#4")
        #expect(match == page)
        #expect(otherBooking == nil && otherViewer == nil && legacy == nil)
    }

    @Test func aFinishedCheckoutNoLongerMatchesADeepLink() {
        var tracker = CheckoutTracker()
        _ = tracker.begin(page, expected: active)
        _ = tracker.complete(page, url: url, viewer: "usr_1#4")
        #expect(tracker.match(url, viewer: "usr_1#4") == nil)
    }

    @Test func aCheckoutWithoutAnExpectationNeverMatchesADeepLink() {
        var tracker = CheckoutTracker()
        _ = tracker.begin(page, expected: nil)
        #expect(tracker.match(url, viewer: "usr_1#4") == nil)
    }
}
