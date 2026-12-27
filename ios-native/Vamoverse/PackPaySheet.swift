import SwiftUI
import VamoKit

struct BalancePay: Identifiable, Sendable, Equatable {
    enum Kind: String, Sendable { case bookingBalance, bookingCheckout, eventBalance, eventCheckout }
    let title: String
    let subtitle: String?
    let kind: Kind
    let ref: String
    let token: String?
    let orderId: String?
    let covers: [String]?
    var id: String { "\(kind.rawValue):\(ref)" }
    init(title: String, subtitle: String?, kind: Kind, ref: String, token: String?, orderId: String? = nil, covers: [String]? = nil) {
        self.title = title
        self.subtitle = subtitle
        self.kind = kind
        self.ref = ref
        self.token = token
        self.orderId = orderId
        self.covers = covers
    }
}

struct EventSignupPay: Identifiable, Sendable {
    let title: String
    let subtitle: String?
    let payeeFirst: String
    let input: RegisterInput
    let signupTerms: CampSignupTermsData?
    init(title: String, subtitle: String?, payeeFirst: String, input: RegisterInput, signupTerms: CampSignupTermsData? = nil) {
        self.title = title; self.subtitle = subtitle; self.payeeFirst = payeeFirst; self.input = input; self.signupTerms = signupTerms
    }
    var id: String { "signup:\(input.eventId):\(input.requestId)" }
    var optionId: String? { input.entries.first?.optionId }
    var playerIds: [String] { input.entries.map(\.playerId) }
}

enum PaySheetSource: Identifiable, Sendable {
    case pack(pack: CreditPackage, coachFirst: String, zone: String?)
    case balance(BalancePay)
    case signup(EventSignupPay)
    var id: String {
        switch self {
        case .pack(let pack, _, _): return "pack:\(pack.id)"
        case .balance(let pay): return pay.id
        case .signup(let pay): return pay.id
        }
    }
}

struct PackPaySheet: View {
    let source: PaySheetSource
    let paid: @MainActor () async -> Void
    let checkout: @MainActor (URL) -> Void
    var onSignup: ((Registered) -> Void)?
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @Environment(\.dismiss) private var dismiss
    @State private var quote: PaySheetQuote?
    @State private var offered: PackageQuote?
    @State private var method: PayMethod?
    @State private var busy = false
    @State private var failed = false
    @State private var confirmingSent = false
    @State private var pendingSignup: Registered?
    @State private var balanceDetail: BookingDetail?
    @State private var requestId = UUID().uuidString.lowercased()
    @State private var billTerms: CampBillTerms?
    @State private var billOrderId: String?

    private struct CampBillTerms {
        let data: CampSignupTermsData
        let freeUntil: Date
        let players: [CancelQuotePlayer]
        let parts: [RegistrationBillPart]
        let refundDays: Int
        let paidCents: Int
        let timeZone: String
        let coachFirst: String
        let noun: String
    }

    init(source: PaySheetSource, paid: @MainActor @escaping () async -> Void, checkout: @MainActor @escaping (URL) -> Void, onSignup: ((Registered) -> Void)? = nil) {
        self.source = source
        self.paid = paid
        self.checkout = checkout
        self.onSignup = onSignup
    }

    init(pack: CreditPackage, coachFirst: String, zone: String? = nil, paid: @MainActor @escaping () async -> Void, checkout: @MainActor @escaping (URL) -> Void) {
        self.init(source: .pack(pack: pack, coachFirst: coachFirst, zone: zone), paid: paid, checkout: checkout)
    }

    private var chosen: PayOption? { quote?.payOptions.first { $0.method == method } }

    private var balanceNote: String? {
        guard case .balance(let pay) = source, pay.orderId == nil,
              pay.kind == .bookingBalance || pay.kind == .bookingCheckout,
              let detail = balanceDetail, let quote, let chosen else { return nil }
        return BalancePayNote.note(status: detail.booking.status, rule: detail.cancelTerms?.rule, quote: detail.cancelQuote, payFor: detail.payFor, priceCents: detail.payByCard?.amountCents ?? detail.balanceDueCents ?? detail.howToPay?.amountCents ?? 0, cardFeeCents: detail.payByCard?.processingFeeCents ?? 0, method: chosen.method, coach: quote.payeeFirst)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if let quote {
                        Text(quote.title).font(.headline)
                            .accessibilityIdentifier("packs.pay.title")
                        if let subtitle = quote.subtitle {
                            Text(subtitle).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        }
                        if case .balance = source, quote.amountCents == 0 {
                            if let sent = quote.sent {
                                Text(VamoFormat.sentNote(sent, coach: quote.payeeFirst))
                                    .font(.subheadline).padding(10).frame(maxWidth: .infinity, alignment: .leading)
                                    .background(SagePaint.successFill, in: RoundedRectangle(cornerRadius: 10))
                                    .accessibilityIdentifier("packs.pay.settled")
                            } else {
                                Text(SentConfirmCopy.nothingOwed)
                                    .font(.subheadline).foregroundStyle(SagePaint.secondaryText).frame(maxWidth: .infinity, alignment: .leading)
                                    .accessibilityIdentifier("packs.pay.settled")
                            }
                        } else {
                        Text(VamoFormat.money(quote.amountCents)).font(.title3.bold())
                            .accessibilityIdentifier("packs.pay.amount")
                        if let dayLines = quote.dayLines, !dayLines.isEmpty {
                            VStack(alignment: .leading, spacing: 4) {
                                ForEach(dayLines, id: \.self) { line in
                                    Text(line).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                                }
                            }
                            .accessibilityIdentifier("packs.pay.sessions")
                        }
                        if let terms = quote.terms, !terms.isEmpty, billLines == nil {
                            Text(terms).font(.caption).foregroundStyle(SagePaint.secondaryText)
                                .accessibilityIdentifier("packs.pay.terms")
                        }
                        if let note = balanceNote {
                            Text(note).font(.caption).foregroundStyle(SagePaint.secondaryText)
                                .accessibilityIdentifier("packs.pay.billNote")
                        }
                        if let notice = quote.notice {
                            Text(notice).font(.subheadline.weight(.medium)).padding(10).frame(maxWidth: .infinity, alignment: .leading)
                                .background(SagePaint.warningFill, in: RoundedRectangle(cornerRadius: 10))
                                .accessibilityIdentifier("packs.pay.notice")
                        }
                        Text("How to pay").font(.subheadline.weight(.semibold))
                        PayOptionPicker(options: quote.payOptions, selection: Binding { method ?? "" } set: { method = $0 })
                        methodBlock(quote: quote)
                        totalCard
                        if case .signup(let pay) = source, let terms = pay.signupTerms, let method, let lines = CampSignupTerms.box(terms: terms, method: method) {
                            Card {
                                ForEach(lines, id: \.self) { line in
                                    Text(line).font(.caption).foregroundStyle(SagePaint.secondaryText)
                                        .accessibilityIdentifier("packs.pay.terms")
                                }
                            }
                        }
                        if let lines = billLines {
                            Card {
                                ForEach(lines, id: \.self) { line in
                                    Text(line).font(.caption).foregroundStyle(SagePaint.secondaryText)
                                        .accessibilityIdentifier("packs.pay.billTerms")
                                }
                            }
                        }
                        if case .pack(_, _, let zone) = source, let pack = offered?.package {
                            Text(PackText.useByLine(kinds: pack.kinds, minutes: pack.durationMinutes, validDays: pack.validDays, zone: zone ?? TimeZone.current.identifier))
                                .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                                .accessibilityIdentifier("packs.pay.validity")
                        }
                        Button(PackPay.confirmLabel(method: method, totalCents: chosen?.totalCents ?? quote.amountCents)) { Task { await pay() } }
                            .buttonStyle(EPProminent())
                            .disabled(busy || method == nil)
                            .frame(maxWidth: .infinity)
                            .accessibilityIdentifier("packs.pay.confirm")
                            .fullScreenCover(isPresented: $confirmingSent) {
                                if pendingSignup != nil {
                                    SentQuestionBox(title: SentConfirmCopy.signupSentTitle(amount: VamoFormat.money(chosen?.priceCents ?? quote.amountCents), coachFirst: quote.payeeFirst),
                                                    message: SentConfirmCopy.message(amount: VamoFormat.money(chosen?.priceCents ?? quote.amountCents), coachName: quote.payeeFirst),
                                                    options: [(id: "yes", label: SentConfirmCopy.signupYes)], backTitle: SentConfirmCopy.signupNotYet,
                                                    onPick: { _ in confirmingSent = false; Task { await signupSentYes() } }, onBack: { confirmingSent = false; Task { await signupSentNotYet() } })
                                    .presentationBackground(.clear)
                                } else {
                                    SentQuestionBox(title: SentConfirmCopy.question(amount: VamoFormat.money(abs(quote.amountCents)), coachFirst: quote.payeeFirst, methodLabel: method.map(moneyMethodLabel), item: quote.title),
                                                    message: SentConfirmCopy.message(amount: VamoFormat.money(abs(quote.amountCents)), coachName: quote.payeeFirst),
                                                    options: [(id: "yes", label: SentConfirmCopy.confirm)], backTitle: SentConfirmCopy.back,
                                                    onPick: { _ in confirmingSent = false; Task { guard let method else { return }; await payConfirmed(method: method) } }, onBack: { confirmingSent = false })
                                    .presentationBackground(.clear)
                                }
                            }
                        }
                    } else if failed {
                        Text("Something went wrong").font(.headline)
                        Button("Retry") { Task { await load() } }
                            .buttonStyle(EPProminent())
                            .accessibilityIdentifier("packs.pay.retry")
                    } else {
                        ProgressView()
                            .frame(maxWidth: .infinity, minHeight: 200)
                    }
                }
                .padding()
            }
            .task { await load() }
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Back") { dismiss() }.accessibilityIdentifier("packs.pay.back") } }
        }
        .toastLayer(toasts)
    }

    @ViewBuilder private func methodBlock(quote: PaySheetQuote) -> some View {
        if let payHow = quote.payHow, let method {
            switch method {
            case "venmo":
                if let handle = payHow.venmoHandle { venmoBlock(title: quote.title, handle: handle, qr: payHow.venmoQr, amountCents: chosen?.priceCents ?? quote.amountCents) }
            case "zelle":
                if payHow.zelleContact != nil || payHow.zelleQr != nil {
                    zelleBlock(payeeFirst: quote.payeeFirst, contact: payHow.zelleContact, qr: payHow.zelleQr, amountCents: chosen?.priceCents ?? quote.amountCents)
                }
            case "cash":
                Text(Labels.shared.pay("cashLine", ["coach": quote.payeeFirst])).font(.subheadline)
                    .accessibilityIdentifier("packs.pay.cash")
            default:
                EmptyView()
            }
        }
    }

    private func venmoBlock(title: String, handle: String, qr: String?, amountCents: Int) -> some View {
        VenmoPayBlock(title: title, handle: handle, qr: qr, amountCents: amountCents)
    }

    private func zelleBlock(payeeFirst: String, contact: String?, qr: String?, amountCents: Int) -> some View {
        ZellePayBlock(payeeFirst: payeeFirst, contact: contact, qr: qr, amountCents: amountCents)
    }

    @ViewBuilder private var totalCard: some View {
        if let chosen, method == "card", chosen.processingFeeCents > 0 {
            VStack(alignment: .leading, spacing: 2) {
                Text("Card fee \(VamoFormat.money(chosen.processingFeeCents))").font(.caption).foregroundStyle(SagePaint.secondaryText)
                Text("Total \(VamoFormat.money(chosen.totalCents))").font(.subheadline.weight(.semibold))
            }
            .accessibilityIdentifier("packs.pay.total")
        } else if let chosen {
            Text("Total \(VamoFormat.money(chosen.totalCents))").font(.subheadline.weight(.semibold))
                .accessibilityIdentifier("packs.pay.total")
        }
    }

    private func load() async {
        failed = false
        do throws(APIError) {
            switch source {
            case .pack(let listed, let coachFirst, _):
                let fresh = try await session.api.run(.quotePackage, PackageQuoteInput(packageId: listed.id))
                let pack = fresh.package
                offered = fresh
                quote = PackPayQuote.map(packName: pack.name, coachFirst: coachFirst, summary: PackText.publicSummary(pack), priceCents: pack.priceCents, quote: fresh)
                method = fresh.suggestedMethod ?? fresh.payOptions.first?.method
            case .balance(let pay):
                quote = BalancePayQuote.usable(try await balanceQuote(pay), opensCheckout: pay.kind == .bookingCheckout || pay.kind == .eventCheckout)
                method = quote?.suggestedMethod ?? quote?.payOptions.first?.method
                if quote == nil, pay.kind == .bookingCheckout || pay.kind == .eventCheckout {
                    await legacyCardCheckout(pay)
                }
            case .signup(let pay):
                guard let optionId = pay.optionId, !pay.playerIds.isEmpty else { failed = true; return }
                let fresh = try await session.api.run(.quoteEvent, EventsQuoteInput(eventId: pay.input.eventId, optionId: optionId, playerIds: pay.playerIds))
                quote = PackPayQuote.mapSignup(title: pay.title, subtitle: pay.subtitle, payeeFirst: pay.payeeFirst, quote: fresh)
                method = fresh.suggestedMethod ?? fresh.payOptions.first?.method
                if quote?.payOptions.isEmpty == true { failed = true }
            }
            if quote == nil, failed == false, method == nil {
                switch source {
                case .balance(let pay) where pay.kind == .bookingCheckout || pay.kind == .eventCheckout:
                    break
                default:
                    failed = true
                }
            }
        } catch {
            session.handle(error)
            if quote == nil { failed = true }
        }
    }

    private func balanceQuote(_ pay: BalancePay) async throws(APIError) -> PaySheetQuote? {
        switch pay.kind {
        case .bookingBalance, .bookingCheckout:
            let detail: BookingDetail = try await session.api.run(.getBooking, BookingInput(bookingId: pay.ref, token: pay.token))
            let notice = detail.booking.paymentStatus == "failed" && detail.headline.tone == "bad" ? detail.headline.title : nil
            balanceDetail = detail
            billOrderId = Self.billOrder(pay, detail.payFor, detail.order)
            return BalancePayQuote.make(title: detail.payFor?.title(pay.title, item: detail.session.title, covers: pay.covers) ?? pay.title, subtitle: pay.subtitle, amountCents: detail.balanceDueCents ?? 0, payeeName: detail.howToPay?.payeeName ?? detail.session.providerName, payByCard: detail.payByCard, how: detail.howToPay, notice: notice,
                                        dayLines: await orderDayLines(pay.orderId), terms: pay.orderId == nil ? nil : detail.cancelTerms?.summary)
        case .eventBalance, .eventCheckout:
            balanceDetail = nil
            let detail = try await session.api.run(.getRegistration, RegistrationInput(registrationId: pay.ref, token: pay.token))
            if pay.kind == .eventCheckout, let playerId = detail.registration.playerId,
               let quoted = try? await session.api.run(.quoteEvent, EventsQuoteInput(eventId: detail.registration.eventId, optionId: detail.registration.optionId, playerIds: [playerId])) {
                let payee = detail.howToPay?.payeeName.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                return PackPayQuote.mapSignup(title: pay.title, subtitle: pay.subtitle, payeeFirst: payee.split(separator: " ").first.map(String.init) ?? payee, quote: quoted)
            }
            if pay.kind == .eventBalance {
                billTerms = campBillTerms(detail: detail, billCents: detail.balanceDueCents)
            }
            billOrderId = Self.billOrder(pay, detail.payFor, detail.order)
            return BalancePayQuote.make(title: detail.payFor?.title(pay.title, item: detail.event.title, covers: pay.covers) ?? pay.title, subtitle: pay.subtitle, amountCents: detail.balanceDueCents, payeeName: detail.howToPay?.payeeName ?? "", payByCard: detail.payByCard, how: detail.howToPay,
                                                    notice: detail.registration.paymentStatus == "failed" && detail.headline.tone == "bad" ? detail.headline.title : nil,
                                                    dayLines: await orderDayLines(pay.orderId), terms: pay.orderId == nil ? nil : detail.cancelTerms?.summary)
        }
    }

    private var billLines: [String]? {
        guard case .balance(let pay) = source, pay.kind == .eventBalance,
              let bill = billTerms, let method else { return nil }
        if let kids = CampSignupTerms.billKidLines(players: bill.players, parts: bill.parts, refundFullDaysBefore: bill.refundDays,
                                                   paidCents: bill.paidCents, timeZone: bill.timeZone, coachFirst: bill.coachFirst, method: method, noun: bill.noun) {
            return kids
        }
        return CampSignupTerms.billBox(terms: bill.data, method: method, freeUntil: bill.freeUntil)
    }

    private func campBillTerms(detail: RegistrationDetail, billCents: Int) -> CampBillTerms? {
        guard let terms = detail.cancelTerms, let freeUntil = terms.freeUntil, let latePct = terms.lateRefundPct else { return nil }
        let starts = detail.days.filter { $0.status != "cancelled" }.map(\.startsAt)
        let paying = detail.payFor?.players(detail.cancelQuote) ?? detail.cancelQuote?.players ?? []
        guard let first = CampSignupTerms.billStart(players: paying) ?? starts.min() else { return nil }
        let coach = detail.hosts.first?.name.split(separator: " ").first.map(String.init) ?? ""
        let price = CampSignupTerms.billPriceExcludingFees(parts: detail.parts, fallbackCents: billCents)
        let noun = detail.event.kind == "match" ? "tournament" : "camp"
        let data = CampSignupTermsData(fullRefundDaysBefore: 0, lateRefundPct: latePct, timeZone: detail.event.timezone, coachFirst: coach,
                                       children: [CampSignupTermsChild(name: detail.registration.playerName, priceCents: price, firstStart: first)], noun: noun)
        return CampBillTerms(data: data, freeUntil: freeUntil, players: paying, parts: detail.parts ?? [],
                             refundDays: detail.event.refund.fullRefundDaysBefore, paidCents: paying.reduce(0) { $0 + $1.money.paidCents },
                             timeZone: detail.event.timezone, coachFirst: coach, noun: noun)
    }

    private static func billOrder(_ pay: BalancePay, _ payFor: PayFor?, _ order: OrderSummary?) -> String? {
        pay.orderId ?? ((payFor?.ids.count ?? 0) > 1 ? order?.id : nil)
    }

    private func orderDayLines(_ orderId: String?) async -> [String]? {
        guard let orderId else { return nil }
        guard let payment: MoneyPaymentDetail.OrderPayment = try? await session.api.run(.getOrderPayment, OrderIdInput(orderId: orderId)) else { return nil }
        let rows = MoneyPaymentDetail.dayRows(lines: payment.lines)
        return rows.isEmpty ? nil : rows.map(\.text)
    }

    private func openCheckout(_ url: URL) async {
        dismiss()
        try? await Task.sleep(for: .milliseconds(600))
        checkout(url)
    }

    private func spotCheckout(_ pay: BalancePay) async throws(APIError) -> URL? {
        let answer = try await session.api.run(.openRegistrationCheckout, RegistrationInput(registrationId: pay.ref, token: pay.token), idempotencyKey: requestId)
        if let url = answer.checkoutUrl { return url }
        requestId = UUID().uuidString.lowercased()
        if let line = answer.repriced?.line, !line.isEmpty { toasts.warn(line, seconds: 8) }
        return nil
    }

    private func legacyCardCheckout(_ pay: BalancePay) async {
        do throws(APIError) {
            let url: URL
            switch pay.kind {
            case .bookingCheckout:
                url = try await session.api.run(.openBookingCheckout, BookingInput(bookingId: pay.ref, token: pay.token), idempotencyKey: requestId).checkoutUrl
            case .eventCheckout:
                guard let spot = try await spotCheckout(pay) else { await paid(); dismiss(); return }
                url = spot
            default:
                failed = true
                return
            }
            await openCheckout(url)
        } catch {
            if openStoppedScreen(error) { return }
            session.handle(error)
            toasts.error(error)
            failed = true
        }
    }

    private func pay() async {
        guard let method, !busy else { return }
        if needsSentConfirm { confirmingSent = true; return }
        await payConfirmed(method: method)
    }

    private var needsSentConfirm: Bool {
        guard method != "card", method != "cash" else { return false }
        if case .balance = source { return true }
        return false
    }

    private var signupNeedsSentConfirm: Bool {
        if case .signup = source, let method, method != "card", method != "cash" { return true }
        return false
    }

    private func signupSentYes() async {
        guard let pending = pendingSignup, let method else { return }
        busy = true
        defer { busy = false }
        do throws(APIError) {
            if let order = pending.order {
                _ = try await session.api.run(.markOrderSent, OrderMarkSentInput(orderId: order.id, method: method))
            } else {
                for registration in pending.registrations {
                    do throws(APIError) {
                        _ = try await session.api.run(.markRegistrationSent, EventMarkSentInput(registrationId: registration.id, token: nil, method: method, seenAmountCents: registration.priceCents))
                    } catch {
                        if await sentFailed(error) { return }
                        throw error
                    }
                }
            }
            pendingSignup = nil
            if let signup = onSignup {
                dismiss()
                signup(pending)
            } else {
                await success(SentConfirmCopy.signupSignedTold(player: pending.registrations.first?.playerName ?? "", coachFirst: quote?.payeeFirst ?? "", amount: VamoFormat.money(chosen?.priceCents ?? quote?.amountCents ?? 0)))
            }
        } catch {
            if openStoppedScreen(error, fallbackIds: pendingSignup?.registrations.map(\.id) ?? []) { return }
            session.handle(error)
            toasts.error(error)
        }
    }

    private func signupSentNotYet() async {
        guard let pending = pendingSignup else { return }
        pendingSignup = nil
        if let signup = onSignup {
            dismiss()
            signup(pending)
        } else {
            await success(pending.message ?? SentConfirmCopy.signupSigned(player: pending.registrations.first?.playerName ?? ""))
        }
    }

    private func payConfirmed(method: PayMethod) async {
        busy = true
        defer { busy = false }
        do throws(APIError) {
            switch source {
            case .pack(let pack, _, _):
                do throws(APIError) {
                    let result = try await session.api.run(.buyPackage, PackageBuyInput(packageId: pack.id, method: method, seenCents: quote?.amountCents, version: offered?.version), idempotencyKey: requestId)
                    if let url = result.checkoutUrl {
                        await openCheckout(url)
                    } else {
                        await success(PackPay.doneMessage(method: method, coachFirst: quote?.payeeFirst ?? "", amountCents: chosen?.priceCents ?? quote?.amountCents ?? 0, serverMessage: result.message))
                    }
                } catch {
                    if await packPriceChanged(error, pack: pack) { return }
                    throw error
                }
            case .balance(let pay):
                if method == "card" {
                    let url: URL
                    if let orderId = pay.orderId {
                        url = try await session.api.run(.payOrderByCard, OrderIdInput(orderId: orderId), idempotencyKey: requestId).checkoutUrl
                    } else {
                        switch pay.kind {
                        case .bookingBalance:
                            url = try await session.api.run(.payBookingBalance, BookingInput(bookingId: pay.ref, token: pay.token), idempotencyKey: requestId).checkoutUrl
                        case .bookingCheckout:
                            url = try await session.api.run(.openBookingCheckout, BookingInput(bookingId: pay.ref, token: pay.token), idempotencyKey: requestId).checkoutUrl
                        case .eventBalance:
                            url = try await session.api.run(.payRegistrationBalance, RegistrationInput(registrationId: pay.ref, token: pay.token), idempotencyKey: requestId).checkoutUrl
                        case .eventCheckout:
                            guard let spot = try await spotCheckout(pay) else {
                                await load()
                                if quote?.payOptions.contains(where: { $0.method == method }) == true { self.method = method }
                                return
                            }
                            url = spot
                        }
                    }
                    await openCheckout(url)
                } else if let orderId = billOrderId {
                    if let ack = PackPay.cashAckMessage(method: method, scope: .order, coachFirst: quote?.payeeFirst ?? "", amountCents: chosen?.priceCents ?? quote?.amountCents ?? 0) {
                        await success(ack)
                    } else {
                        do throws(APIError) {
                            _ = try await session.api.run(.markOrderSent, OrderMarkSentInput(orderId: orderId, method: method))
                        } catch {
                            if await sentFailed(error) { return }
                            throw error
                        }
                        await success(PackPay.doneMessage(method: method, coachFirst: quote?.payeeFirst ?? "", amountCents: chosen?.priceCents ?? quote?.amountCents ?? 0, serverMessage: nil))
                    }
                } else if pay.kind == .bookingBalance || pay.kind == .bookingCheckout {
                    if let ack = PackPay.cashAckMessage(method: method, scope: .booking, coachFirst: quote?.payeeFirst ?? "", amountCents: chosen?.priceCents ?? quote?.amountCents ?? 0) {
                        await success(ack)
                    } else {
                        do throws(APIError) {
                            _ = try await session.api.run(.markBookingSent, MarkSentInput(bookingId: pay.ref, token: pay.token, method: method, seenAmountCents: abs(quote?.amountCents ?? 0)))
                        } catch {
                            if await sentFailed(error) { return }
                            throw error
                        }
                        await success(PackPay.doneMessage(method: method, coachFirst: quote?.payeeFirst ?? "", amountCents: chosen?.priceCents ?? quote?.amountCents ?? 0, serverMessage: nil))
                    }
                } else {
                    if let ack = PackPay.cashAckMessage(method: method, scope: .registration, coachFirst: quote?.payeeFirst ?? "", amountCents: chosen?.priceCents ?? quote?.amountCents ?? 0) {
                        await success(ack)
                    } else {
                        do throws(APIError) {
                            _ = try await session.api.run(.markRegistrationSent, EventMarkSentInput(registrationId: pay.ref, token: pay.token, method: method, seenAmountCents: abs(quote?.amountCents ?? 0)))
                        } catch {
                            if await sentFailed(error) { return }
                            throw error
                        }
                        await success(PackPay.doneMessage(method: method, coachFirst: quote?.payeeFirst ?? "", amountCents: chosen?.priceCents ?? quote?.amountCents ?? 0, serverMessage: nil))
                    }
                }
            case .signup(let pay):
                let base = pay.input
                let result = try await session.api.run(.registerForEvent, RegisterInput(eventId: base.eventId, requestId: base.requestId, method: method, photoConsent: base.photoConsent, waiver: base.waiver, entries: base.entries))
                if signupNeedsSentConfirm {
                    pendingSignup = result
                    confirmingSent = true
                } else if let signup = onSignup {
                    dismiss()
                    signup(result)
                } else if let url = result.checkoutUrl {
                    await openCheckout(url)
                } else {
                    dismiss()
                    await success(PackPay.doneMessage(method: method, coachFirst: quote?.payeeFirst ?? "", amountCents: chosen?.priceCents ?? quote?.amountCents ?? 0, serverMessage: result.message))
                }
            }
        } catch {
            if openStoppedScreen(error) { return }
            session.handle(error)
            toasts.error(error)
        }
    }

    private func openStoppedScreen(_ error: APIError, fallbackIds: [String]? = nil) -> Bool {
        var fallback = fallbackIds ?? []
        if fallback.isEmpty, case .balance(let pay) = source { fallback = [pay.ref] }
        guard let ids = SpotStop.ids(error: error, fallback: fallback), !ids.isEmpty else { return false }
        var token: String?
        if case .balance(let pay) = source { token = pay.token }
        dismiss()
        navigator.open(.registration(id: ids[0], token: token), isProvider: session.account?.isProvider ?? false)
        return true
    }

    private func packPriceChanged(_ error: APIError, pack: CreditPackage) async -> Bool {
        guard error.reason == "amount_changed" else { return false }
        requestId = UUID().uuidString.lowercased()
        do throws(APIError) {
            let fresh = try await session.api.run(.quotePackage, PackageQuoteInput(packageId: pack.id))
            offered = fresh
            if let quote {
                self.quote = PackPayQuote.repriced(quote: quote, fresh: fresh, message: error.message)
            }
            if let method, !fresh.payOptions.contains(where: { $0.method == method }) {
                self.method = fresh.suggestedMethod ?? fresh.payOptions.first?.method
            }
        } catch {
            if error.status == 404 {
                toasts.warn(error.message, seconds: 6)
                dismiss()
            } else {
                session.handle(error)
                toasts.error(error)
            }
        }
        return true
    }

    private func sentFailed(_ error: APIError) async -> Bool {
        if error.reason == "amount_changed", let changed = error.detailNumber("amountCents") {
            toasts.warn(SentConfirmCopy.changedAmount(VamoFormat.money(changed)), seconds: 6)
            await load()
            return true
        }
        if error.reason == "nothing_owed" {
            toasts.warn(SentConfirmCopy.nothingOwed, seconds: 6)
            await load()
            await paid()
            return true
        }
        return false
    }

    private func success(_ message: String) async {
        toasts.success(message)
        await paid()
        dismiss()
    }
}
