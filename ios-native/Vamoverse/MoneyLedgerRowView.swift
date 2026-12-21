import SwiftUI
import VamoKit

struct MoneyLedgerRowView: View {
    let row: MoneyLedgerRow
    let isPending: Bool
    let reload: @MainActor () async -> Void
    var open: (@MainActor (String) -> Void)? = nil
    var highlighted: Bool = false
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .subheadline) private var amountWidth = 76.0

    private var heading: String {
        let activity = row.kind == "registration" && !row.title.isEmpty ? row.title : (row.what.flatMap { $0.isEmpty ? nil : $0 } ?? row.title)
        return [row.person, activity].filter { !$0.isEmpty }.joined(separator: " · ")
    }

    private var detailLines: [String] {
        let date = row.dateText.flatMap { $0.isEmpty ? nil : $0 } ?? row.whenText
        let method = row.method.map(moneyMethodLabel) ?? ""
        let fullStatus = compactLabel(row.label) == row.label ? "" : row.label
        return [date, method, fullStatus].filter { !$0.isEmpty }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let open {
                Button { open(row.id) } label: { summary }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("money.row.\(row.id)")
            } else if let destination = row.destination {
                Button {
                    navigator.open(AppLink.parse(destination.path), isProvider: session.account?.isProvider ?? false)
                } label: {
                    summary
                }
                .buttonStyle(.plain)
            } else {
                summary
            }
            if isPending {
                MoneyRowActionBar(row: row, reload: reload)
                    .padding(.leading, typeSize.isAccessibilitySize ? 0 : 38)
            }
        }
        .background(highlighted ? EP.tintMint : Color.clear)
    }

    private var summary: some View {
        Group {
            if typeSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 6) { identity; amount }
            } else {
                HStack(alignment: .center, spacing: 10) {
                    identity
                    amount.frame(minWidth: amountWidth, alignment: .trailing).layoutPriority(1)
                }
            }
        }
        .frame(maxWidth: .infinity, minHeight: 52, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private var identity: some View {
        HStack(spacing: 10) {
            MoneyIdentity(row: row, size: 32)
            VStack(alignment: .leading, spacing: 2) {
                Text(heading).font(.subheadline.weight(.semibold)).epText(.primary).lineLimit(2)
                ForEach(Array(detailLines.enumerated()), id: \.offset) { _, line in
                    Text(line).font(.caption).epText(.secondary).lineLimit(1)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var amount: some View {
        VStack(alignment: .trailing, spacing: 2) {
            Text(compactLabel(row.label)).font(.caption.weight(.semibold)).epText(.secondary).lineLimit(2).multilineTextAlignment(.trailing)
            amountBadge
        }
    }

    private var amountBadge: some View {
        HStack(spacing: 4) {
            PastFlowMark(income: row.side == "receive", expense: row.side != "receive", pending: isPending)
            amountText
        }
    }

    private var amountText: some View {
        Text(row.amountText)
            .font(.subheadline.weight(.semibold).monospacedDigit())
            .epText(.primary)
            .accessibilityLabel(Text(verbatim: isPending ? pendingAmountSpeech : row.amountText))
    }

    private var pendingAmountSpeech: String {
        switch row.amountText.first {
        case "+": "Pending plus \(row.amountText.dropFirst())"
        case "−", "-": "Pending minus \(row.amountText.dropFirst())"
        default: "Pending \(row.amountText)"
        }
    }

    private func compactLabel(_ label: String) -> String {
        if label == "Waiting for payment" { return "Waiting" }
        return label.hasPrefix("Refunded to ") ? "Refunded" : label
    }
}

struct MoneyIdentity: View {
    let row: MoneyLedgerRow
    var size: CGFloat = 32

    var body: some View {
        if row.group == true {
            EPIconSlot(symbol: "person.2", style: .circle, size: size)
        } else if let photo = row.photoUrl, !photo.isEmpty {
            Avatar(name: row.person, photoUrl: photo, size: size)
        } else {
            EPIconSlot(symbol: "person", style: .circle, size: size)
        }
    }
}
