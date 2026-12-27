import SwiftUI
import VamoKit

struct AskJoinSection: View {
    var sessionId: String
    var playerId: String
    var playerName: String
    var coachName: String
    var bookings: [SessionPage.ExistingBooking]
    var token: String? = nil
    var timezone: String
    var reviewNote: String? = nil
    var supersedesRequestId: String? = nil
    var transport: (any AskJoinTransport)? = nil
    var onSent: (() -> Void)? = nil
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var quote: JoinQuote?
    @State private var changedBox: String?
    @State private var failure: APIError?
    @State private var pending = false
    @State private var requestId = UUID().uuidString

    private var live: any AskJoinTransport { transport ?? LiveAskJoinTransport(api: session.api) }
    private var coachFirst: String { InviteOptions.firstName(coachName) }
    private var openBooking: SessionPage.ExistingBooking? { bookings.first { Booking.openStatuses.contains($0.status) } }

    var body: some View {
        Group {
            if let asked = openBooking, asked.status == "requested" {
                Text(JoinQuoteLogic.askedLine(coachFirst: coachFirst))
                    .font(.subheadline)
                    .foregroundStyle(SagePaint.secondaryText)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("askjoin.asked")
            } else if openBooking != nil {
                Text(JoinQuoteLogic.bookedLine)
                    .font(.subheadline)
                    .foregroundStyle(SagePaint.secondaryText)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("askjoin.booked")
            } else if let quote {
                panel(quote)
            } else if let failure {
                Text(failure.message)
                    .font(.subheadline)
                    .foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("askjoin.failed")
            } else {
                ProgressView().frame(maxWidth: .infinity)
            }
        }
        .task { await load() }
    }

    private func panel(_ quote: JoinQuote) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            if let review = reviewNote {
                VStack(alignment: .leading, spacing: 4) {
                    Text(JoinQuoteLogic.whatChanged).font(.subheadline.weight(.bold))
                    Text("\(review) \(JoinQuoteLogic.askAgain)").font(.subheadline)
                }
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(SagePaint.infoFill, in: RoundedRectangle(cornerRadius: 12))
                .accessibilityIdentifier("askjoin.review")
            }
            if let changed = changedBox {
                VStack(alignment: .leading, spacing: 4) {
                    Text(JoinQuoteLogic.whatChanged).font(.subheadline.weight(.bold))
                    Text(changed).font(.subheadline)
                    Text(JoinQuoteLogic.notSent).font(.subheadline.weight(.medium))
                }
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(SagePaint.infoFill, in: RoundedRectangle(cornerRadius: 12))
                .accessibilityIdentifier("askjoin.changed")
            }
            Text(JoinQuoteLogic.justLine(startsAt: quote.startsAt, endsAt: quote.endsAt, timeZone: timezone))
                .font(.subheadline)
                .accessibilityIdentifier("askjoin.when")
            Text("Who’s playing").font(.subheadline.weight(.medium))
            Text(playerName)
                .font(.subheadline)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier("askjoin.who")
            Text(JoinQuoteLogic.termsParagraph(quote, coachFirst: coachFirst, timeZone: timezone))
                .font(.subheadline)
                .accessibilityIdentifier("askjoin.terms")
            if let spots = JoinQuoteLogic.spotsLine(spotsLeft: quote.spotsLeft, capacity: quote.capacity) {
                Text(spots)
                    .font(.subheadline.weight(.medium))
                    .accessibilityIdentifier("askjoin.spots")
            }
            HStack {
                Text("Price").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                Spacer()
                Text(VamoFormat.money(quote.priceCents)).font(.subheadline.weight(.medium))
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("askjoin.price")
            HStack {
                Text("To pay once you’re in").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                Spacer()
                Text(VamoFormat.money(quote.owesIfAcceptedCents)).font(.subheadline.weight(.medium))
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("askjoin.topay")
            Button { Task { await ask(quote) } } label: { Text(pending ? "Sending…" : "Ask to join").frame(maxWidth: .infinity, minHeight: 44) }
                .buttonStyle(EPButtonStyle(role: .primary))
                .disabled(pending)
                .accessibilityIdentifier("askjoin.send")
        }
    }

    private func load() async {
        do throws(APIError) {
            quote = try await live.quote(JoinQuoteInput(sessionId: sessionId, playerId: playerId, token: token))
        } catch {
            session.handle(error)
            failure = error
        }
    }

    private func ask(_ quote: JoinQuote) async {
        guard !pending else { return }
        pending = true
        defer { pending = false }
        let input = CreateBookingInput(sessionId: sessionId, playerIds: [playerId], useCredit: false, requestId: requestId, version: quote.version, supersedesRequestId: supersedesRequestId)
        do throws(APIError) {
            _ = try await live.ask(input)
            requestId = UUID().uuidString
            session.dataChanged()
            changedBox = nil
            toasts.success(JoinQuoteLogic.sentToast(coachFirst: coachFirst))
            onSent?()
        } catch {
            if ["price_changed", "time_changed", "place_changed", "terms_changed"].contains(error.reason), let fresh = error.joinQuoteConflict() {
                requestId = UUID().uuidString
                changedBox = JoinQuoteLogic.news(old: quote, new: fresh, reason: error.reason, coachFirst: coachFirst, timeZone: timezone)
                self.quote = fresh
            } else if AlreadyInvited.isRefusal(error) {
                toasts.warn(AlreadyInvited.text(playerId: error.detail("playerId") ?? playerId, displayName: playerName, selfPlayerId: session.account?.playerId))
                session.dataChanged()
            } else {
                session.handle(error)
                toasts.error(error)
            }
        }
    }
}
