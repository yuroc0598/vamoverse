import SwiftUI
import VamoKit

struct SeriesAcceptSheet: View {
    let bookingId: String
    let token: String?
    let onDone: () -> Void
    let onCheckout: (URL) -> Void
    let onClose: () -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var detail: BookingDetail?
    @State private var failed = false
    @State private var method: PayMethod?
    @State private var pending = false
    @State private var termsQuote: JoinQuote?
    @State private var addingLevel: Player?

    private var cancelLine: String? {
        guard let quote = termsQuote, let hours = quote.cancelWindowHours else { return nil }
        let late = quote.lateCancelCents
        let tooLate = quote.freeCancelUntil.map { $0 < Business.now() } ?? false
        let perDate = even ? nil : WeeklyPayCopy.unevenShareLine(lateCents: late, unitCents: quote.priceCents)
        if method == "card" {
            return WeeklyPayCopy.cardCopy(windowHours: hours, lateCents: late, unitCents: quote.priceCents,
                                          hasCardFee: (chosen?.feeCents ?? 0) > 0, players: 1, firstTooLate: tooLate, perDateFees: perDate)
        }
        if method == "venmo" || method == "zelle" {
            return WeeklyPayCopy.venmoCopy(windowHours: hours, lateCents: late, unitCents: quote.priceCents,
                                           coach: coachFirst, players: 1, firstTooLate: tooLate, perDateFees: perDate)
        }
        return SeriesAcceptCopy.cancelTermsLine(windowHours: hours, lateCents: late, unitCents: quote.priceCents, firstWithinWindow: tooLate, perDateFees: perDate)
    }

    private var confirm: BookingDetail.ConfirmAll? { detail?.confirmAll }
    private var count: Int { confirm?.count ?? 0 }
    private var ways: [BookingDetail.ConfirmAll.Series] { SeriesAcceptCopy.orderedWays(confirm?.series ?? []) }
    private var visibleWays: [BookingDetail.ConfirmAll.Series] { Array(ways.prefix(2)) }
    private var extraWays: [BookingDetail.ConfirmAll.Series] { Array(ways.dropFirst(2)) }
    private var chosen: BookingDetail.ConfirmAll.Series? { ways.first { $0.method == method } }
    private var even: Bool { chosen?.even ?? true }
    private var unitBeforeFee: Int? {
        guard let chosen, count > 0 else { return nil }
        if even { return (chosen.totalCents - chosen.feeCents) / count }
        return nil
    }
    private var feeEach: Int? {
        guard let chosen, chosen.method == "card", even, count > 0 else { return nil }
        return chosen.feeCents / count
    }
    private var allBeforeFee: Int? {
        guard let chosen else { return nil }
        return chosen.totalCents - chosen.feeCents
    }
    private var kidName: String? {
        guard let detail, let playerId = detail.booking.playerId,
              playerId != session.account?.playerId else { return nil }
        return BookingReschedule.coachFirst(detail.playerName)
    }
    private var coachFirst: String {
        BookingReschedule.coachFirst(detail?.session.providerName ?? "")
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if let detail, let confirm {
                        Text(SeriesAcceptCopy.title(kind: detail.session.kind, sessionTitle: detail.session.title, coach: coachFirst))
                            .font(.headline)
                            .accessibilityIdentifier("seriesAccept.title")
                        if let seriesText = detail.invite?.seriesText {
                            Text(SeriesAcceptCopy.datesLine(kidName: kidName, seriesText: seriesText))
                                .font(.subheadline)
                                .foregroundStyle(SagePaint.secondaryText)
                        }
                        if let expires = detail.booking.offerExpiresAt {
                            Text(SeriesAcceptCopy.answerByLine(date: expires, timeZone: detail.session.timezone))
                                .font(.subheadline)
                                .foregroundStyle(SagePaint.secondaryText)
                        }
                        if let unit = unitBeforeFee {
                            Text(SeriesAcceptCopy.amountLine(unitCents: unit))
                                .font(.title3.bold())
                                .accessibilityIdentifier("seriesAccept.amount")
                        }
                        Text(SeriesAcceptCopy.howToPay)
                            .font(.subheadline.weight(.semibold))
                        ForEach(visibleWays, id: \.method) { way in
                            wayRow(way: way, count: count)
                        }
                        if !extraWays.isEmpty {
                            DisclosureGroup(SeriesAcceptCopy.otherWays) {
                                ForEach(extraWays, id: \.method) { way in
                                    wayRow(way: way, count: count)
                                }
                            }
                            .font(.subheadline)
                            .accessibilityIdentifier("seriesAccept.otherWays")
                        }
                        if let chosen, let unit = unitBeforeFee {
                            Text(chosen.method == "card" ? SeriesAcceptCopy.cardChargedDayBeforeLine : SeriesAcceptCopy.payBeforeEachLine(unitCents: unit))
                                .font(.subheadline)
                                .foregroundStyle(SagePaint.secondaryText)
                        }
                        if let cancelLine {
                            Text(cancelLine)
                                .font(.subheadline)
                                .foregroundStyle(SagePaint.secondaryText)
                                .accessibilityIdentifier("seriesAccept.cancelTerms")
                        }
                        if let chosen {
                            whiteBox(detail: detail, entry: chosen)
                        }
                        Button(pending ? AcceptInviteCopy.booking : confirmLabel(entry: chosen)) { Task { await confirmAll() } }
                            .buttonStyle(EPButtonStyle(role: .primary))
                            .disabled(pending || chosen == nil)
                            .frame(maxWidth: .infinity)
                            .accessibilityIdentifier("seriesAccept.confirmAll")
                        HStack(spacing: 12) {
                            Button(confirm.oneLabel) { Task { await confirmOne() } }
                                .buttonStyle(.bordered)
                                .disabled(pending || chosen == nil)
                                .frame(maxWidth: .infinity)
                                .accessibilityIdentifier("seriesAccept.confirmOne")
                            Button("Decline") { Task { await decline() } }
                                .buttonStyle(.bordered)
                                .disabled(pending)
                                .frame(maxWidth: .infinity)
                                .accessibilityIdentifier("seriesAccept.decline")
                        }
                    } else if failed {
                        Text("Something went wrong").font(.headline)
                        Button("Retry") { Task { await load() } }
                            .buttonStyle(EPButtonStyle(role: .primary))
                            .accessibilityIdentifier("seriesAccept.retry")
                    } else {
                        ProgressView()
                            .frame(maxWidth: .infinity, minHeight: 200)
                    }
                }
                .padding()
            }
            .task { await load() }
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(SeriesAcceptCopy.close) { onClose() }.accessibilityIdentifier("seriesAccept.close") } }
        }
        .toastLayer(toasts)
        .inviteLevelAskSheet(player: $addingLevel) { await load() }
    }

    private func wayRow(way: BookingDetail.ConfirmAll.Series, count: Int) -> some View {
        let on = way.method == method
        let amount = way.unitCents ?? way.totalCents
        return Button {
            method = way.method
        } label: {
            HStack {
                Image(systemName: on ? "checkmark.circle.fill" : "circle")
                    .foregroundStyle(on ? Color.accentColor : Color.secondary)
                    .accessibilityHidden(true)
                Text("\(SeriesAcceptCopy.wayLabel(method: way.method)) · \(VamoFormat.money(amount))")
                    .font(.subheadline)
                    .foregroundStyle(Color.primary)
                Spacer(minLength: 8)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, 8)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("seriesAccept.way.\(way.method)")
    }

    private func whiteBox(detail: BookingDetail, entry: BookingDetail.ConfirmAll.Series) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            whiteRow(label: "Player", value: kidName ?? "Me")
            whiteRow(label: "Method", value: SeriesAcceptCopy.wayLabel(method: entry.method))
            if even, let unit = unitBeforeFee {
                whiteRow(label: "Each lesson", value: VamoFormat.money(unit))
            }
            if entry.method == "card" {
                if let each = feeEach {
                    whiteRow(label: "Card fee", value: "\(VamoFormat.money(each)) each")
                } else {
                    whiteRow(label: "Card fee", value: VamoFormat.money(entry.feeCents))
                }
            }
            if let all = allBeforeFee {
                whiteRow(label: SeriesAcceptCopy.allLessonsLine(count: count), value: VamoFormat.money(all))
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.white, in: RoundedRectangle(cornerRadius: 12))
        .accessibilityIdentifier("seriesAccept.box")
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

    private func confirmLabel(entry: BookingDetail.ConfirmAll.Series?) -> String {
        guard let confirm else { return confirm?.allLabel ?? "" }
        if entry?.method == "card" { return SeriesAcceptCopy.nextAddCard }
        return confirm.allLabel
    }

    private func load() async {
        failed = false
        do throws(APIError) {
            let fresh: BookingDetail = try await session.api.run(.getBooking, BookingInput(bookingId: bookingId, token: token))
            detail = fresh
            let ordered = SeriesAcceptCopy.orderedWays(fresh.confirmAll?.series ?? [])
            method = ordered.first { $0.method == "venmo" }?.method ?? ordered.first?.method
            if let playerId = fresh.booking.playerId,
               let quote: JoinQuote = try? await session.api.run(.getJoinQuote, JoinQuoteInput(sessionId: fresh.session.id, playerId: playerId)) {
                termsQuote = quote
            }
        } catch {
            session.handle(error)
            if detail == nil { failed = true }
        }
    }

    private func submit(allInSeries: Bool) async {
        if pending || chosen == nil { return }
        pending = true
        defer { pending = false }
        do throws(APIError) {
            let answer: InviteAccepted = try await session.api.run(
                .acceptInvite,
                AcceptInviteInput(bookingId: bookingId, token: token, allInSeries: allInSeries, method: chosen?.method),
                idempotencyKey: UUID().uuidString.lowercased())
            if let url = answer.checkoutUrl {
                onCheckout(url)
                return
            }
            navigator.recordJustBooked(JustBooked(), bookingId: bookingId)
            session.dataChanged()
            onDone()
        } catch {
            if error.reason == "rating_or_tier_missing", let found = await InviteLevelAsk.player(session: session, error: error) {
                addingLevel = found
                return
            }
            if error.code == "conflict", error.reason == "offer_expired" {
                toasts.error(APIError(code: "gone", message: SeriesAcceptCopy.inviteEnded, status: 410))
                onClose()
            } else {
                session.handle(error)
                toasts.error(error)
            }
        }
    }

    private func confirmAll() async { await submit(allInSeries: true) }

    private func confirmOne() async { await submit(allInSeries: false) }

    private func decline() async {
        if pending { return }
        pending = true
        defer { pending = false }
        do throws(APIError) {
            _ = try await session.api.run(.declineInvite, BookingInput(bookingId: bookingId, token: token)) as Booking
            session.dataChanged()
            onDone()
        } catch {
            session.handle(error)
            toasts.error(error)
        }
    }
}
