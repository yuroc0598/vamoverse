import SwiftUI
import VamoKit

struct OfferTakeSheet: View {
    let place: WaitPlace
    let kidName: String?
    let timeZone: String
    let token: String?
    let payOptions: [PayOption]
    let coachName: String
    let onTake: (TakeOfferResult) -> Void
    let onExpired: (WaitPlace?) -> Void
    let onVersionChanged: (WaitPlace) -> Void
    let onClose: () -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @Environment(\.openURL) private var openURL
    @State private var method: PayMethod?
    @State private var useCredit = false
    @State private var creditsLeft = 0
    @State private var pending = false
    @State private var sentences: [String: String] = [:]
    @State private var howToPay: HowToPay?
    @State private var priceCents = 0

    private var coachFirst: String { InviteOptions.firstName(coachName) }

    private var ways: [PayOption] { place.payOptions ?? payOptions }
    private var chosen: PayOption? { ways.first { $0.method == method } }
    private var creditPays: Bool { useCredit && creditsLeft > 0 }
    private var amountCents: Int { creditPays ? 0 : (chosen?.totalCents ?? place.priceCents) }

    private var confirmLabel: String {
        if creditPays { return AcceptInviteCopy.book }
        guard let chosen else { return AcceptInviteCopy.book }
        switch chosen.method {
        case "card": return OfferTakeCopy.card(totalCents: chosen.totalCents, cardTiming: chosen.cardTiming, cancelState: place.cancelState)
        case "cash": return OfferTakeCopy.payAtCourt
        default: return OfferTakeCopy.sentIt
        }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    Text(place.title)
                        .font(.headline)
                        .accessibilityIdentifier("offerTake.title")
                    if let expires = place.offerExpiresAt {
                        Text(OfferTakeCopy.takeBy(date: expires, timeZone: timeZone))
                            .font(.subheadline.weight(.semibold))
                    }
                    Text(VamoFormat.money(amountCents))
                        .font(.title3.bold())
                        .accessibilityIdentifier("offerTake.amount")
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
                        .accessibilityIdentifier("offerTake.prepaid")
                    }
                    PayOptionPicker(options: ways, selection: Binding { useCredit ? "" : (method ?? "") } set: { pick in
                        useCredit = false
                        method = pick
                    }, showsTiming: sentences[method ?? ""] == nil)
                    if !creditPays, let chosen {
                        whiteBox(option: chosen)
                    }
                    if !creditPays, let chosen, chosen.method == "venmo", let venmo = howToPay?.venmo {
                        venmoBlock(handle: venmo.handle, appUrl: venmo.appUrl, webUrl: venmo.webUrl)
                    }
                    if !creditPays, let chosen, chosen.method == "zelle", let contact = howToPay?.zelle?.contact {
                        zelleBlock(contact: contact)
                    }
                    Button(pending ? AcceptInviteCopy.booking : confirmLabel) { Task { await confirm() } }
                        .buttonStyle(EPProminent())
                        .disabled(pending || (!creditPays && chosen == nil))
                        .frame(maxWidth: .infinity)
                        .accessibilityIdentifier("offerTake.confirm")
                }
                .padding()
            }
            .task { await load() }
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(AcceptInviteCopy.close) { onClose() }.accessibilityIdentifier("offerTake.close") } }
        }
        .toastLayer(toasts)
    }

    private func whiteBox(option: PayOption) -> some View {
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
        .accessibilityIdentifier("offerTake.box")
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
                .accessibilityIdentifier("offerTake.venmo")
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
        method = ways.first { $0.method == "card" }?.method ?? ways.first?.method
        do throws(APIError) {
            let detail: BookingDetail = try await session.api.run(.getBooking, BookingInput(bookingId: place.bookingId, token: token))
            let left = detail.prepaidLessonsLeft ?? 0
            creditsLeft = left
            if left > 0 { useCredit = true }
            howToPay = detail.howToPay
            priceCents = detail.booking.priceCents
            if let playerId = detail.booking.playerId {
                if let quote: JoinQuote = try? await session.api.run(.getJoinQuote, JoinQuoteInput(sessionId: detail.session.id, playerId: playerId)) {
                    sentences = quote.terms?.sentences ?? [:]
                }
            }
        } catch {
            session.handle(error)
        }
    }

    private func confirm() async {
        if pending || (!creditPays && chosen == nil) { return }
        pending = true
        defer { pending = false }
        do throws(APIError) {
            let result: TakeOfferResult = try await session.api.run(
                .takeOffer,
                TakeOfferInput(bookingId: place.bookingId, version: place.version,
                               method: creditPays ? nil : chosen?.method,
                               sent: sendFlag,
                               useCredit: creditPays ? true : nil,
                               token: token, requestId: UUID().uuidString.lowercased()))
            session.dataChanged()
            if result.isConfirmed {
                navigator.recordJustBooked(JustBooked(prepaidUsed: creditPays, reported: sendFlag == true), bookingId: place.bookingId)
            }
            onTake(result)
            onClose()
        } catch {
            if error.reason == "offer_expired" {
                toasts.error(APIError(code: "gone", message: OfferTakeCopy.expired, status: 410))
                onExpired(error.waitPlaceConflict())
                onClose()
            } else if error.reason == "version_changed", let fresh = error.waitPlaceConflict() {
                onVersionChanged(fresh)
                toasts.warn(error.message)
            } else {
                session.handle(error)
                toasts.error(APIError(code: error.code, message: error.message.isEmpty ? OfferTakeCopy.raceNothing : error.message, status: error.status))
            }
        }
    }

    private var sendFlag: Bool? {
        guard !creditPays, let chosen else { return nil }
        return (chosen.method == "venmo" || chosen.method == "zelle") ? true : nil
    }
}
