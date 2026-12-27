import Foundation
import Testing
@testable import VamoKit

struct ClaimRefusalTests {
    private func refusal(reason: String?, code: String = "conflict", status: Int = 409) -> APIError {
        let details = reason.map { JSONValue.object(["reason": .string($0)]) }
        return APIError(code: code, message: "Not now.", status: status, details: details)
    }

    @Test func onlyAConflictWithTheExactCardCheckoutPendingReasonIsTheRefusal() {
        let exact = ClaimRefusal.classify(refusal(reason: "card_checkout_pending"))
        let others = [
            "card_checkout_pending ", " card_checkout_pending", "Card_Checkout_Pending", "card_checkout_pendingX", "card_checkout", "pending",
            "claim_pending", "nothing_owed", "coach_cannot_take_cards", "booking_other_account", "",
        ].map { ClaimRefusal.classify(refusal(reason: $0)) }
        let missing = ClaimRefusal.classify(refusal(reason: nil))
        #expect(exact == .cardCheckoutPending)
        #expect(others == [ClaimRefusal](repeating: .other, count: others.count))
        #expect(missing == .other)
    }

    @Test func theStatusAndTheCodeMustBothBeAConflictAsWellAsTheReason() {
        let badRequest = ClaimRefusal.classify(refusal(reason: "card_checkout_pending", code: "conflict", status: 400))
        let serverError = ClaimRefusal.classify(refusal(reason: "card_checkout_pending", code: "conflict", status: 500))
        let zeroStatus = ClaimRefusal.classify(refusal(reason: "card_checkout_pending", code: "conflict", status: 0))
        let otherCode = ClaimRefusal.classify(refusal(reason: "card_checkout_pending", code: "bad_request", status: 409))
        let upperCode = ClaimRefusal.classify(refusal(reason: "card_checkout_pending", code: "Conflict", status: 409))
        let unauthorized = ClaimRefusal.classify(refusal(reason: "card_checkout_pending", code: "unauthorized", status: 401))
        let network = ClaimRefusal.classify(refusal(reason: "card_checkout_pending", code: "network", status: 0))
        #expect(badRequest == .other && serverError == .other && zeroStatus == .other)
        #expect(otherCode == .other && upperCode == .other && unauthorized == .other && network == .other)
    }

    @Test func aConflictWithoutTheReasonUnderTheReasonKeyIsNotTheRefusal() {
        let noDetails = ClaimRefusal.classify(APIError(code: "conflict", message: "Card payment is pending.", status: 409))
        let otherKey = ClaimRefusal.classify(APIError(code: "conflict", message: "x", status: 409, details: .object(["why": .string("card_checkout_pending")])))
        let notAString = ClaimRefusal.classify(APIError(code: "conflict", message: "x", status: 409, details: .object(["reason": .bool(true)])))
        let otherReason = ClaimRefusal.classify(refusal(reason: "claim_pending"))
        let superseded = ClaimRefusal.classify(.superseded)
        #expect(noDetails == .other && otherKey == .other && notAString == .other)
        #expect(otherReason == .other && superseded == .other)
    }

    @Test func theInlineLineIsExactlyTheApprovedSentenceAndTheReasonConstantIsTheTypedReason() {
        #expect(ClaimRefusal.cardCheckoutPendingLine == "Your card payment is still processing.")
        #expect(ClaimRefusal.cardCheckoutPendingReason == "card_checkout_pending")
        #expect(!ClaimRefusal.cardCheckoutPendingLine.contains("\n"))
    }

    @Test func aLateResultIsAcceptedOnlyForTheSameConfirmedViewerAndGeneration() {
        let same = ClaimNotice.accepts(capturedViewer: "usr_1#4", currentViewer: "usr_1#4")
        let otherUser = ClaimNotice.accepts(capturedViewer: "usr_1#4", currentViewer: "usr_2#4")
        let newGeneration = ClaimNotice.accepts(capturedViewer: "usr_1#4", currentViewer: "usr_1#5")
        let signedOutNow = ClaimNotice.accepts(capturedViewer: "usr_1#4", currentViewer: nil)
        let unconfirmedAtStart = ClaimNotice.accepts(capturedViewer: nil, currentViewer: "usr_1#4")
        let neverConfirmed = ClaimNotice.accepts(capturedViewer: nil, currentViewer: nil)
        #expect(same)
        #expect(!otherUser && !newGeneration && !signedOutNow && !unconfirmedAtStart && !neverConfirmed)
    }

    private func key(reload: Int = 3, banner: String = "You’re not booked yet|wait|held|due|", controls: Bool = true, booking: String = "bkg_a", order: String? = nil, viewer: String? = "usr_1#4") -> ClaimRenderKey {
        ClaimRenderKey(reloadGeneration: reload, banner: banner, controlsPresent: controls, bookingId: booking, orderId: order, viewer: viewer)
    }

    @Test func aNoticeIsCreatedOnlyWhenTheViewerCapturedAtDispatchIsStillTheCurrentViewer() {
        let made = ClaimNotice.make(key: key(), currentViewer: "usr_1#4")
        let madeForOrder = ClaimNotice.make(key: key(order: "ord_1"), currentViewer: "usr_1#4")
        let otherUser = ClaimNotice.make(key: key(), currentViewer: "usr_2#4")
        let nextGeneration = ClaimNotice.make(key: key(), currentViewer: "usr_1#5")
        let signedOutNow = ClaimNotice.make(key: key(), currentViewer: nil)
        let unconfirmedAtDispatch = ClaimNotice.make(key: key(viewer: nil), currentViewer: nil)
        let unconfirmedThenConfirmed = ClaimNotice.make(key: key(viewer: nil), currentViewer: "usr_1#4")
        #expect(made == ClaimNotice(key: key()))
        #expect(madeForOrder == ClaimNotice(key: key(order: "ord_1")))
        #expect(otherUser == nil && nextGeneration == nil && signedOutNow == nil)
        #expect(unconfirmedAtDispatch == nil && unconfirmedThenConfirmed == nil)
    }

    @Test func aNoticeIsVisibleOnlyAgainstTheExactKeyTheCurrentBodyComputes() {
        let notice = ClaimNotice(key: key(order: "ord_1"))
        let same = notice.isVisible(for: key(order: "ord_1"))
        let reloaded = notice.isVisible(for: key(reload: 4, order: "ord_1"))
        let bannerChanged = notice.isVisible(for: key(banner: "You’re booked|good|confirmed|paid|", order: "ord_1"))
        let controlsLost = notice.isVisible(for: key(controls: false, order: "ord_1"))
        let otherBooking = notice.isVisible(for: key(booking: "bkg_b", order: "ord_1"))
        let otherOrder = notice.isVisible(for: key(order: "ord_2"))
        let orderGone = notice.isVisible(for: key(order: nil))
        let otherViewer = notice.isVisible(for: key(order: "ord_1", viewer: "usr_2#4"))
        let nextGeneration = notice.isVisible(for: key(order: "ord_1", viewer: "usr_1#5"))
        let signedOut = notice.isVisible(for: key(order: "ord_1", viewer: nil))
        #expect(same)
        #expect(!reloaded && !bannerChanged && !controlsLost)
        #expect(!otherBooking && !otherOrder && !orderGone)
        #expect(!otherViewer && !nextGeneration && !signedOut)
    }

    @Test func aResponseThatLagsBehindFreshDataIsHiddenAndSilentBeforeAnyInvalidationRuns() {
        let dispatch = key()
        let notice = ClaimNotice(key: dispatch)
        let freshRenders: [(String, ClaimRenderKey)] = [
            ("reload rendered", key(reload: 4)),
            ("banner rendered", key(banner: "Charging your card…|wait|held|charging|")),
            ("controls rendered away", key(controls: false)),
            ("booking rendered", key(booking: "bkg_b")),
            ("order rendered", key(order: "ord_1")),
            ("viewer rendered", key(viewer: "usr_2#4")),
            ("sign-in generation rendered", key(viewer: "usr_1#5")),
            ("signed out rendered", key(viewer: nil)),
        ]
        let visible = freshRenders.map { notice.isVisible(for: $0.1) }
        let speaks = freshRenders.filter { notice.isVisible(for: $0.1) }.map { $0.0 }
        #expect(visible == [Bool](repeating: false, count: freshRenders.count))
        #expect(speaks.isEmpty)
        #expect(notice.isVisible(for: dispatch))
    }

    @Test func theReloadGenerationNeverGoesBackSoALaggedNoticeCannotReappearButABannerThatReturnsNeedsTheSecondGuard() {
        let bannerA = "You’re not booked yet|wait|held|due|"
        let bannerB = "Charging your card…|wait|held|charging|"
        let notice = ClaimNotice(key: key(banner: bannerA))
        let whileB = notice.isVisible(for: key(banner: bannerB))
        let backToA = notice.isVisible(for: key(banner: bannerA))
        var gate = ClaimAttemptGate()
        let attempt = gate.begin()
        gate.invalidate()
        let secondGuard = gate.accepts(attempt, viewActive: true, controlsPresent: true)
        let laterReload = notice.isVisible(for: key(reload: 4, banner: bannerA))
        #expect(!whileB)
        #expect(backToA)
        #expect(!secondGuard)
        #expect(!laterReload)
    }

    @Test func aLateRefusalIsAppliedOnlyToTheCurrentAttemptOfAnActiveViewWithItsControlsStillPresent() {
        var gate = ClaimAttemptGate()
        let attempt = gate.begin()
        let live = gate.accepts(attempt, viewActive: true, controlsPresent: true)
        let inactive = gate.accepts(attempt, viewActive: false, controlsPresent: true)
        let controlsLost = gate.accepts(attempt, viewActive: true, controlsPresent: false)
        #expect(live)
        #expect(!inactive && !controlsLost)
    }

    @Test func everyInvalidationEventStopsAnOlderAttemptFromAppearingOrSpeakingLate() {
        let events = ["navigation away", "reload completed", "banner changed", "viewer or generation changed", "booking changed", "order changed", "controls lost"]
        var rejected: [Bool] = []
        for _ in events {
            var gate = ClaimAttemptGate()
            let attempt = gate.begin()
            gate.invalidate()
            rejected.append(!gate.accepts(attempt, viewActive: true, controlsPresent: true))
        }
        #expect(rejected == [Bool](repeating: true, count: events.count))
    }

    @Test func aNewerAttemptSupersedesAnOlderOneAndInvalidationNeverRewindsTheGeneration() {
        var gate = ClaimAttemptGate()
        let first = gate.begin()
        let second = gate.begin()
        let olderAfterNewer = gate.accepts(first, viewActive: true, controlsPresent: true)
        let newerLive = gate.accepts(second, viewActive: true, controlsPresent: true)
        gate.invalidate()
        let newerAfterInvalidate = gate.accepts(second, viewActive: true, controlsPresent: true)
        let third = gate.begin()
        let thirdLive = gate.accepts(third, viewActive: true, controlsPresent: true)
        let oldAgain = gate.accepts(first, viewActive: true, controlsPresent: true)
        #expect(!olderAfterNewer && newerLive && !newerAfterInvalidate && thirdLive && !oldAgain)
        #expect(first < second && second < third)
    }

    @Test func aViewerOrGenerationChangeDuringTheRequestMakesNoNoticeEvenWhenTheAttemptIsStillCurrent() {
        var gate = ClaimAttemptGate()
        let attempt = gate.begin()
        let currentAttempt = gate.accepts(attempt, viewActive: true, controlsPresent: true)
        let changedViewer = ClaimNotice.make(key: key(), currentViewer: "usr_2#4")
        let changedGeneration = ClaimNotice.make(key: key(), currentViewer: "usr_1#5")
        let signedOut = ClaimNotice.make(key: key(), currentViewer: nil)
        #expect(currentAttempt)
        #expect(changedViewer == nil && changedGeneration == nil && signedOut == nil)
    }

    @Test func theIPaidControlsArePresentOnlyForANonProviderNotChargingBookingWithASendableMethod() {
        let present = ClaimControls.present(access: "owner", paymentStatus: "due", canMarkSent: true, hasVenmo: true, hasZelle: false)
        let zelleOnly = ClaimControls.present(access: "owner", paymentStatus: "due", canMarkSent: true, hasVenmo: false, hasZelle: true)
        let cashOnly = ClaimControls.present(access: "owner", paymentStatus: "due", canMarkSent: true, hasVenmo: false, hasZelle: false)
        let cannotMark = ClaimControls.present(access: "owner", paymentStatus: "due", canMarkSent: false, hasVenmo: true, hasZelle: true)
        let provider = ClaimControls.present(access: "provider", paymentStatus: "due", canMarkSent: true, hasVenmo: true, hasZelle: true)
        let charging = ClaimControls.present(access: "owner", paymentStatus: "charging", canMarkSent: true, hasVenmo: true, hasZelle: true)
        #expect(present && zelleOnly)
        #expect(!cashOnly && !cannotMark && !provider && !charging)
    }

    @Test func theCardAndTheGuardShareOneIPaidEligibilityRule() {
        var disagreements: [String] = []
        for canMarkSent in [false, true] {
            for venmo in [false, true] {
                for zelle in [false, true] {
                    for cash in [false, true] {
                        let order = [venmo ? "venmo" : nil, zelle ? "zelle" : nil, cash ? "cash" : nil].compactMap { $0 }
                        let sendable = order.filter { $0 != "cash" }
                        let legacyCardRule = canMarkSent && !sendable.isEmpty
                        let shared = ClaimControls.cardShowsIPaid(canMarkSent: canMarkSent, hasVenmo: venmo, hasZelle: zelle)
                        let guardRule = ClaimControls.present(access: "owner", paymentStatus: "due", canMarkSent: canMarkSent, hasVenmo: venmo, hasZelle: zelle)
                        if legacyCardRule != shared || shared != guardRule { disagreements.append("\(canMarkSent)/\(venmo)/\(zelle)/\(cash)") }
                    }
                }
            }
        }
        #expect(disagreements.isEmpty)
    }

    @Test func theNoticeAnchorFollowsTheControlThatWasUsedAndFallsBackBelowTheDisclosureWhenItIsCollapsed() {
        let primary = ClaimNoticeAnchor.resolve(sentFrom: "howToPay.sent", expanded: false)
        let primaryExpanded = ClaimNoticeAnchor.resolve(sentFrom: "howToPay.sent", expanded: true)
        let optionOpen = ClaimNoticeAnchor.resolve(sentFrom: "howToPay.sent.venmo", expanded: true)
        let optionOther = ClaimNoticeAnchor.resolve(sentFrom: "howToPay.sent.zelle", expanded: true)
        let optionClosed = ClaimNoticeAnchor.resolve(sentFrom: "howToPay.sent.venmo", expanded: false)
        #expect(primary == "howToPay.sent" && primaryExpanded == "howToPay.sent")
        #expect(optionOpen == "howToPay.sent.venmo" && optionOther == "howToPay.sent.zelle")
        #expect(optionClosed == "howToPay.disclosure")
        #expect(ClaimNoticeAnchor.primary == "howToPay.sent" && ClaimNoticeAnchor.optionPrefix == "howToPay.sent." && ClaimNoticeAnchor.disclosure == "howToPay.disclosure")
    }

    static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("BookingScreen.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) throws -> String {
        let root = try #require(appSources)
        return try String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test func theAppSourceAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        let present = Self.appSources != nil
        print("F1 WIRING gate: required=\(required) appSourcesPresent=\(present)")
        #expect(present || !required)
    }

    @Test(.enabled(if: ClaimRefusalTests.appSources != nil)) func bothBookingPathsRecordTheClaimThroughTheOneGuardedHelperThatNeverSpeaks() throws {
        let booking = try Self.source("BookingScreen.swift")
        let markSent = Self.section(of: booking, from: "private func markSent(", to: "private func payBalance(")
        let helper = Self.section(of: booking, from: "private func recordClaim<T>", to: "private func markSent(")
        print("F1 WIRING executed: BookingScreen chars=\(booking.count) markSent chars=\(markSent.count) helper chars=\(helper.count)")
        let orderThroughHelper = markSent.contains("await recordClaim({ () async throws(APIError) in try await session.api.run(.markOrderSent")
        let directThroughHelper = markSent.contains("await recordClaim({ () async throws(APIError) in try await session.api.run(.markBookingSent")
        let neverPlainRun = !markSent.contains("await run(")
        let capturesInitiator = helper.contains("let dispatchKey = currentRenderKey")
        let beginsAttempt = helper.contains("let attempt = claimGate.begin()")
        let helperClassifies = helper.contains("ClaimRefusal.classify(error) == .cardCheckoutPending") && helper.contains("refresh: false")
        let helperNeverReloads = !helper.contains("reload()") && !helper.contains("toasts.error")
        let guardsEverything = helper.contains("guard !Task.isCancelled, claimGate.accepts(attempt, viewActive: viewActive, controlsPresent: controlsLive),")
            && helper.contains("let notice = ClaimNotice.make(key: dispatchKey, currentViewer: checkoutScope(session)) else { return nil }")
        let helperNeverSpeaks = !helper.contains("AccessibilityNotification")
        let runnerUnchanged = booking.contains("private func run<T>(_ action: @MainActor () async throws(APIError) -> T, resolveError: ((APIError) -> String)? = nil) async -> T? {\n        busy = true\n        defer { busy = false }\n        return await perform(session, toasts, resolveError: resolveError, action)")
        #expect(!markSent.isEmpty && !helper.isEmpty)
        #expect(orderThroughHelper)
        #expect(directThroughHelper)
        #expect(neverPlainRun)
        #expect(capturesInitiator)
        #expect(beginsAttempt)
        #expect(helperClassifies)
        #expect(helperNeverReloads)
        #expect(guardsEverything)
        #expect(helperNeverSpeaks)
        #expect(runnerUnchanged)
    }

    @Test(.enabled(if: ClaimRefusalTests.appSources != nil)) func theAnnouncementFollowsTheVisibleNoticeAndEveryClearEventInvalidatesTheAttempt() throws {
        let booking = try Self.source("BookingScreen.swift")
        let announcements = booking.components(separatedBy: "AccessibilityNotification.Announcement(").count - 1
        let speaksOnVisibleChange = booking.contains(".onChange(of: visibleClaimNotice) { _, line in\n            if let line, viewActive { AccessibilityNotification.Announcement(line).post() }\n        }")
        let loadCounts = Self.section(of: booking, from: "case .value(let detail):", to: "case .failure(let error): throw error")
        let countsAcceptedReads = loadCounts.contains("reloadsCompleted += 1")
        let banner = Self.section(of: booking, from: ".onChange(of: bannerKey)", to: ".onChange(of: iPaidControlsPresent")
        let bannerInvalidates = banner.contains("invalidateClaim()")
        let controlHook = Self.section(of: booking, from: ".onChange(of: iPaidControlsPresent, initial: true)", to: ".onChange(of: checkoutScope(session))")
        let controlsTracked = controlHook.contains("controlsLive = present") && controlHook.contains("if !present { invalidateClaim() }")
        let viewerInvalidates = booking.contains(".onChange(of: checkoutScope(session)) { _, _ in invalidateClaim() }")
        let bookingInvalidates = booking.contains(".onChange(of: booking.id) { _, _ in invalidateClaim() }")
        let orderInvalidates = booking.contains(".onChange(of: detail.order?.id) { _, _ in invalidateClaim() }")
        let reloadInvalidates = booking.contains(".onChange(of: reloadsCompleted) { _, _ in invalidateClaim() }")
        let appearance = booking.contains(".onAppear { viewActive = true; readJustBooked() }") && booking.contains(".onDisappear {\n            viewActive = false\n            invalidateClaim()\n        }")
        let invalidator = booking.contains("private func invalidateClaim() {\n        claimGate.invalidate()\n        claimNotice = nil\n    }")
        let boundVisibility = booking.contains("guard let claimNotice, claimNotice.isVisible(for: currentRenderKey) else { return nil }")
        let renderKey = Self.section(of: booking, from: "private var currentRenderKey: ClaimRenderKey {", to: "private var visibleClaimNotice")
        let keyHasEverySource = renderKey.contains("reloadGeneration: reloadsCompleted") && renderKey.contains("banner: bannerKey") && renderKey.contains("controlsPresent: iPaidControlsPresent")
            && renderKey.contains("bookingId: detail.booking.id") && renderKey.contains("orderId: detail.order?.id") && renderKey.contains("viewer: checkoutScope(session)")
        let startClears = Self.section(of: booking, from: "private func recordClaim<T>", to: "busy = true").contains("claimNotice = nil")
        let passesVisibleNotice = booking.contains("inlineNotice: visibleClaimNotice,")
        let controlsMirror = booking.contains("ClaimControls.present(access: detail.access, paymentStatus: detail.booking.paymentStatus, canMarkSent: how.canMarkSent,")
        print("F1 WIRING executed: announcements=\(announcements) invalidation hooks anchored")
        #expect(announcements == 1)
        #expect(speaksOnVisibleChange)
        #expect(countsAcceptedReads)
        #expect(bannerInvalidates)
        #expect(controlsTracked)
        #expect(viewerInvalidates)
        #expect(bookingInvalidates)
        #expect(orderInvalidates)
        #expect(reloadInvalidates)
        #expect(appearance)
        #expect(invalidator)
        #expect(boundVisibility)
        #expect(keyHasEverySource)
        #expect(startClears)
        #expect(passesVisibleNotice)
        #expect(controlsMirror)
    }

    @Test(.enabled(if: ClaimRefusalTests.appSources != nil)) func theSharedCardShowsOneNoticeBelowTheUsedControlUsesTheSharedEligibilityAndOtherScreensKeepTheirDefaults() throws {
        let card = try Self.source("PaymentViews.swift")
        let event = try Self.source("EventSignup.swift")
        let booking = try Self.source("BookingScreen.swift")
        let defaultIsNil = card.contains("var inlineNotice: String? = nil")
        let shownOnlyAtTheResolvedAnchor = card.contains("if let inlineNotice, ClaimNoticeAnchor.resolve(sentFrom: sentFrom, expanded: othersExpanded) == id {")
        let noCardEndBlock = !card.contains("if let inlineNotice {")
        let placements = card.components(separatedBy: "noticeLine(below: ").count - 1
        let oneText = card.components(separatedBy: "howToPay.cardPending").count - 1
        let everySendNamesItsControl = !card.contains("send(method)") && !card.contains("send(sendable[0])") && card.contains("send(method, from: id)")
        let disclosureIsObserved = card.contains("DisclosureGroup(isExpanded: $othersExpanded)")
        let sharedEligibility = card.contains("private var showsIPaid: Bool { ClaimControls.cardShowsIPaid(canMarkSent: how.canMarkSent, hasVenmo: how.venmo != nil, hasZelle: how.zelle != nil) }")
        let usesSharedEligibility = card.contains("!showsIPaid && anotherWay == nil") && card.contains("if directPayEnabled, !(how.payNow && collapse) && showsIPaid {")
        let noLegacyRule = !card.contains("how.canMarkSent && !sendable.isEmpty")
        let eventCall = Self.section(of: event, from: "HowToPayCard(", to: ".listRowInsets")
        let eventUnaffected = !eventCall.isEmpty && !eventCall.contains("inlineNotice")
        let callers = booking.components(separatedBy: "HowToPayCard(").count - 1
        print("F1 WIRING executed: noticePlacements=\(placements) noticeTexts=\(oneText) HowToPayCard callers in BookingScreen=\(callers) eventCallChars=\(eventCall.count)")
        #expect(defaultIsNil)
        #expect(shownOnlyAtTheResolvedAnchor)
        #expect(noCardEndBlock)
        #expect(placements == 4)
        #expect(oneText == 1)
        #expect(everySendNamesItsControl)
        #expect(disclosureIsObserved)
        #expect(sharedEligibility)
        #expect(usesSharedEligibility)
        #expect(noLegacyRule)
        #expect(eventUnaffected)
        #expect(callers == 1)
    }

    @Test(.enabled(if: ClaimRefusalTests.appSources != nil)) func bothDirectMarkSentBranchesToastTheSharedDoneMessage() throws {
        let booking = try Self.source("BookingScreen.swift")
        let bookingSent = Self.section(of: booking, from: "private func markSent(", to: "private func payBalance(")
        let event = try Self.source("EventSignup.swift")
        let eventSent = Self.section(of: event, from: "private func markSent(", to: "private func cancel(")
        let bookingToasts = bookingSent.contains("toasts.success(PackPay.doneMessage(method: method,")
        let eventToasts = eventSent.contains("toasts.success(PackPay.doneMessage(method: method,")
        print("F1 WIRING executed: bookingMarkSentToasts=\(bookingToasts) eventMarkSentToasts=\(eventToasts)")
        #expect(!bookingSent.isEmpty && !eventSent.isEmpty)
        #expect(bookingToasts)
        #expect(eventToasts)
    }
}
