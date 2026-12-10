import SwiftUI
import VamoKit

struct MoneyPaymentDetailID: Hashable, Identifiable {
    let id: String
}

struct MoneyPaymentDetailScreen: View {
    @Environment(\.dismiss) private var dismiss
    let row: MoneyLedgerRow?
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    var body: some View {
        if let row {
            let detail = MoneyPaymentDetail(row: row, methodLabel: moneyMethodLabel)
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
}
