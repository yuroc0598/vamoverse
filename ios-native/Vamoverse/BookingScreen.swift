import SwiftUI
import VamoKit

struct BookingScreen: View {
    let bookingId: String
    let token: String?
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @State private var reads = BookingReadBox()
    @State private var reloadsCompleted = 0

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            let scope = checkoutReadScope(session)
            let ticket = reads.order.begin(scope: scope, returnEpoch: navigator.returnEpoch(bookingId: bookingId, viewer: scope.viewer))
            let afterReturn = navigator.readsTokenless(bookingId: bookingId, viewer: scope.viewer)
            let result = await attempt { () async throws(APIError) -> BookingDetail in
                try await session.api.run(.getBooking, PaidReadback.renderInput(bookingId: bookingId, token: token, afterAcceptedReturn: afterReturn))
            }
            let now = checkoutReadScope(session)
            let accepted = reads.order.accepts(ticket, current: now, currentEpoch: navigator.returnEpoch(bookingId: bookingId, viewer: now.viewer))
            switch BookingReadGate.settle(result, accepted: accepted) {
            case .value(let detail):
                reloadsCompleted += 1
                let change = (try? await session.api.run(.getBooking, BookingInput(bookingId: bookingId, token: token)))?.change ?? BookingChange()
                return BookingPayload(detail: detail, change: change)
            case .failure(let error): throw error
            case .dropped: throw APIError.superseded
            }
        }) { payload, reload in
            BookingContent(detail: payload.detail, change: payload.change, token: token, reload: reload, reloadsCompleted: reloadsCompleted)
        }
        .navigationTitle("Booking")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct BookingPayload: Sendable {
    let detail: BookingDetail
    let change: BookingChange
}

private func balanceDueCopy(balance: Int, provider: String, method: PayMethod?) -> String {
    let amount = "\(VamoFormat.money(balance)) left to pay \(provider)."
    switch method {
    case "cash": return "\(amount) Please pay them in cash."
    case "card": return "\(amount) Please pay them by card."
    case "venmo": return "\(amount) Please pay them by Venmo."
    case "zelle": return "\(amount) Please pay them by Zelle."
    default: return "\(amount) Please pay them by cash, Venmo or Zelle."
    }
}

private struct BookingContent: View {
    let detail: BookingDetail
    let change: BookingChange
    let token: String?
    let reload: @MainActor () async -> Void
    let reloadsCompleted: Int
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var busy = false
    @State private var claimNotice: ClaimNotice?
    @State private var claimGate = ClaimAttemptGate()
    @State private var viewActive = false
    @State private var controlsLive = false
    @State private var checkout: HostedPage?
    @State private var paySheet: PaySheetSource?
    @State private var checkingPayment = false
    @State private var confirmCancel = false
    @State private var confirmMoveCant = false
    @State private var confirmDeclineChange = false
    @State private var justDeclined = false
    @State private var addingToCalendar = false
    @State private var method: PayMethod?
    @State private var confirmCancelAll = false
    @State private var newMethod: PayMethod?
    @State private var showReschedule = false
    @State private var targets: MoveTargetsResponse?
    @State private var loadingTargets = false
    @State private var selectedTarget: MoveTimeOption?
    @State private var confirmMove = false
    @Environment(Navigator.self) private var navigator
    @State private var planFocus: SessionFocus?

    private var canReschedule: Bool { BookingReschedule.canOffer(detail: detail) }
    private var rescheduleCoach: String { BookingReschedule.coachFirst(detail.session.providerName) }
    private var rescheduleFrom: String? { detail.rescheduledFrom ?? booking.rescheduledFrom }
    private var rescheduleBy: String? { detail.rescheduledBy ?? booking.rescheduledBy }

    private var iPaidControlsPresent: Bool {
        guard let how = detail.howToPay else { return false }
        return ClaimControls.present(access: detail.access, paymentStatus: detail.booking.paymentStatus, canMarkSent: how.canMarkSent,
                                     hasVenmo: how.venmo != nil, hasZelle: how.zelle != nil)
    }

    private var currentRenderKey: ClaimRenderKey {
        ClaimRenderKey(reloadGeneration: reloadsCompleted, banner: bannerKey, controlsPresent: iPaidControlsPresent,
                       bookingId: detail.booking.id, orderId: detail.order?.id, viewer: checkoutScope(session))
    }

    private var visibleClaimNotice: String? {
        guard let claimNotice, claimNotice.isVisible(for: currentRenderKey) else { return nil }
        return ClaimRefusal.cardCheckoutPendingLine
    }

    private func invalidateClaim() {
        claimGate.invalidate()
        claimNotice = nil
    }

    private var booking: Booking { detail.booking }
    private var status: String { booking.status }
    private var needsPayment: Bool { ["held", "offered", "invited"].contains(status) }
    private var canCancel: Bool { detail.cancelTerms != nil && detail.access != "provider" }
    private var invitePay: [PayOption] { status == "invited" ? detail.invite?.payOptions ?? [] : [] }
    private var chosen: PayOption? { invitePay.count == 1 ? invitePay[0] : invitePay.first { $0.method == method } }
    private var needsChoice: Bool { invitePay.count > 1 && chosen == nil }
    private var cardOneAtATime: BookingDetail.Invite.CardAtBooking? {
        chosen?.method == "card" && chosen?.cardTiming == "at_booking" ? detail.invite?.cardAtBooking : nil
    }

    private var bannerKey: String {
        [detail.headline.title, detail.headline.tone, booking.status, booking.paymentStatus, checkingPayment ? "checking" : ""].joined(separator: "|")
    }

    var body: some View {
        ScrollViewReader { proxy in
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Color.clear.frame(height: 0).id("booking.top")
                if checkingPayment {
                    Text("Checking your payment…")
                        .font(.subheadline).padding(12).frame(maxWidth: .infinity, alignment: .leading)
                        .background(SagePaint.infoFill, in: RoundedRectangle(cornerRadius: 12))
                }
                headline
                if BookingReschedule.showsFamilyBanner(rescheduledBy: rescheduleBy), let from = rescheduleFrom {
                    Text(BookingReschedule.movedBanner(fromDay: from, coach: rescheduleCoach))
                        .font(.subheadline).padding(12).frame(maxWidth: .infinity, alignment: .leading)
                        .background(SagePaint.infoFill, in: RoundedRectangle(cornerRadius: 12))
                        .accessibilityIdentifier("booking.movedFrom")
                }
                // A decline cancels this occurrence, but the server change stays
                // pending (declined rides move_declined_at, not the answered
                // column), so the card must also retire on a closed booking.
                if change.isPending && booking.isOpen && status != "invited" {
                    ChangeAnswerCard(askText: detail.moveAsk?.text, previously: rescheduleFrom, onAccept: { await acceptChange() }, onDecline: { confirmDeclineChange = true })
                        .confirmationDialog(BookingChangeCopy.declineTitle, isPresented: $confirmDeclineChange, titleVisibility: .visible) {
                            Button(BookingChangeCopy.decline, role: .destructive) { Task { await declineChange() } }
                            Button(BookingChangeCopy.back, role: .cancel) {}
                        } message: {
                            Text(declineDialogMessage)
                        }
                        .accessibilityIdentifier("booking.changeDeclineDialog")
                } else {
                    if change.isAccepted {
                        Text(BookingChangeCopy.learnerLine(state: "accepted"))
                            .font(.subheadline).padding(12).frame(maxWidth: .infinity, alignment: .leading)
                            .background(SagePaint.infoFill, in: RoundedRectangle(cornerRadius: 12))
                            .accessibilityIdentifier("booking.changeAccepted")
                    } else if justDeclined {
                        Text(BookingChangeCopy.learnerLine(state: "declined"))
                            .font(.subheadline).padding(12).frame(maxWidth: .infinity, alignment: .leading)
                            .background(SagePaint.infoFill, in: RoundedRectangle(cornerRadius: 12))
                            .accessibilityIdentifier("booking.changeDeclined")
                    }
                    if status != "invited", let ask = detail.moveAsk {
                        MoveAskCard(ask: ask, kind: detail.session.kind, sentence: cancelSentence, confirmMoveCant: $confirmMoveCant, onAnswer: { await answerMove() }, onCancel: { await cancel() })
                    }
                }
                if status == "invited", let askText = detail.moveAsk?.text {
                    Text(askText)
                        .font(.subheadline).padding(12).frame(maxWidth: .infinity, alignment: .leading)
                        .background(SagePaint.infoFill, in: RoundedRectangle(cornerRadius: 12))
                        .accessibilityIdentifier("booking.moveAskNote")
                }
                ProviderSummaryCard(detail: detail, paymentStatus: booking.paymentStatus)
                planSection
                actions
            }
            .padding()
        }
        .onChange(of: bannerKey) { _, _ in
            withAnimation { proxy.scrollTo("booking.top", anchor: .top) }
            invalidateClaim()
        }
        .onChange(of: iPaidControlsPresent, initial: true) { _, present in
            controlsLive = present
            if !present { invalidateClaim() }
        }
        .onChange(of: checkoutScope(session)) { _, _ in invalidateClaim() }
        .onChange(of: booking.id) { _, _ in invalidateClaim() }
        .onChange(of: detail.order?.id) { _, _ in invalidateClaim() }
        .onChange(of: reloadsCompleted) { _, _ in invalidateClaim() }
        .onChange(of: visibleClaimNotice) { _, line in
            if let line, viewActive { AccessibilityNotification.Announcement(line).post() }
        }
        .onAppear { viewActive = true }
        .task { await loadPlan() }
        .onDisappear {
            viewActive = false
            invalidateClaim()
        }
        }
        .background(SagePaint.page.ignoresSafeArea())
        .refreshable { await reload() }
        .bookingCheckout($checkout) { outcome in
            guard !outcome.isIgnored else { return }
            let viewer = checkoutScope(session)
            _ = navigator.takeCheckoutReturn(bookingId: booking.id, viewer: viewer)
            let owner = navigator.beginReturnRefresh(bookingId: booking.id, viewer: viewer)
            Task { await refetchAfterCheckout(owner: owner) }
        }
        .sheet(item: $paySheet) { source in
            PackPaySheet(source: source, paid: { await reload() }) { url in
                let viewer = checkoutScope(session)
                checkout = HostedPage.booking(url: url, bookingId: booking.id, capturedViewer: viewer, session: session)
            }
        }
        .task {
            let viewer = checkoutScope(session)
            if navigator.takeCheckoutReturn(bookingId: booking.id, viewer: viewer) {
                let owner = navigator.beginReturnRefresh(bookingId: booking.id, viewer: viewer)
                await refetchAfterCheckout(owner: owner)
            }
        }
        .sheet(isPresented: $addingToCalendar) {
            CalendarSheet(title: "\(detail.session.title) · \(detail.session.providerName)", start: detail.session.startsAt, end: detail.session.endsAt,
                          location: [detail.session.locationName, detail.session.locationAddress].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", "),
                          url: session.api.baseURL.appending(path: "b/\(booking.id)")) { addingToCalendar = false }
                .ignoresSafeArea()
        }
        .sheet(isPresented: $showReschedule) {
            NavigationStack {
                RescheduleSheet(detail: detail, accountPlayerId: session.account?.playerId, targets: targets, loading: loadingTargets,
                                onPick: { selectedTarget = $0; confirmMove = true },
                                onMessage: { showReschedule = false; Task { await message(detail.session.providerId) } })
                    .navigationTitle("Reschedule")
                    .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { showReschedule = false } } }
            }
        }
        .alert(moveConfirmTitle, isPresented: $confirmMove) {
            Button("Move") { Task { await move() } }
            Button("Back", role: .cancel) {}
        } message: {
            Text(moveConfirmBody)
        }
    }

    private var headline: some View {
        let (icon, color): (String, Color) = switch detail.headline.tone {
        case "good": ("checkmark.circle.fill", SagePaint.positive)
        case "wait": ("clock.fill", SagePaint.attention)
        default: ("xmark.circle.fill", .gray)
        }
        return HStack(alignment: .top, spacing: 12) {
            Image(systemName: icon).font(.title2).foregroundStyle(color).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                let text = BookingHeadlineText.make(detail)
                Text(text.title).font(.title3.bold())
                Text(text.subtitle).font(.subheadline)
                if status == "cancelled" || detail.session.isCancelled {
                    StatusBadge(text: "Cancelled", variant: "error")
                        .accessibilityIdentifier("booking.cancelled")
                }
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(color.opacity(0.12), in: RoundedRectangle(cornerRadius: 16))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("booking.headline")
    }

    @ViewBuilder
    private var planSection: some View {
        Group {
            if let focus = planFocus, !(focus.skills ?? []).isEmpty {
                EventPlanChips(focus: SessionFocus(skills: focus.skills, text: focus.text, canEdit: false), note: focus.text) { _ in }
                    .accessibilityIdentifier("booking.plan")
            }
        }
    }

    private func loadPlan() async {
        if let focus = detail.focus, !(focus.skills ?? []).isEmpty {
            planFocus = focus
            return
        }
        guard let page = try? await session.api.run(.getSession, SessionIdInput(sessionId: detail.session.id)) else { return }
        planFocus = page.focus
    }

    private var actions: some View {
        VStack(spacing: 10) {
            if let claim = detail.claimState {
                Card {
                    Text(claim.text).font(.subheadline).accessibilityIdentifier("booking.claimState")
                    if let label = claim.messageLabel {
                        Button(label) { Task { await message(claim.providerId) } }.buttonStyle(.bordered)
                    }
                }
            }
            if let review = detail.paymentReview, review.isPending {
                Card {
                    Text(PaymentReviewCopy.heldCopy(transferred: review.transferred)).font(.subheadline).accessibilityIdentifier("booking.reviewHeld")
                }
            }
            if let left = PrepaidLesson.offered(left: detail.prepaidLessonsLeft), status != "invited", booking.paymentStatus != "charging" {
                Button { Task { await usePrepaid() } } label: { Text(PrepaidLesson.optionLabel(left: left)).frame(maxWidth: .infinity) }
                    .buttonStyle(.borderedProminent)
                    .accessibilityIdentifier("booking.usePrepaid")
            }
            if let change = detail.changeMethod, !change.options.isEmpty {
                Card {
                    Text(change.title).font(.subheadline.weight(.medium))
                    PayOptionPicker(options: change.options, selection: Binding { newMethod ?? "" } set: { picked in
                        newMethod = picked
                        Task { await changeMethod() }
                    })
                    .disabled(busy)
                    .accessibilityIdentifier("booking.changeMethod")
                }
            }
            if let waiting = detail.seriesWaiting, status != "invited" {
                Card {
                    Text(waiting.text).font(.subheadline).accessibilityIdentifier("booking.seriesWaiting")
                    Button {
                        navigator.open(.booking(id: waiting.nextBookingId, token: waiting.nextToken ?? token), isProvider: session.account?.isProvider ?? false)
                    } label: { Text(waiting.nextLabel).frame(maxWidth: .infinity) }
                        .buttonStyle(.borderedProminent)
                        .accessibilityIdentifier("booking.next")
                }
            }
            if status == "invited", let series = detail.invite?.seriesText {
                Text(series).font(.subheadline).frame(maxWidth: .infinity, alignment: .leading).accessibilityIdentifier("booking.series")
            }
            if status == "invited" && invitePay.count > 1 {
                Card {
                    Text(detail.invite?.payTitle ?? Labels.shared.inviteCopy("howPay", fallback: "How will you pay?")).font(.subheadline.weight(.medium))
                    PayOptionPicker(options: invitePay, selection: Binding { method ?? "" } set: { method = $0 })
                    if let chosen {
                        if let all = detail.confirmAll, let entry = all.series?.first(where: { $0.method == chosen.method }) {
                            if entry.feeCents > 0 {
                                Text("Card fee \(VamoFormat.money(entry.feeCents))").font(.caption).foregroundStyle(SagePaint.secondaryText).frame(maxWidth: .infinity, alignment: .leading)
                            }
                            if entry.even, let unit = entry.unitCents {
                                Text("Total for \(all.count) lessons: \(VamoFormat.money(entry.totalCents)), \(VamoFormat.money(unit)) each").font(.subheadline.weight(.semibold)).frame(maxWidth: .infinity, alignment: .leading)
                                    .accessibilityIdentifier("booking.offer.total")
                            } else {
                                Text("Total for \(all.count) lessons: \(VamoFormat.money(entry.totalCents))").font(.subheadline.weight(.semibold)).frame(maxWidth: .infinity, alignment: .leading)
                                    .accessibilityIdentifier("booking.offer.total")
                            }
                        } else if detail.confirmAll == nil {
                            if chosen.method == "card", chosen.processingFeeCents > 0 {
                                Text("Card fee \(VamoFormat.money(chosen.processingFeeCents))").font(.caption).foregroundStyle(SagePaint.secondaryText).frame(maxWidth: .infinity, alignment: .leading)
                            }
                            Text("Total \(VamoFormat.money(chosen.totalCents))").font(.subheadline.weight(.semibold)).frame(maxWidth: .infinity, alignment: .leading)
                                .accessibilityIdentifier("booking.offer.total")
                        }
                    }
                }
            } else if status == "invited", let only = invitePay.first {
                if let all = detail.confirmAll, let entry = all.series?.first(where: { $0.method == only.method }) {
                    if entry.feeCents > 0 {
                        Text("Card fee \(VamoFormat.money(entry.feeCents))").font(.caption).foregroundStyle(SagePaint.secondaryText).frame(maxWidth: .infinity, alignment: .leading)
                    }
                    if entry.even, let unit = entry.unitCents {
                        Text("Total for \(all.count) lessons: \(VamoFormat.money(entry.totalCents)), \(VamoFormat.money(unit)) each").font(.subheadline.weight(.semibold)).frame(maxWidth: .infinity, alignment: .leading)
                            .accessibilityIdentifier("booking.offer.total")
                    } else {
                        Text("Total for \(all.count) lessons: \(VamoFormat.money(entry.totalCents))").font(.subheadline.weight(.semibold)).frame(maxWidth: .infinity, alignment: .leading)
                            .accessibilityIdentifier("booking.offer.total")
                    }
                } else if detail.confirmAll == nil {
                    Text(PayText.fee(only.processingFeeCents)).font(.caption).foregroundStyle(SagePaint.secondaryText).frame(maxWidth: .infinity, alignment: .leading)
                    Text("Total \(VamoFormat.money(only.totalCents))").font(.subheadline.weight(.semibold)).frame(maxWidth: .infinity, alignment: .leading)
                        .accessibilityIdentifier("booking.offer.total")
                }
            }
            if status == "invited", let card = cardOneAtATime {
                Button { Task { await accept(allInSeries: false) } } label: { Text(card.label).frame(maxWidth: .infinity) }
                    .buttonStyle(.borderedProminent)
                    .accessibilityIdentifier("booking.confirmCard")
                if let note = card.note { Text(note).font(.caption).foregroundStyle(SagePaint.secondaryText).frame(maxWidth: .infinity, alignment: .leading) }
            } else if status == "invited" {
                let saveCard = chosen?.method == "card" && chosen?.cardTiming != "at_booking" ? detail.invite?.saveCard : nil
                if let all = detail.confirmAll {
                    Button { Task { await accept(allInSeries: true) } } label: { Text(saveCard?.allLabel ?? all.allLabel).frame(maxWidth: .infinity) }
                        .buttonStyle(.borderedProminent)
                        .accessibilityIdentifier("booking.confirmAll")
                    Button { Task { await accept(allInSeries: false) } } label: { Text(saveCard?.oneLabel ?? all.oneLabel).frame(maxWidth: .infinity) }
                        .buttonStyle(.bordered)
                        .accessibilityIdentifier("booking.confirmOne")
                } else {
                    Button { Task { await accept(allInSeries: false) } } label: { Text("Accept").frame(maxWidth: .infinity) }
                        .buttonStyle(.borderedProminent)
                        .accessibilityIdentifier("booking.confirm")
                }
            }
            if booking.paymentStatus == "charging" {
                Text("Charging your card…")
                    .font(.subheadline).foregroundStyle(SagePaint.secondaryText).frame(maxWidth: .infinity).accessibilityIdentifier("booking.charging")
            }
            if needsPayment && status != "invited" && booking.paymentStatus != "charging" {
                Button { Task { await pay() } } label: { Text(booking.payMethod == "card" && booking.cardTiming != "after_session" ? "Pay to confirm" : "Save a card to confirm").frame(maxWidth: .infinity) }
                    .buttonStyle(.borderedProminent)
                    .accessibilityIdentifier("booking.pay")
            }
            let balance = detail.balanceDueCents ?? 0
            if booking.paymentStatus == "charging" {
            } else if let how = detail.howToPay, detail.access != "provider" {
                if let order = detail.order {
                    Text("\(order.playersText) · \(order.totalText)").font(.subheadline.weight(.medium)).accessibilityIdentifier("booking.order")
                }
                if how.payNow {
                    Button { Task { await payBalance() } } label: { Text("Pay \(VamoFormat.money(balance > 0 ? balance : how.amountCents))").frame(maxWidth: .infinity) }
                        .buttonStyle(.borderedProminent)
                        .accessibilityIdentifier("booking.payBalance")
                } else {
                    HowToPayCard(how: how, othersBehindDisclosure: true, sentShownAbove: how.sent != nil && detail.headline.tone == "wait",
                                 inlineNotice: visibleClaimNotice, directPayEnabled: false) { await markSent($0, order: detail.order) }
                }
            } else if balance > 0 && detail.access != "provider" {
                if let quote = detail.payByCard {
                    PayByCardButton(quote: quote) { Task { await payBalance() } }
                } else {
                    Text(balanceDueCopy(balance: balance, provider: detail.session.providerName, method: booking.payMethod))
                        .font(.subheadline).foregroundStyle(SagePaint.secondaryText).multilineTextAlignment(.center).frame(maxWidth: .infinity)
                }
            }
            if status == "invited" {
                Button { Task { await decline() } } label: { Text("Decline").frame(maxWidth: .infinity) }.buttonStyle(.bordered)
            }
            if detail.calendarUrl != nil {
                Button { addingToCalendar = true } label: { Label("Add to calendar", systemImage: "calendar.badge.plus").frame(maxWidth: .infinity) }
                    .buttonStyle(.bordered)
                    .accessibilityIdentifier("booking.calendar")
            }
            if detail.session.kind != "private" {
                Button { Task { await messageGroup() } } label: { Label("Group chat", systemImage: "bubble.left.and.bubble.right").frame(maxWidth: .infinity) }
                    .buttonStyle(.bordered)
                    .accessibilityIdentifier("booking.groupChat")
            }
            if canReschedule {
                Button { Task { await openReschedule() } } label: { Text("Reschedule").frame(maxWidth: .infinity) }
                    .buttonStyle(.bordered)
                    .accessibilityIdentifier("booking.reschedule")
            }
            if canCancel && status != "invited" {
                Card {
                    if confirmCancel {
                        Text(SessionCancelCopy.playerTitle(kind: detail.session.kind))
                            .font(.headline)
                            .accessibilityIdentifier("booking.cancelTitle")
                        Text(cancelSentence)
                            .font(.subheadline)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityIdentifier("booking.cancelRule")
                        HStack {
                            Button(role: .destructive) { Task { await cancel() } } label: { Text(detail.cancelLabel ?? shortCancelLabel).frame(maxWidth: .infinity) }
                                .buttonStyle(.borderedProminent)
                                .accessibilityIdentifier("booking.cancelConfirm")
                            Button { confirmCancel = false } label: { Text("Back").frame(maxWidth: .infinity) }
                                .buttonStyle(.bordered)
                                .accessibilityIdentifier("booking.cancelBack")
                        }
                    } else {
                        Button(role: .destructive) { confirmCancel = true } label: { Text(detail.cancelLabel ?? shortCancelLabel).foregroundStyle(SagePaint.destructive).frame(maxWidth: .infinity) }
                            .buttonStyle(.bordered)
                            .accessibilityIdentifier("booking.cancel")
                    }
                    if !confirmCancel, let all = detail.cancelAll {
                        Button(role: .destructive) { confirmCancelAll = true } label: { Text(all.label).foregroundStyle(SagePaint.destructive).frame(maxWidth: .infinity) }
                            .buttonStyle(.bordered)
                            .accessibilityIdentifier("booking.cancelAll")
                            .alert(all.confirm, isPresented: $confirmCancelAll) {
                                Button("Keep them", role: .cancel) {}
                                Button(all.label, role: .destructive) { Task { await cancel(allInSeries: true) } }
                            }
                    }
                }
            }
        }
        .controlSize(.large)
        .disabled(busy)
        .onAppear { if method == nil { method = detail.invite?.preferredMethod.flatMap { m in invitePay.contains { $0.method == m } ? m : nil } } }
    }

    private var declineDialogMessage: String {
        let when = VamoFormat.sessionRange(start: detail.session.startsAt, end: detail.session.endsAt, timeZone: detail.session.timezone)
        let court = [detail.session.locationName, detail.session.locationAddress].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
        let child = BookingReschedule.childFirstName(playerName: detail.playerName, bookingPlayerId: detail.booking.playerId, accountPlayerId: session.account?.playerId)
        return BookingChangeCopy.declineDetail(child: child, when: when, court: court.isEmpty ? nil : court, previously: rescheduleFrom, coach: rescheduleCoach, kind: detail.session.kind)
    }

    private var cancelSentence: String {
        if status == "waitlisted" || status == "requested" { return "Leave anytime, free." }
        if let confirm = detail.cancelConfirm, !confirm.isEmpty { return confirm }
        let rule = detail.cancelTerms?.rule ?? ""
        let summary = detail.cancelTerms?.summary ?? ""
        if rule.isEmpty { return summary }
        if summary.isEmpty || rule.contains(summary) { return rule }
        return "\(rule) \(summary)"
    }

    private var shortCancelLabel: String {
        status == "waitlisted" ? "Leave waitlist" : status == "requested" ? "Withdraw" : "Cancel"
    }

    private var cancelLabel: String {
        status == "waitlisted" ? "Leave the waitlist" : status == "requested" ? "Withdraw request" : "Cancel booking"
    }

    private func run<T>(_ action: @MainActor () async throws(APIError) -> T, resolveError: ((APIError) -> String)? = nil) async -> T? {
        busy = true
        defer { busy = false }
        return await perform(session, toasts, resolveError: resolveError, action)
    }

    private func usePrepaid() async {
        let captured = checkoutScope(session)
        let outcome = await run({ () async throws(APIError) in try await session.api.run(.usePrepaidLesson, BookingInput(bookingId: booking.id, token: token)) })
        guard captured != nil, checkoutScope(session) == captured else { return }
        if outcome == nil { await reload() } else { session.dataChanged() }
    }

    private func pay() async {
        paySheet = .balance(BalancePay(title: detail.session.title, subtitle: detail.order.map { "\($0.playersText) · \($0.totalText)" }, kind: .bookingCheckout, ref: detail.booking.id, token: token))
    }

    private enum ClaimOutcome<Value> {
        case recorded(Value)
        case cardPending
    }

    private func recordClaim<T>(_ action: @MainActor () async throws(APIError) -> T) async -> T? {
        let dispatchKey = currentRenderKey
        let attempt = claimGate.begin()
        claimNotice = nil
        busy = true
        defer { busy = false }
        let outcome = await perform(session, toasts, refresh: false) { () async throws(APIError) -> ClaimOutcome<T> in
            do throws(APIError) {
                return .recorded(try await action())
            } catch {
                if ClaimRefusal.classify(error) == .cardCheckoutPending { return .cardPending }
                throw error
            }
        }
        switch outcome {
        case .recorded(let value)?:
            session.dataChanged()
            return value
        case .cardPending?:
            guard !Task.isCancelled, claimGate.accepts(attempt, viewActive: viewActive, controlsPresent: controlsLive),
                  let notice = ClaimNotice.make(key: dispatchKey, currentViewer: checkoutScope(session)) else { return nil }
            claimNotice = notice
            return nil
        case nil:
            return nil
        }
    }

    private func markSent(_ method: PayMethod, order: OrderSummary?) async {
        let payee = detail.howToPay?.payeeName ?? detail.session.providerName
        let first = payee.split(separator: " ").first.map(String.init) ?? payee
        let cents = detail.howToPay?.amountCents ?? detail.balanceDueCents ?? 0
        if let ack = PackPay.cashAckMessage(method: method, scope: order != nil ? .order : .booking, coachFirst: first, amountCents: cents) {
            toasts.success(ack)
            await reload()
            return
        }
        if let order {
            if let sent = await recordClaim({ () async throws(APIError) in try await session.api.run(.markOrderSent, OrderMarkSentInput(orderId: order.id, method: method)) }) {
                if let message = sent.message { toasts.success(message) }
                else {
                    toasts.success(PackPay.doneMessage(method: method, coachFirst: first, amountCents: cents, serverMessage: nil))
                }
                await reload()
            }
            return
        }
        if await recordClaim({ () async throws(APIError) in try await session.api.run(.markBookingSent, MarkSentInput(bookingId: booking.id, token: token, method: method)) }) != nil {
            toasts.success(PackPay.doneMessage(method: method, coachFirst: first, amountCents: cents, serverMessage: nil))
            await reload()
        }
    }

    private func payBalance() async {
        paySheet = .balance(BalancePay(title: detail.session.title, subtitle: detail.order.map { "\($0.playersText) · \($0.totalText)" }, kind: .bookingBalance, ref: detail.booking.id, token: token))
    }

    private func accept(allInSeries: Bool) async {
        let captured = checkoutScope(session)
        let coach = detail.session.providerName
        guard let result = await run({ () async throws(APIError) in
            try await session.api.run(.acceptInvite, AcceptInviteInput(bookingId: booking.id, token: token, allInSeries: allInSeries, method: chosen?.method))
        }, resolveError: { PackPay.bookingRefusal($0, coach: coach) }) else { await reload(); return }
        if let url = result.checkoutUrl { checkout = HostedPage.booking(url: url, bookingId: booking.id, capturedViewer: captured, session: session) } else { await reload(); await openCoachChat() }
    }

    private func openCoachChat() async { await message(detail.session.providerId) }

    private func changeMethod() async {
        guard let method = newMethod else { return }
        if let result = await run({ () async throws(APIError) in try await session.api.run(.changePayMethod, ChangeMethodInput(bookingId: booking.id, token: token, method: method)) }) {
            if let message = result.message { toasts.success(message) }
            newMethod = nil
            await reload()
        }
    }

    private func message(_ providerId: String) async {
        if let started = await run({ () async throws(APIError) in try await session.api.run(.startThread, StartThreadInput(providerId: providerId)) }) {
            navigator.open(.conversation(id: started.threadId), isProvider: session.account?.isProvider ?? false)
        }
    }

    private func messageGroup() async {
        let input = detail.session.eventId.map { StartThreadInput(eventId: $0) } ?? StartThreadInput(sessionId: detail.session.id)
        if let started = await run({ () async throws(APIError) in try await session.api.run(.startThread, input) }) {
            navigator.open(.conversation(id: started.threadId), isProvider: session.account?.isProvider ?? false)
        }
    }

    private func decline() async {
        if await run({ () async throws(APIError) in try await session.api.run(.declineInvite, BookingInput(bookingId: booking.id, token: token)) }) != nil {
            toasts.success("Declined")
            await reload()
        }
    }

    private func cancel(allInSeries: Bool = false) async {
        if let result = await run({ () async throws(APIError) in try await session.api.run(.cancelBooking, CancelBookingInput(bookingId: booking.id, token: token, allInSeries: allInSeries ? true : nil)) }) {
            toasts.success(result.message ?? result.summary)
            await reload()
        }
    }

    private var moveConfirmTitle: String {
        guard let target = selectedTarget else { return "" }
        return BookingReschedule.confirmTitle(dayText: target.dayText, timeText: target.timeText)
    }

    private var moveConfirmBody: String {
        guard selectedTarget != nil else { return "" }
        return BookingReschedule.confirmBody(currentDay: VamoFormat.date(detail.session.startsAt, timeZone: detail.session.timezone), isPaid: detail.paidCents > 0, coach: rescheduleCoach)
    }

    private func answerMove() async {
        guard let result: UpdateAnswerResult = await perform(session, toasts, { () async throws(APIError) in
            try await session.api.run(.answerBookingMove, MoveAnswerInput(bookingId: booking.id, token: token))
        }) else { return }
        toasts.success(result.message ?? "Thanks. See you then.")
        await reload()
    }

    // Build 83 slice C: per-booking answer of the latest coach move/edit.
    private func acceptChange() async {
        guard let result: AcceptChangeResult = await perform(session, toasts, { () async throws(APIError) in
            try await session.api.run(.acceptLessonChange, ChangeAnswerInput(bookingId: booking.id, token: token))
        }) else { return }
        _ = result.rev
        toasts.success(BookingChangeCopy.acceptedToast)
        await reload()
    }

    private func declineChange() async {
        guard let result: DeclineChangeResult = await perform(session, toasts, { () async throws(APIError) in
            try await session.api.run(.declineLessonChange, ChangeAnswerInput(bookingId: booking.id, token: token))
        }) else { return }
        justDeclined = true
        toasts.success(result.message ?? "Done.")
        await reload()
    }

    private func openReschedule() async {
        showReschedule = true
        loadingTargets = true
        defer { loadingTargets = false }
        if let result = await run({ () async throws(APIError) in try await session.api.run(.listBookingMoveTargets, BookingInput(bookingId: booking.id, token: token)) }) {
            targets = result
        }
    }

    private func move() async {
        guard let target = selectedTarget else { return }
        if await run({ () async throws(APIError) in try await session.api.run(.moveBooking, MoveBookingInput(bookingId: booking.id, sessionId: target.sessionId, token: token)) }) != nil {
            showReschedule = false
            confirmMove = false
            selectedTarget = nil
            targets = nil
            toasts.success(BookingReschedule.movedToast(dayText: target.dayText, coach: rescheduleCoach))
            await reload()
        }
    }

    private func refetchAfterCheckout(owner: Int?) async {
        defer { navigator.endReturnRefresh(owner) }
        checkingPayment = true
        defer { checkingPayment = false }
        await reload()
        for _ in 0..<3 {
            let fresh: BookingDetail? = try? await session.api.run(.getBooking, PaidReadback.input(bookingId: booking.id))
            if let fresh, PaidReadback.state(fresh) != .pending { break }
            try? await Task.sleep(for: .seconds(2))
        }
        await reload()
    }
}

private struct ProviderSummaryCard: View {
    let detail: BookingDetail
    let paymentStatus: String

    var body: some View {
        Card {
            NavigationLink(value: AppLink.provider(slug: detail.session.providerSlug)) {
                HStack(spacing: 8) {
                    Avatar(name: detail.session.providerName, photoUrl: detail.coachPhoto, size: 24)
                    Text(detail.session.providerName).font(.subheadline).tapTarget()
                }
            }
            Text(detail.session.title).font(.title3.bold())
            SessionDetails(session: detail.session, showSeats: false, showPrice: false)
            if let price = detail.priceText, paymentStatus != "credit" { Text(price).font(.subheadline.weight(.medium)).accessibilityIdentifier("booking.price") }
            let lines = BookingPaymentLines.make(detail)
            if let paid = lines.paid {
                Text(paid).font(.subheadline).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("booking.payment")
            }
            if let external = lines.external {
                Text(external).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("booking.payment")
            }
            if let credit = lines.credit {
                Text(credit).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
            }
            if let fee = lines.fee {
                Text(fee).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("booking.fee")
            }
            RefundNotes(direct: detail.refundDirect, sent: detail.refundSent, id: "booking")
        }
    }
}

private struct ChangeAnswerCard: View {
    let askText: String?
    let previously: String?
    let onAccept: @MainActor () async -> Void
    let onDecline: @MainActor () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            // The ask text carries the old and new times (same-day included);
            // rescheduledFrom is date-only server-side, so it is fallback only.
            if let askText, !askText.isEmpty {
                Text(askText)
                    .font(.subheadline)
                    .accessibilityIdentifier("booking.changeAskText")
            } else {
                Text(BookingChangeCopy.learnerLine(state: "pending"))
                    .font(.subheadline.weight(.semibold))
                if let previously, !previously.isEmpty {
                    Text("Previously \(previously)").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                }
            }
            HStack(spacing: 12) {
                Button { Task { await onAccept() } } label: { Text(BookingChangeCopy.accept).frame(maxWidth: .infinity) }
                    .buttonStyle(EPButtonStyle(role: .primary))
                    .accessibilityIdentifier("booking.changeAccept")
                Button { onDecline() } label: { Text(BookingChangeCopy.decline).frame(maxWidth: .infinity) }
                    .buttonStyle(EPButtonStyle(role: .secondary))
                    .accessibilityIdentifier("booking.changeDecline")
            }
        }
        .padding(12).frame(maxWidth: .infinity, alignment: .leading)
        .background(SagePaint.infoFill, in: RoundedRectangle(cornerRadius: 12))
        .accessibilityIdentifier("booking.changeAsk")
    }
}

private struct MoveAskCard: View {
    let ask: BookingDetail.MoveAsk
    let kind: String
    let sentence: String
    @Binding var confirmMoveCant: Bool
    let onAnswer: @MainActor () async -> Void
    let onCancel: @MainActor () async -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(ask.text)
                .font(.subheadline)
                .accessibilityIdentifier("booking.moveAsk")
            HStack(spacing: 12) {
                Button { Task { await onAnswer() } } label: { Text(ask.okLabel).frame(maxWidth: .infinity) }
                    .buttonStyle(EPButtonStyle(role: .primary))
                    .accessibilityIdentifier("booking.moveOk")
                Button { confirmMoveCant = true } label: { Text(ask.cantLabel).frame(maxWidth: .infinity) }
                    .buttonStyle(EPButtonStyle(role: .secondary))
                    .accessibilityIdentifier("booking.moveCant")
            }
        }
        .padding(12).frame(maxWidth: .infinity, alignment: .leading)
        .background(SagePaint.infoFill, in: RoundedRectangle(cornerRadius: 12))
        .modifier(MoveCancelDialog(presented: $confirmMoveCant, kind: kind, sentence: sentence, onConfirm: onCancel))
    }
}

private struct MoveCancelDialog: ViewModifier {
    @Binding var presented: Bool
    let kind: String
    let sentence: String
    let onConfirm: @MainActor () async -> Void

    func body(content: Content) -> some View {
        content.confirmationDialog(SessionCancelCopy.playerTitle(kind: kind), isPresented: $presented, titleVisibility: .visible) {
            Button(SessionCancelCopy.playerConfirm(kind: kind), role: .destructive) { Task { await onConfirm() } }
            Button("Back", role: .cancel) {}
        } message: {
            Text(sentence)
        }
    }
}

private struct RescheduleSheet: View {
    let detail: BookingDetail
    let accountPlayerId: String?
    let targets: MoveTargetsResponse?
    let loading: Bool
    let onPick: (MoveTimeOption) -> Void
    let onMessage: () -> Void

    private var coach: String { BookingReschedule.coachFirst(detail.session.providerName) }
    private var child: String? { BookingReschedule.childFirstName(playerName: detail.playerName, bookingPlayerId: detail.booking.playerId, accountPlayerId: accountPlayerId) }

    var body: some View {
        List {
            Section {
                if loading && targets == nil {
                    ProgressView()
                        .frame(maxWidth: .infinity)
                        .accessibilityIdentifier("booking.rescheduleLoading")
                } else if let targets {
                    if targets.allowed {
                        Text(targets.times.isEmpty ? BookingReschedule.emptyText(coach: coach) : BookingReschedule.subtitle(coach: coach, childFirstName: child))
                            .font(.subheadline)
                            .foregroundStyle(SagePaint.secondaryText)
                            .accessibilityIdentifier("booking.rescheduleSubtitle")
                        ForEach(targets.times) { option in
                            Button { onPick(option) } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text("\(option.dayText) · \(option.timeText)")
                                        .font(.subheadline.weight(.medium))
                                    if let spots = option.spotsText {
                                        Text(spots)
                                            .font(.caption)
                                            .foregroundStyle(SagePaint.secondaryText)
                                    }
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(.vertical, 8)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("booking.rescheduleOption")
                        }
                    } else {
                        Text(targets.reason ?? BookingReschedule.emptyText(coach: coach))
                            .font(.subheadline)
                            .foregroundStyle(SagePaint.secondaryText)
                            .accessibilityIdentifier("booking.rescheduleSubtitle")
                    }
                    if targets.times.isEmpty {
                        Button(BookingReschedule.messageLabel(coach: coach)) { onMessage() }
                            .buttonStyle(.bordered)
                            .accessibilityIdentifier("booking.rescheduleMessage")
                    }
                }
            }
        }
    }
}
