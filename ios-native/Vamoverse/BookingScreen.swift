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
    @State private var checkoutPlain: HostedPage?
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
    @State private var showAccept = false
    @State private var showSeriesAccept = false
    @State private var acceptPayPage: URL?
    @State private var bookedInfo: JustBooked?
    @State private var askSupersedes: String?
    @State private var askAskedFor: String?
    @State private var showMoveCancel = false
    @State private var showMoveCant = false
    @State private var creditAtOpen = false
    @State private var justCancelledCredit = false
    @State private var targets: MoveTargetsResponse?
    @State private var loadingTargets = false
    @Environment(Navigator.self) private var navigator
    @State private var planFocus: SessionFocus?
    @State private var showSent = false
    @State private var joinQuote: JoinQuote?

    private enum PageButtonKind { case green, light, pay, outline, outlineRed }

    private func pageButton(_ title: String, systemImage: String? = nil, kind: PageButtonKind = .light, id: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 6) {
                if let systemImage { Image(systemName: systemImage) }
                Text(title)
            }
            .font(.system(size: 14, weight: .semibold))
            .frame(maxWidth: .infinity, minHeight: 46, maxHeight: 46)
        }
        .buttonStyle(.plain)
        .foregroundStyle(pageButtonFg(kind))
        .background(pageButtonBg(kind), in: RoundedRectangle(cornerRadius: kind == .pay ? 10 : 13, style: .continuous))
        .overlay {
            if kind == .outline || kind == .outlineRed {
                RoundedRectangle(cornerRadius: 13, style: .continuous).stroke(EP.hairline, lineWidth: 1)
            }
        }
        .accessibilityIdentifier(id)
    }

    private func pageButtonFg(_ kind: PageButtonKind) -> Color {
        switch kind {
        case .green, .pay: Color.white
        case .light, .outline: Color(hex: 0x335C4A)
        case .outlineRed: SagePaint.destructive
        }
    }

    private func pageButtonBg(_ kind: PageButtonKind) -> Color {
        switch kind {
        case .green: Color(hex: 0x406B59)
        case .light: Color(hex: 0xF1F6F3)
        case .pay: Color(hex: 0x4F7463)
        case .outline, .outlineRed: Color.white
        }
    }

    private var payRow: Bool { status == "held" || ((status == "confirmed" && !past && !paid) && claimLabel == nil) }
    private var payAmount: Int? {
        let balance = detail.balanceDueCents ?? 0
        if balance > 0 { return balance }
        if detail.booking.priceCents > 0 { return detail.booking.priceCents }
        return nil
    }

    private func messageButton(green: Bool) -> some View {
        Group {
            if showMessage {
                pageButton("Message \(rescheduleCoach)", systemImage: "message", kind: green ? .green : .light, id: "booking.message") {
                    Task { await message(detail.session.providerId) }
                }
            }
        }
    }

    private var groupButton: some View {
        Group {
            if groupChat {
                pageButton("Group chat", systemImage: "bubble.left.and.bubble.right", id: "booking.groupChat") {
                    Task { await messageGroup() }
                }
            }
        }
    }

    private var calendarButton: some View {
        Group {
            if detail.calendarUrl != nil && !moveWaiting {
                pageButton("Add to iPhone Calendar", systemImage: "calendar.badge.plus", id: "booking.calendar") {
                    addingToCalendar = true
                }
            }
        }
    }

    private var pageButtons: some View {
        VStack(spacing: 8) {
            if status == "invited" {
                if let card = cardOneAtATime {
                    pageButton(card.label, kind: .green, id: "booking.confirmCard") { Task { await accept(allInSeries: false) } }
                    if let note = card.note { Text(note).font(.caption).foregroundStyle(SagePaint.secondaryText).frame(maxWidth: .infinity, alignment: .leading) }
                } else if let all = detail.confirmAll {
                    let saveCard = chosen?.method == "card" && chosen?.cardTiming != "at_booking" ? detail.invite?.saveCard : nil
                    HStack(spacing: 8) {
                        pageButton(saveCard?.allLabel ?? all.allLabel, kind: .green, id: "booking.confirmAll") { Task { await accept(allInSeries: true) } }
                        pageButton(saveCard?.oneLabel ?? all.oneLabel, id: "booking.confirmOne") { Task { await accept(allInSeries: false) } }
                    }
                    pageButton("Decline", id: "booking.decline") { Task { await decline() } }
                } else {
                    HStack(spacing: 8) {
                        pageButton("Accept", kind: .green, id: "booking.confirm") { Task { await accept(allInSeries: false) } }
                        pageButton("Decline", id: "booking.decline") { Task { await decline() } }
                    }
                }
                calendarButton
                messageButton(green: false)
            }
            if status == "waitlisted" {
                messageButton(green: false)
                calendarButton
            }
            if status == "offered" {
                messageButton(green: false)
            }
            if payRow, let amount = payAmount {
                if status == "held" {
                    if booking.paymentStatus != "charging" {
                        if let hold = detail.hold {
                            Text(hold.text).font(.subheadline).foregroundStyle(SagePaint.secondaryText).frame(maxWidth: .infinity, alignment: .leading).accessibilityIdentifier("booking.hold")
                            pageButton(hold.payLabel, kind: .pay, id: "booking.pay") { Task { await pay() } }
                        } else {
                            pageButton("Pay to confirm", kind: .pay, id: "booking.pay") { Task { await pay() } }
                        }
                    }
                } else if chargeChip == nil {
                    pageButton("Pay \(VamoFormat.money(amount))", kind: .pay, id: "booking.payBalance") { Task { await payBalance() } }
                }
                calendarButton
                if groupChat {
                    HStack(spacing: 8) {
                        messageButton(green: false)
                        groupButton
                    }
                } else {
                    messageButton(green: false)
                    groupButton
                }
                if detail.howToPay != nil && detail.howToPay?.payNow != true {
                    pageButton("I paid", kind: .outline, id: "booking.iPaid") { showSent.toggle() }
                }
            }
            if status == "confirmed" && !past && paid {
                messageButton(green: true)
                calendarButton
                groupButton
            }
            if status == "confirmed" && past {
                HStack(spacing: 8) {
                    messageButton(green: true)
                    groupButton
                }
            }
            if isCancelled && detail.session.kind == "camp" {
                pageButton("Camp details", id: "booking.campDetails") {
                    navigator.open(.event(id: detail.session.offeringId), isProvider: false)
                }
            }
        }
    }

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
        EPPageScreen(title: nil, header: { pageHeader }) {
        ScrollViewReader { proxy in
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                Color.clear.frame(height: 0).id("booking.top")
                if checkingPayment {
                    Text("Checking your payment…")
                        .font(.subheadline).padding(12).frame(maxWidth: .infinity, alignment: .leading)
                        .background(SagePaint.infoFill, in: RoundedRectangle(cornerRadius: 12))
                }
                if isCancelled {
                    cancelledBoxes
                }
                if let info = bookedInfo, status == "confirmed" {
                    bookedBox(info: info)
                }
                if status == "held" {
                    Text([detail.headline.title, detail.headline.body].compactMap { $0 }.joined(separator: " · "))
                        .font(.subheadline.weight(.medium)).padding(12).frame(maxWidth: .infinity, alignment: .leading)
                        .background(SagePaint.warningFill, in: RoundedRectangle(cornerRadius: 12))
                        .accessibilityIdentifier("booking.hold")
                }
                summaryCard
                if !isCancelled, booking.paymentStatus == "failed", detail.headline.tone == "bad" {
                    Text(detail.headline.title).font(.subheadline.weight(.medium)).padding(12).frame(maxWidth: .infinity, alignment: .leading)
                        .background(SagePaint.warningFill, in: RoundedRectangle(cornerRadius: 12))
                        .accessibilityIdentifier("booking.failedNote")
                }
                if BookingReschedule.showsFamilyBanner(rescheduledBy: rescheduleBy), let from = rescheduleFrom {
                    Text(BookingReschedule.movedBanner(fromDay: from, coach: rescheduleCoach))
                        .font(.subheadline).padding(12).frame(maxWidth: .infinity, alignment: .leading)
                        .background(SagePaint.infoFill, in: RoundedRectangle(cornerRadius: 12))
                        .accessibilityIdentifier("booking.movedFrom")
                }
                if let moveRequest = detail.moveRequest, moveRequest.askedBy == "coach" {
                    MoveRequestBox(card: moveRequest, token: token, sessionTitle: detail.session.title, reload: reload, onCant: { showMoveCant = true })
                } else if let own = ownOpenRequest {
                    OwnMoveWaitingBox(card: own, coachFirst: rescheduleCoach, onChange: {
                        Task { await openReschedule(supersedes: own.changeId, askedFor: own.dates.first.map { FamilyAskCopy.askedFor(date: $0) }) }
                    }, reload: reload)
                } else if detail.moveRequest == nil {
                // A decline cancels this occurrence, but the server change stays
                // pending (declined rides move_declined_at, not the answered
                // column), so the card must also retire on a closed booking.
                if change.isPending && booking.isOpen && status != "invited" {
                    ChangeAnswerCard(askText: detail.moveAsk?.text, previously: rescheduleFrom, onAccept: { await acceptChange() }, onDecline: { confirmDeclineChange = true })
                        .confirmCardCover(isPresented: $confirmDeclineChange) {
                            EPConfirmCard(
                                title: BookingChangeCopy.declineTitle,
                                message: declineDialogMessage,
                                actionLabel: BookingChangeCopy.decline,
                                cardId: "booking.changeDecline.card",
                                goId: "booking.changeDecline.go",
                                backId: "booking.changeDecline.back",
                                onAction: { confirmDeclineChange = false; Task { await declineChange() } },
                                onBack: { confirmDeclineChange = false },
                                backLabel: BookingChangeCopy.back
                            )
                        }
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
                }
                if status == "invited", let askText = detail.moveAsk?.text {
                    Text(askText)
                        .font(.subheadline).padding(12).frame(maxWidth: .infinity, alignment: .leading)
                        .background(SagePaint.infoFill, in: RoundedRectangle(cornerRadius: 12))
                        .accessibilityIdentifier("booking.moveAskNote")
                }
                peopleCard
                inviteLines
                underCardLines
                preButtons
                howToPaySection
                pageButtons
                planSection
                postButtons(proxy)
            }
            .padding(.horizontal, 16)
            .padding(.top, 14)
            .padding(.bottom, 16)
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
        .onAppear { viewActive = true; readJustBooked() }
        .task { await loadPlan(); await loadInviteQuote() }
        .onDisappear {
            viewActive = false
            invalidateClaim()
        }
        }
        }
        .overlay {
            if showMoveCancel, let quote = detail.cancelQuote {
                MoveOverlay {
                    MoveCancelQuestionView(quote: quote, sessionKind: detail.session.kind, sessionTitle: detail.session.title, timeZone: detail.session.timezone, startsAt: detail.session.startsAt, endsAt: detail.session.endsAt, coachFirst: rescheduleCoach, hasOpenMoveRequest: detail.moveRequest?.isOpen == true && detail.moveRequest?.askedBy != "coach", cancelAll: detail.cancelAll, accountPlayerId: session.account?.playerId, payMethod: detail.booking.payMethod, onMessage: { Task { await message(detail.session.providerId) } }, send: cancelSend, reload: reload, onDone: { toast in
                        justCancelledCredit = creditAtOpen
                        showMoveCancel = false
                        toasts.success(toast)
                    }, onBack: {
                        showMoveCancel = false
                    })
                }
            } else if showMoveCant, let card = detail.moveRequest {
                MoveOverlay {
                    MoveCantQuestionView(card: card, token: token, sessionTitle: detail.session.title, sessionKind: detail.session.kind, timeZone: detail.session.timezone, startsAt: detail.session.startsAt, endsAt: detail.session.endsAt, reload: reload, onDone: { toast in
                        showMoveCant = false
                        toasts.success(toast)
                    }, onBack: {
                        showMoveCant = false
                    })
                }
            }
        }
        .refreshable { await reload() }
        .checkoutSession($checkoutPlain) { _ in Task { await reload() } }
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
                if let page = HostedPage.booking(url: url, bookingId: booking.id, capturedViewer: viewer, session: session) {
                    checkout = page
                } else {
                    checkoutPlain = HostedPage(url: url)
                }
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
        .sheet(isPresented: $showAccept, onDismiss: openAcceptPayPage) {
            AcceptPaySheet(bookingId: booking.id, token: token, allInSeries: false,
                           onDone: { Task { await acceptSheetDone() } },
                           onCheckout: { url in acceptSheetCheckout(url: url) },
                           onClose: { showAccept = false })
        }
        .sheet(isPresented: $showSeriesAccept, onDismiss: openAcceptPayPage) {
            SeriesAcceptSheet(bookingId: booking.id, token: token,
                              onDone: { Task { await seriesAcceptDone() } },
                              onCheckout: { url in acceptSheetCheckout(url: url) },
                              onClose: { showSeriesAccept = false })
        }
        .sheet(isPresented: $showReschedule) {
            NavigationStack {
                FamilyAskSheet(bookingId: booking.id, token: token, targets: targets, loading: loadingTargets,
                               coachFirst: rescheduleCoach, sessionKind: detail.session.kind,
                               currentStartsAt: detail.session.startsAt, currentEndsAt: detail.session.endsAt,
                               currentPlace: detail.session.locationName, timeZone: detail.session.timezone,
                               chargeCents: detail.plannedCharge?.totalCents ?? detail.payByCard?.totalCents, supersedes: askSupersedes, supersedesAskedFor: askAskedFor,
                               onDone: { showReschedule = false; askSupersedes = nil; askAskedFor = nil; targets = nil; Task { await reload() } },
                               onBack: { showReschedule = false; askSupersedes = nil; askAskedFor = nil },
                               onMessage: { showReschedule = false; askSupersedes = nil; askAskedFor = nil; Task { await message(detail.session.providerId) } })
                    .navigationTitle("Reschedule")
                    .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { showReschedule = false; askSupersedes = nil; askAskedFor = nil } } }
            }
        }
    }

    private var isCancelled: Bool { status == "cancelled" || status == "late_cancelled" || detail.session.isCancelled }
    private var started: Bool { detail.session.startsAt <= Business.now() }
    private var past: Bool { detail.session.ended == true || detail.session.endsAt < Business.now() }
    private var kidNames: [String] {
        detail.playerName.split(separator: " and ").map { $0.split(separator: " ").first.map(String.init) ?? String($0) }.filter { !$0.isEmpty }
    }
    private var isSelf: Bool { booking.playerId != nil && booking.playerId == session.account?.playerId }
    private var groupChat: Bool {
        (detail.session.kind == "group" || detail.session.kind == "semi_private") && !detail.session.offeringId.isEmpty && status != "invited" && status != "waitlisted"
    }
    private var paid: Bool { booking.paymentStatus == "paid" || booking.paymentStatus == "paid_external" || booking.paymentStatus == "credit" }
    private var moveWaiting: Bool { detail.moveRequest?.state == "open" && detail.moveRequest?.askedBy == "coach" }
    private var showMessage: Bool { !detail.session.providerId.isEmpty }

    private var familyPriceText: String? {
        if isCancelled { return nil }
        guard detail.booking.priceCents > 0 else { return nil }
        if detail.session.kind == "camp" { return "\(VamoFormat.money(detail.booking.priceCents)) a day per child" }
        if kidNames.count > 1 { return "\(VamoFormat.money(detail.booking.priceCents)) each" }
        return VamoFormat.money(detail.booking.priceCents)
    }

    private var chargeChip: String? {
        guard status == "confirmed" else { return nil }
        let planned = detail.plannedCharge
        guard planned != nil || (booking.payMethod == "card" && booking.paymentStatus == "due" && booking.cardTiming == "day_before") else { return nil }
        let at = planned?.chargeAt ?? detail.cancelQuote?.together?.chargeAt ?? detail.cancelQuote?.players.first?.money.chargeAt
        let moment = at.map { "\(VamoFormat.date($0, timeZone: detail.session.timezone)) at \(VamoFormat.hourTime($0, timeZone: detail.session.timezone))" }
        if let planned {
            return "Card · \(VamoFormat.money(planned.totalCents)) total (\(VamoFormat.money(planned.amountCents)) + \(VamoFormat.money(planned.processingFeeCents)) fee)\(moment.map { " · \($0)" } ?? "")"
        }
        return "Card · \(VamoFormat.money(booking.priceCents))\(moment.map { " · \($0)" } ?? "")"
    }

    private var claimLabel: String? {
        guard let s = detail.orderStatus, s.side == "pay", s.state == "sent", !s.held, !s.label.trimmingCharacters(in: .whitespaces).isEmpty else { return nil }
        return s.label
    }

    private var pricePill: (String, EventPillStyle)? {
        if isCancelled || status == "invited" || (past && booking.payMethod == "cash") { return nil }
        if let chip = chargeChip { return (chip, .unpaid) }
        if let claim = claimLabel { return (claim, .unpaid) }
        if status == "offered" || status == "waitlisted" || status == "requested" || status == "declined" || status == "withdrawn" { return nil }
        switch booking.paymentStatus {
        case "paid", "paid_external": return ("Paid", .paid)
        case "credit": return ("Prepaid", .paid)
        case "failed": return ("Not paid", .unpaid)
        case "due", "none": return booking.payMethod == "cash" ? ("Pay at court", .unpaid) : ("Not paid", .unpaid)
        default: return nil
        }
    }

    private func cancelOutcome() -> String? {
        BookingCancelOutcome.line(late: status == "late_cancelled", coachFirst: rescheduleCoach, booking: booking, detail: detail)
    }

    private var cancelReasonLabel: String? {
        if let key = booking.cancelReasonKey { return MoveReasonList.label(key: key) ?? key }
        return detail.session.cancelReason
    }

    private var pageHeader: some View {
        HStack(spacing: 11) {
            Button { navigator.pop() } label: {
                Image(systemName: "chevron.left")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(EP.text(.primary, on: .green))
                    .frame(width: 42, height: 42)
                    .background(Circle().fill(Color.white))
                    .accessibilityHidden(true)
            }
            .buttonStyle(.plain)
            .contentShape(Circle())
            .accessibilityLabel("Back")
            .accessibilityIdentifier("booking.back")
            Text("Event details")
                .font(.system(size: 22, weight: .bold))
                .foregroundStyle(EP.text(.primary, on: .green))
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier("booking.title")
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 8)
    }

    private var cancelledBoxes: some View {
        Group {
            HStack(alignment: .top, spacing: 8) {
                Image(systemName: "exclamationmark.triangle.fill")
                    .font(.subheadline)
                    .foregroundStyle(Color(hex: 0x932924))
                    .accessibilityHidden(true)
                Text("Cancelled. Everyone involved was told.\(cancelOutcome().map { " \($0)" } ?? "")")
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(Color(hex: 0x932924))
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color(hex: 0xFFF0ED), in: RoundedRectangle(cornerRadius: 13, style: .continuous))
            .accessibilityIdentifier("booking.cancelledBox")
            if let reason = cancelReasonLabel {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Reason").font(.system(size: 12)).foregroundStyle(Color(hex: 0x566761))
                    HStack(spacing: 6) {
                        Image(systemName: MoveReasonIcon.symbol(key: booking.cancelReasonKey))
                            .foregroundStyle(SagePaint.secondaryText)
                            .accessibilityHidden(true)
                        Text(reason).font(.subheadline.weight(.semibold)) + Text(booking.cancelNote.map { " · \($0)" } ?? "").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    }
                }
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.white, in: RoundedRectangle(cornerRadius: 13, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 13, style: .continuous).stroke(Color(hex: 0xE0E8E4), lineWidth: 1))
                .accessibilityIdentifier("booking.cancelReason")
            }
        }
    }

    private var summaryCard: some View {
        let s = detail.session
        var extras: [String] = []
        if let note = s.locationNote, !note.isEmpty { extras.append(note) }
        if s.courtStatus == "booked" {
            extras.append("Court booked\(s.courtConfirmation.map { " · #\($0)" } ?? "")")
        } else if s.courtStatus == "walk_up" {
            extras.append("First-come courts: arrive a few minutes early.")
        }
        return EventSummaryCard(kind: s.kind, dateLine: VamoFormat.date(s.startsAt, timeZone: s.timezone), title: s.title,
                                timeLine: SessionMoveClash.shortRange(start: s.startsAt, end: s.endsAt, timeZone: s.timezone),
                                duration: EventDurationText.label(start: s.startsAt, end: s.endsAt),
                                placeName: s.locationName, placeAddress: s.locationAddress, extras: extras)
    }

    private var peopleCard: some View {
        let playerLabel = kidNames.count > 1 ? "Players" : "Player"
        return EventWhiteCard(playerName: isSelf ? nil : kidNames.joined(separator: " and "), playerCaption: playerLabel,
                              coachName: detail.session.providerName, coachCaption: detail.session.kind == "hitting" ? "With" : "Coach", coachPhotoUrl: detail.coachPhoto,
                              onCoachTap: { navigator.open(.provider(slug: detail.session.providerSlug), isProvider: false) },
                              priceText: familyPriceText, pillText: pricePill?.0, pillStyle: pricePill?.1 ?? .neutral)
    }

    private var underCardLines: some View {
        Group {
            if (detail.session.description != nil || detail.session.note != nil) && !past && !isCancelled {
                Text([detail.session.description, detail.session.note].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(.system(size: 14)).foregroundStyle(Color(hex: 0x43564E))
                    .accessibilityIdentifier("booking.about")
            }
            if detail.paidCents > 0 && booking.paymentStatus != "credit" && !isCancelled && kidNames.count < 2,
               let paid = VamoFormat.paidLine(paidCents: detail.paidCents, refundedCents: detail.refundedCents) {
                Text(paid + ((detail.paidFeeCents ?? 0) > 0 ? ", \(Labels.shared.pay("feeLine", ["fee": VamoFormat.money(detail.paidFeeCents ?? 0)]))" : ""))
                    .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("booking.paidLine")
            }
            if booking.paymentStatus == "paid_external" && !isCancelled {
                Text(Labels.shared.paymentLabel(booking.paymentStatus, method: booking.payMethod))
                    .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("booking.externalPaid")
            }
            if booking.paymentStatus == "credit" {
                Text(PrepaidLesson.tag).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("booking.credit")
            }
            if !past && !isCancelled {
                RefundNotes(direct: detail.refundDirect, sent: detail.refundSent, id: "booking")
            }
            if let level = VamoFormat.levelLabel(system: detail.session.levelSystem, min: detail.session.levelMin, max: detail.session.levelMax) {
                Text(level).font(.system(size: 14)).foregroundStyle(Color(hex: 0x43564E))
                    .accessibilityIdentifier("booking.level")
            }
            if let summary = detail.summaryText {
                Text(summary).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("booking.summary")
            }
            if let title = detail.confirmationTitle {
                Text(title).font(.subheadline.weight(.medium))
                    .accessibilityIdentifier("booking.confirmation")
            }
        }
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

    private func loadInviteQuote() async {
        guard status == "invited", let playerId = booking.playerId else { return }
        joinQuote = try? await session.api.run(.getJoinQuote, JoinQuoteInput(sessionId: detail.session.id, playerId: playerId))
    }

    private var inviteLines: some View {
        Group {
            if status == "invited" {
                let who = isSelf ? "you" : (kidNames.first ?? detail.playerName)
                Text(BookingInviteLines.inviteLine(coach: detail.session.providerName, who: who, kind: detail.session.kind, priceCents: booking.priceCents))
                    .font(.subheadline.weight(.medium))
                    .accessibilityIdentifier("booking.inviteHead")
                if let quote = joinQuote, let free = BookingInviteLines.freeLine(quote: quote, series: detail.confirmAll != nil, timeZone: detail.session.timezone) {
                    Text(free).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("booking.inviteFree")
                }
                if let expires = booking.offerExpiresAt {
                    Text(BookingInviteLines.answerLine(date: expires, timeZone: detail.session.timezone))
                        .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("booking.inviteAnswer")
                }
            }
        }
    }

    private var preButtons: some View {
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
            if let left = PrepaidLesson.offered(left: detail.prepaidLessonsLeft), status != "invited", booking.paymentStatus != "charging", booking.paymentStatus != "credit", booking.paymentStatus != "paid", booking.paymentStatus != "paid_external", booking.payMethod == nil {
                Button { Task { await usePrepaid() } } label: { Text(PrepaidLesson.optionLabel(left: left)).frame(maxWidth: .infinity) }
                    .buttonStyle(EPProminent())
                    .accessibilityIdentifier("booking.usePrepaid")
            }
            if let change = detail.changeMethod, !change.usable.isEmpty {
                Card {
                    Text(change.title).font(.subheadline.weight(.medium))
                    PayOptionPicker(options: change.usable, selection: Binding { newMethod ?? "" } set: { picked in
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
                        .buttonStyle(EPProminent())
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
            if booking.paymentStatus == "charging" {
                Text("Charging your card…")
                    .font(.subheadline).foregroundStyle(SagePaint.secondaryText).frame(maxWidth: .infinity).accessibilityIdentifier("booking.charging")
            }
        }
        .controlSize(.large)
        .disabled(busy)
        .onAppear { if method == nil { method = detail.invite?.preferredMethod.flatMap { m in invitePay.contains { $0.method == m } ? m : nil } } }
    }

    private var howToPaySection: some View {
        Group {
            let balance = detail.balanceDueCents ?? 0
            if booking.paymentStatus == "charging" {
            } else if let how = detail.howToPay, detail.access != "provider" {
                if let line = PayWords.line(detail.order, payFor: detail.payFor, how: how, balanceCents: balance, reported: claimLabel != nil) {
                    Text(line).font(.subheadline.weight(.medium)).accessibilityIdentifier("booking.order")
                }
                if !how.payNow {
                    HowToPayCard(how: how, othersBehindDisclosure: true, sentShownAbove: (how.sent != nil && detail.headline.tone == "wait") || claimLabel != nil,
                                 inlineNotice: visibleClaimNotice, directPayEnabled: showSent) { await markSent($0, order: detail.order) }
                }
            } else if balance > 0 && detail.access != "provider" {
                if let quote = detail.payByCard {
                    PayByCardButton(quote: quote) { Task { await payBalance() } }
                } else {
                    Text(balanceDueCopy(balance: balance, provider: detail.session.providerName, method: booking.payMethod))
                        .font(.subheadline).foregroundStyle(SagePaint.secondaryText).multilineTextAlignment(.center).frame(maxWidth: .infinity)
                }
            }
        }
    }

    private func postButtons(_ proxy: ScrollViewProxy) -> some View {
        VStack(spacing: 10) {
            if let rule = cancelRuleLine {
                Text(MoveCancelCopy.cantMakeItTitle)
                    .font(.headline).frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("booking.cantMakeIt")
                Text(rule)
                    .font(.subheadline).frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("booking.cancelRuleLine")
            }
            if canReschedule, ownOpenRequest == nil {
                Button { Task { await openReschedule() } } label: { Text("Reschedule").frame(maxWidth: .infinity) }
                    .buttonStyle(.bordered)
                    .accessibilityIdentifier("booking.reschedule")
            }
            if let place = detail.waitPlace {
                WaitPlaceSection(place: place, payOptions: place.payOptions ?? detail.invite?.payOptions ?? [], token: token, timezone: detail.session.timezone, isSelf: session.account?.playerId == place.player.playerId, coachName: detail.session.providerName, scrollTo: { id in withAnimation { proxy.scrollTo(id, anchor: .center) } }, onPlace: { _ in Task { await reload() } }, onTake: { result in Task { await takeOffer(result) } })
            }
            if justCancelledCredit, status == "cancelled", let left = detail.prepaidLessonsLeft {
                Text(MoveCancelCopy.prepaidBackLine(count: 1, left: left))
                    .font(.subheadline).foregroundStyle(SagePaint.secondaryText).frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("booking.prepaidBack")
            }
            if canCancel && status != "invited" && !(status == "waitlisted" && detail.waitPlace != nil) {
                if booking.paymentStatus == "credit", status != "cancelled", let left = detail.prepaidLessonsLeft {
                    Text(MoveCancelCopy.prepaidUsedLine(count: 1, left: left))
                        .font(.subheadline).foregroundStyle(SagePaint.secondaryText).frame(maxWidth: .infinity, alignment: .leading)
                        .accessibilityIdentifier("booking.prepaidUsed")
                }
                if status == "requested" {
                    Card {
                        Text("Asked")
                            .font(.subheadline.weight(.medium)).frame(maxWidth: .infinity, alignment: .leading)
                            .accessibilityIdentifier("booking.asked")
                    }
                } else if status == "confirmed" && started {
                } else if detail.cancelQuote != nil {
                    Button(role: .destructive) { creditAtOpen = booking.paymentStatus == "credit"; showMoveCancel = true } label: { Text(detail.cancelLabel ?? shortCancelLabel).foregroundStyle(SagePaint.destructive).frame(maxWidth: .infinity) }
                        .buttonStyle(.bordered)
                        .accessibilityIdentifier("booking.cancel")
                } else {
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
                                .buttonStyle(EPButtonStyle(role: .destructive))
                                .accessibilityIdentifier("booking.cancelConfirm")
                            Button { confirmCancel = false } label: { Text("Back").frame(maxWidth: .infinity) }
                                .buttonStyle(.bordered)
                                .accessibilityIdentifier("booking.cancelBack")
                        }
                        .id("booking.cancelConfirm")
                        .onAppear { withAnimation { proxy.scrollTo("booking.cancelConfirm", anchor: .center) } }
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
            if detail.session.oneTime != true {
                Button { navigator.open(.series(id: detail.session.offeringId), isProvider: session.account?.isProvider ?? false) } label: { Text("Series details ›").frame(maxWidth: .infinity) }
                    .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("booking.seriesDetails")
            }
        }
    }

    private var cancelRuleLine: String? {
        guard canCancel, !isCancelled, status != "invited", status != "waitlisted", status != "requested",
              let quote = detail.cancelQuote, let first = quote.players.first?.money else { return nil }
        let same = quote.players.allSatisfy { $0.money.freeBecause == first.freeBecause && $0.money.freeUntil == first.freeUntil }
        guard same else { return nil }
        return MoveCancelCopy.menuRuleLine(money: first, coachFirst: rescheduleCoach, timeZone: detail.session.timezone, kind: detail.session.kind)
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

    private func run<T>(_ action: @MainActor () async throws(APIError) -> T, resolveError: ((APIError) -> String)? = nil) async -> T? {
        busy = true
        defer { busy = false }
        return await perform(session, toasts, resolveError: resolveError, action)
    }

    private func usePrepaid() async {
        let captured = checkoutScope(session)
        let outcome = await run({ () async throws(APIError) in try await session.api.run(.usePrepaidLesson, BookingInput(bookingId: booking.id, token: token)) })
        guard captured != nil, checkoutScope(session) == captured else { return }
        if outcome == nil { await reload() } else {
            navigator.recordJustBooked(JustBooked(prepaidUsed: true), bookingId: booking.id)
            readJustBooked()
            session.dataChanged()
        }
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
        paySheet = .balance(BalancePay(title: detail.session.title, subtitle: PayWords.line(detail.order, payFor: detail.payFor, how: detail.howToPay, balanceCents: detail.balanceDueCents ?? 0), kind: .bookingBalance, ref: detail.booking.id, token: token))
    }

    private func accept(allInSeries: Bool) async {
        if !allInSeries, detail.booking.priceCents > 0 {
            showAccept = true
            return
        }
        if allInSeries, detail.confirmAll?.series?.isEmpty == false {
            showSeriesAccept = true
            return
        }
        await acceptDirect(allInSeries: allInSeries)
    }

    private func acceptDirect(allInSeries: Bool) async {
        let captured = checkoutScope(session)
        let coach = detail.session.providerName
        guard let result = await run({ () async throws(APIError) in
            try await session.api.run(.acceptInvite, AcceptInviteInput(bookingId: booking.id, token: token, allInSeries: allInSeries, method: chosen?.method))
        }, resolveError: { PackPay.bookingRefusal($0, coach: coach) }) else { await reload(); return }
        if let url = result.checkoutUrl {
            if let page = HostedPage.booking(url: url, bookingId: booking.id, capturedViewer: captured, session: session) { checkout = page } else { checkoutPlain = HostedPage(url: url) }
        } else {
            navigator.recordJustBooked(JustBooked(), bookingId: booking.id)
            readJustBooked()
            await reload()
            await openCoachChat()
        }
    }

    private func bookedBox(info: JustBooked) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(BookedConfirmCopy.bookedHead(kids: kidNames, isSelf: isSelf, coach: rescheduleCoach, isClass: detail.session.kind == "group" || detail.session.kind == "semi_private"))
            if info.prepaidUsed, let left = detail.prepaidLessonsLeft {
                Text(BookedConfirmCopy.prepaidUsedLine(left: left))
            }
            if info.reported, let claim = claimLabel {
                Text(claim)
            }
        }
        .font(.subheadline.weight(.medium))
        .foregroundStyle(Color(hex: 0x1D5C3A))
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(hex: 0xF0FDF4), in: RoundedRectangle(cornerRadius: 12))
        .accessibilityIdentifier("booking.bookedBox")
    }

    private func readJustBooked() {
        bookedInfo = navigator.takeJustBooked(bookingId: booking.id)
    }

    private func acceptSheetDone() async {
        showAccept = false
        readJustBooked()
        await reload()
        await openCoachChat()
    }

    private func seriesAcceptDone() async {
        showSeriesAccept = false
        readJustBooked()
        await reload()
        await openCoachChat()
    }

    private func acceptSheetCheckout(url: URL) {
        acceptPayPage = url
        showAccept = false
        showSeriesAccept = false
    }

    private func openAcceptPayPage() {
        guard let url = acceptPayPage else { return }
        acceptPayPage = nil
        if let page = HostedPage.booking(url: url, bookingId: booking.id, capturedViewer: checkoutScope(session), session: session) { checkout = page } else { checkoutPlain = HostedPage(url: url) }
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

    private func cancelSend(_ req: MoveCancelSendRequest) async throws(APIError) -> BookingCancelled {
        try await session.api.run(.cancelBooking, CancelBookingInput(bookingId: booking.id, token: token, allInSeries: req.allInSeries ? true : nil, playerIds: req.playerIds, version: req.version, reasonKey: req.reasonKey, note: req.note), idempotencyKey: UUID().uuidString.lowercased())
    }

    private var ownOpenRequest: MoveCard? {
        guard let card = detail.moveRequest, card.isOpen, card.askedBy != "coach" else { return nil }
        return card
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

    private func takeOffer(_ result: TakeOfferResult) async {
        if result.needsCheckout, let address = result.checkoutUrl, let url = URL(string: address) {
            if let page = HostedPage.booking(url: url, bookingId: booking.id, capturedViewer: checkoutScope(session), session: session) { checkout = page } else { checkoutPlain = HostedPage(url: url) }
            return
        }
        await reload()
    }

    private func openReschedule(supersedes: String? = nil, askedFor: String? = nil) async {
        askSupersedes = supersedes
        askAskedFor = askedFor
        showReschedule = true
        loadingTargets = true
        defer { loadingTargets = false }
        if let result = await run({ () async throws(APIError) in try await session.api.run(.listBookingMoveTargets, BookingInput(bookingId: booking.id, token: token)) }) {
            targets = result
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
        content.overlay {
            if presented {
                EPConfirmCard(
                    title: SessionCancelCopy.playerTitle(kind: kind),
                    message: sentence,
                    actionLabel: SessionCancelCopy.playerConfirm(kind: kind),
                    cardId: "booking.moveCant.card",
                    goId: "booking.moveCant.go",
                    backId: "booking.moveCant.back",
                    onAction: { Task { await onConfirm() } },
                    onBack: { presented = false }
                )
            }
        }
    }
}

