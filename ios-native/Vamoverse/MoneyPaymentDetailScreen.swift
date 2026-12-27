import SwiftUI
import VamoKit

struct MoneyPaymentDetailID: Hashable, Identifiable {
    let id: String
    let ref: String
    let refund: Bool

    init(_ row: MoneyLedgerRow) {
        id = row.id; ref = row.ref; refund = MoneyLedger.isRefundRow(row)
    }
}

struct MoneyPaymentDetailScreen: View {
    @Environment(\.dismiss) private var dismiss
    let row: MoneyLedgerRow?
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    var body: some View {
        if let row {
            if row.kind == "booking" || row.kind == "registration" {
                Loaded(load: { () async throws(APIError) in try await party(row: row) }) { party, _ in
                    DetailLoaded(row: row, party: party, reload: reload)
                }
            } else if row.kind == "order" {
                Loaded(load: { () async throws(APIError) in try await orderExtra(row: row) }) { extra, _ in
                    DetailLoaded(row: row, party: nil, payBy: extra.payBy, payment: extra.payment, reload: reload)
                }
                .id("\(row.id) \(row.state)")
            } else {
                DetailLoaded(row: row, party: nil, reload: reload)
            }
        } else {
            EPPageScreen(title: nil, header: {
            EPPageHeader(title: MoneyPaymentDetail.title, back: { dismiss() })
        }) {
                Text(MoneyPaymentDetail.gone).font(.subheadline).epText(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(EmeraldPearl.Geometry.sheetPadding)
                    .accessibilityIdentifier("money.detail.gone")
            }
        }
    }

    private func party(row: MoneyLedgerRow) async throws(APIError) -> MoneyPaymentDetail.Party? {
        let actorPlayerId = session.account?.playerId ?? ""
        if row.kind == "booking" {
            let detail = try await session.api.run(.getBooking, BookingInput(bookingId: row.ref))
            return MoneyPaymentDetail.Party(toName: detail.session.providerName, playerName: detail.booking.playerName,
                                            playerId: detail.booking.playerId, actorPlayerId: actorPlayerId)
        }
        let detail = try await session.api.run(.getRegistration, RegistrationInput(registrationId: row.ref))
        return MoneyPaymentDetail.Party(toName: detail.hosts.first?.name ?? (row.personFull ?? row.person), playerName: detail.registration.playerName,
                                        playerId: detail.registration.playerId, actorPlayerId: actorPlayerId)
    }

    private struct OrderExtra: Sendable {
        let payBy: String?
        let payment: MoneyPaymentDetail.OrderPayment?
    }

    private func orderExtra(row: MoneyLedgerRow) async throws(APIError) -> OrderExtra {
        let payBy = try await orderPayBy(row: row)
        let payment: MoneyPaymentDetail.OrderPayment? = try? await session.api.run(.getOrderPayment, OrderIdInput(orderId: row.ref))
        return OrderExtra(payBy: payBy, payment: payment)
    }

    private func orderPayBy(row: MoneyLedgerRow) async throws(APIError) -> String? {
        guard row.state != "paid" && row.state != "refunded" else { return nil }
        guard let toPay = try await session.api.run(.getToPay, NoInput()) else { return nil }
        let due = toPay.items.first(where: { $0.orderId == row.ref })?.dueText
        return MoneyPaymentDetail.payBy(dueText: due)
    }
}

private struct DetailLoaded: View {
    let row: MoneyLedgerRow
    let party: MoneyPaymentDetail.Party?
    var payBy: String? = nil
    var lines: [MoneyPaymentDetail.OrderLine] = []
    var eventKind: String? = nil
    var payment: MoneyPaymentDetail.OrderPayment? = nil
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    var body: some View {
        let detail = row.kind == "order"
            ? MoneyPaymentDetail(orderRow: row, methodLabel: moneyMethodLabel, payBy: payBy, payment: payment)
            : MoneyPaymentDetail(row: row, methodLabel: moneyMethodLabel, party: party)
        let shownLines = payment?.lines ?? lines
        let shownKind = payment?.eventKind ?? eventKind
        EPScreen(controls: {
                HStack(alignment: .center, spacing: 10) {
                    MoneyIdentity(row: row, size: 26).accessibilityHidden(true)
                    EPHeader(title: MoneyPaymentDetail.title, subtitle: detail.subtitle)
                }
            }, content: {
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        VStack(spacing: 0) {
                            ForEach(Array(detail.facts.enumerated()), id: \.offset) { _, fact in
                                HStack(alignment: .firstTextBaseline) {
                                    Text(fact.label).font(.subheadline).epText(.primary)
                                    Spacer(minLength: 12)
                                    Text(fact.value).font(.subheadline.monospacedDigit()).epText(.primary).multilineTextAlignment(.trailing)
                                }
                                .frame(minHeight: 36)
                                .accessibilityElement(children: .combine)
                                EPHairline()
                            }
                        }
                        VStack(alignment: .leading, spacing: 4) {
                            Text(MoneyPaymentDetail.statusLabel).font(.caption).epText(.secondary)
                            Text(detail.status).font(.subheadline.weight(.semibold)).epText(.primary)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(12)
                        .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(EP.tintMint))
                        .accessibilityElement(children: .combine)
                        .accessibilityIdentifier("money.detail.status")
                        let dayRows = MoneyPaymentDetail.dayRows(lines: shownLines)
                        if !dayRows.isEmpty {
                            Text(MoneyPaymentDetail.daysHeader(eventKind: shownKind)).font(.subheadline.weight(.semibold)).epText(.primary)
                            VStack(spacing: 0) {
                                ForEach(Array(dayRows.enumerated()), id: \.offset) { _, row in
                                    Text(row.text).font(.subheadline).epText(.primary)
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                        .padding(.vertical, 8)
                                        .accessibilityElement(children: .combine)
                                    EPHairline()
                                }
                            }
                            .accessibilityIdentifier("money.detail.lines")
                        }
                        MoneyRowActionBar(row: row, reload: reload, includeMessage: true)
                        if let label = detail.viewLabel, let path = detail.viewPath {
                            Button {
                                navigator.open(AppLink.parse(path), isProvider: session.account?.isProvider ?? false)
                            } label: {
                                HStack {
                                    Text(label).font(.subheadline.weight(.semibold)).epText(.primary)
                                    Spacer(minLength: 12)
                                    Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).epText(.secondary).accessibilityHidden(true)
                                }
                                .padding(.horizontal, 12)
                                .frame(minHeight: 52)
                                .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(EP.white))
                                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1))
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("money.detail.view")
                        }
                    }
                    .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
                    .padding(.vertical, 12)
                }
                .accessibilityIdentifier("money.detail")
            })
    }
}
