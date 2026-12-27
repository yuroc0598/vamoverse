import SwiftUI
import VamoKit

struct AcceptPaySheet: View {
    let bookingId: String
    let token: String?
    let allInSeries: Bool
    let onDone: () -> Void
    let onCheckout: (URL) -> Void
    let onClose: () -> Void
    var onFilled: ((FilledUpInfo) -> Void)? = nil
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @Environment(\.openURL) private var openURL
    @State private var detail: BookingDetail?
    @State private var failed = false
    @State private var method: PayMethod?
    @State private var useCredit = false
    @State private var pending = false
    @State private var sentences: [String: String] = [:]
    @State private var addingLevel: Player?

    private var coachFirst: String {
        BookingReschedule.coachFirst(detail?.session.providerName ?? "")
    }
    private var kidName: String? {
        guard let detail, let playerId = detail.booking.playerId,
              playerId != session.account?.playerId else { return nil }
        return BookingReschedule.coachFirst(detail.playerName)
    }
    private var options: [PayOption] { detail?.invite?.payOptions ?? [] }
    private var creditsLeft: Int { detail?.prepaidLessonsLeft ?? 0 }
    private var chosen: PayOption? { options.first { $0.method == method } }
    private var creditPays: Bool { useCredit && creditsLeft > 0 }
    private var priceCents: Int { detail?.booking.priceCents ?? 0 }
    private var amountCents: Int { creditPays ? 0 : priceCents }

    private var confirmLabel: String {
        if creditPays { return AcceptInviteCopy.book }
        guard let chosen else { return AcceptInviteCopy.book }
        switch chosen.method {
        case "card": return AcceptInviteCopy.bookTotal(totalCents: chosen.totalCents)
        case "cash": return AcceptInviteCopy.payAtCourt
        default: return AcceptInviteCopy.sentIt
        }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if let detail {
                        Text(AcceptInviteCopy.title(kind: detail.session.kind, sessionTitle: detail.session.title, coach: coachFirst))
                            .font(.headline)
                            .accessibilityIdentifier("acceptPay.title")
                        Text(line1(detail: detail))
                            .font(.subheadline)
                            .foregroundStyle(SagePaint.secondaryText)
                        if let expires = detail.booking.offerExpiresAt {
                            Text(AcceptInviteCopy.answerByLine(date: expires, timeZone: detail.session.timezone))
                                .font(.subheadline)
                                .foregroundStyle(SagePaint.secondaryText)
                        }
                        Text(VamoFormat.money(amountCents))
                            .font(.title3.bold())
                            .accessibilityIdentifier("acceptPay.amount")
                        Text(AcceptInviteCopy.howToPay)
                            .font(.subheadline.weight(.semibold))
                        if creditsLeft > 0 {
                            Button {
                                useCredit = true
                            } label: {
                                HStack {
                                    Text(AcceptInviteCopy.prepaidLeft(count: creditsLeft))
                                        .font(.subheadline)
                                        .foregroundStyle(Color.primary)
                                    Spacer(minLength: 8)
                                    if creditPays {
                                        Image(systemName: "checkmark")
                                            .foregroundStyle(SagePaint.positive)
                                            .accessibilityHidden(true)
                                    }
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(.vertical, 8)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("acceptPay.prepaid")
                        }
                        PayOptionPicker(options: options, selection: Binding { useCredit ? "" : (method ?? "") } set: { pick in
                            useCredit = false
                            method = pick
                        }, showsTiming: sentences[method ?? ""] == nil)
                        if let kidName {
                            Text(AcceptInviteCopy.noLogin(kid: kidName))
                                .font(.subheadline)
                                .foregroundStyle(SagePaint.secondaryText)
                        }
                        if !creditPays, let chosen {
                            whiteBox(detail: detail, option: chosen)
                        }
                        if !creditPays, let chosen, chosen.method == "venmo", let venmo = detail.howToPay?.venmo {
                            venmoBlock(handle: venmo.handle, appUrl: venmo.appUrl, webUrl: venmo.webUrl)
                        }
                        if !creditPays, let chosen, chosen.method == "zelle", let contact = detail.howToPay?.zelle?.contact {
                            zelleBlock(contact: contact)
                        }
                        Button(pending ? AcceptInviteCopy.booking : confirmLabel) { Task { await confirm() } }
                            .buttonStyle(EPProminent())
                            .disabled(pending || (!creditPays && chosen == nil))
                            .frame(maxWidth: .infinity)
                            .accessibilityIdentifier("acceptPay.confirm")
                    } else if failed {
                        Text("Something went wrong").font(.headline)
                        Button("Retry") { Task { await load() } }
                            .buttonStyle(EPProminent())
                            .accessibilityIdentifier("acceptPay.retry")
                    } else {
                        ProgressView()
                            .frame(maxWidth: .infinity, minHeight: 200)
                    }
                }
                .padding()
            }
            .task { await load() }
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(AcceptInviteCopy.close) { onClose() }.accessibilityIdentifier("acceptPay.close") } }
        }
        .toastLayer(toasts)
        .inviteLevelAskSheet(player: $addingLevel) { await load() }
    }

    private func line1(detail: BookingDetail) -> String {
        let when = AcceptInviteCopy.whenLine(start: detail.session.startsAt, end: detail.session.endsAt, timeZone: detail.session.timezone)
        if let kidName { return "\(kidName) · \(when)" }
        return when
    }

    private func whiteBox(detail: BookingDetail, option: PayOption) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            whiteRow(label: "Player", value: kidName ?? "Me")
            whiteRow(label: "Method", value: PayWayCopy.label(option.method))
            if option.method == "card", option.processingFeeCents > 0 {
                whiteRow(label: "Card fee", value: VamoFormat.money(option.processingFeeCents))
            }
            whiteRow(label: "To pay", value: VamoFormat.money(option.totalCents))
            if let sentence = sentences[option.method] {
                Text(sentence)
                    .font(.subheadline)
                    .foregroundStyle(SagePaint.secondaryText)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.white, in: RoundedRectangle(cornerRadius: 12))
        .accessibilityIdentifier("acceptPay.box")
    }

    private func whiteRow(label: String, value: String) -> some View {
        HStack {
            Text(label)
                .font(.subheadline)
                .foregroundStyle(SagePaint.secondaryText)
            Spacer(minLength: 12)
            Text(value)
                .font(.subheadline)
                .foregroundStyle(EP.ink)
        }
    }

    private func venmoBlock(handle: String, appUrl: URL, webUrl: URL) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(AcceptInviteCopy.venmoExplainer(amountCents: priceCents, coach: coachFirst))
                .font(.subheadline)
            Text("@\(handle)")
                .font(.subheadline)
                .foregroundStyle(SagePaint.secondaryText)
            Button {
                openURL(appUrl) { accepted in if !accepted { openURL(webUrl) } }
            } label: { Label("Open Venmo", systemImage: "arrow.up.forward.app").frame(maxWidth: .infinity) }
                .buttonStyle(.bordered)
                .accessibilityIdentifier("acceptPay.venmo")
        }
    }

    private func zelleBlock(contact: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(AcceptInviteCopy.zelleExplainer(amountCents: priceCents, contact: contact))
                .font(.subheadline)
            CopyRow(label: "Zelle", value: contact, id: "contact")
        }
    }

    private func load() async {
        failed = false
        do throws(APIError) {
            let fresh: BookingDetail = try await session.api.run(.getBooking, BookingInput(bookingId: bookingId, token: token))
            let picked = detail != nil && (creditPays || method != nil)
            detail = fresh
            if picked {
                if useCredit, creditsLeft == 0 { useCredit = false }
            } else if creditsLeft > 0 {
                useCredit = true
            } else {
                method = fresh.invite?.payOptions.first { $0.method == "card" }?.method ?? fresh.invite?.payOptions.first?.method
            }
            if let playerId = fresh.booking.playerId {
                if let quote: JoinQuote = try? await session.api.run(.getJoinQuote, JoinQuoteInput(sessionId: fresh.session.id, playerId: playerId)) {
                    sentences = quote.terms?.sentences ?? [:]
                }
            }
        } catch {
            session.handle(error)
            if detail == nil { failed = true }
        }
    }

    private func confirm() async {
        if pending || (!creditPays && chosen == nil) { return }
        pending = true
        defer { pending = false }
        do throws(APIError) {
            let answer: InviteAccepted = try await session.api.run(
                .acceptInvite,
                AcceptInviteInput(bookingId: bookingId, token: token, allInSeries: allInSeries,
                                  method: creditPays ? nil : chosen?.method,
                                  sent: sendFlag,
                                  useCredit: creditPays ? true : nil),
                idempotencyKey: UUID().uuidString.lowercased())
            if let url = answer.checkoutUrl {
                onCheckout(url)
                return
            }
            session.dataChanged()
            if let filled = answer.filledUp, filled > 0, let onFilled {
                onFilled(FilledUpInfo(position: nil, count: filled, refunded: false))
                return
            }
            navigator.recordJustBooked(JustBooked(prepaidUsed: creditPays, reported: sendFlag == true), bookingId: bookingId)
            onDone()
        } catch {
            if error.reason == "rating_or_tier_missing", let found = await InviteLevelAsk.player(session: session, error: error) {
                addingLevel = found
                return
            }
            if error.reason == "session_full", !creditPays, let onFilled {
                session.dataChanged()
                onFilled(FilledUpInfo(position: error.detailNumber("waitlistPosition"), count: 0, refunded: false))
                return
            }
            if error.code == "conflict", error.reason == "offer_expired" {
                toasts.error(APIError(code: "gone", message: AcceptInviteCopy.inviteEnded, status: 410))
                onClose()
            } else {
                session.handle(error)
                toasts.error(error)
            }
        }
    }

    private var sendFlag: Bool? {
        guard !creditPays, let chosen else { return nil }
        return (chosen.method == "venmo" || chosen.method == "zelle") ? true : nil
    }
}

extension View {
    func acceptPaySheet(bookingId: String?, isPresented: Binding<Bool>, checkoutPage: Binding<HostedPage?>, filledInfo: Binding<FilledUpInfo?>, onEnd: @escaping () -> Void) -> some View {
        modifier(AcceptPayHost(bookingId: bookingId, isPresented: isPresented, checkoutPage: checkoutPage, filledInfo: filledInfo, onEnd: onEnd))
    }
}

private struct AcceptPayHost: ViewModifier {
    let bookingId: String?
    @Binding var isPresented: Bool
    @Binding var checkoutPage: HostedPage?
    @Binding var filledInfo: FilledUpInfo?
    let onEnd: () -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var payPage: URL?
    @State private var filled: FilledUpInfo?

    func body(content: Content) -> some View {
        content.sheet(isPresented: $isPresented, onDismiss: afterwards) {
            if let bookingId {
                AcceptPaySheet(bookingId: bookingId, token: nil, allInSeries: false,
                               onDone: { isPresented = false; session.dataChanged(); toasts.success("Done.") },
                               onCheckout: { url in payPage = url; isPresented = false },
                               onClose: { isPresented = false },
                               onFilled: { info in filled = info; isPresented = false })
            }
        }
    }

    private func afterwards() {
        if let url = payPage {
            payPage = nil
            checkoutPage = HostedPage(url: url)
        } else if let info = filled {
            filled = nil
            filledInfo = info
        }
        onEnd()
    }
}
