import SwiftUI
import VamoKit

struct MoneyLedgerRowView: View {
    let row: MoneyLedgerRow
    let isPending: Bool
    let reload: @MainActor () async -> Void
    var open: (@MainActor (String) -> Void)? = nil
    var highlighted: Bool = false
    var creditsLeft: Int? = nil
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .subheadline) private var amountWidth = 76.0

    private var heading: String {
        let activity = !row.title.isEmpty ? row.title : (row.what.flatMap { $0.isEmpty ? nil : $0 } ?? row.title)
        return [row.person, activity].filter { !$0.isEmpty }.joined(separator: " · ")
    }

    private var detailLines: [String] {
        let date = row.dateText.flatMap { $0.isEmpty ? nil : $0 } ?? row.whenText
        let method = row.method.map(moneyMethodLabel) ?? ""
        var lines = [date, method].filter { !$0.isEmpty }
        if let forLine = MoneyLedgerRow.forLine(forText: row.forText, dateText: row.dateText, whenText: row.whenText) {
            lines.append(forLine)
        }
        if let status = statusLine { lines.append(status) }
        if isPending, let reminded = row.remindedText, !reminded.isEmpty { lines.append(reminded) }
        if row.kind == "purchase", let left = creditsLeft, left > 0 {
            lines.append(left == 1 ? "1 prepaid lesson left" : "\(left) prepaid lessons left")
        }
        return lines
    }

    private var statusLine: String? {
        guard isPending else { return nil }
        if row.label == "To pay" || row.label == "Waiting for payment" { return nil }
        if row.label.hasPrefix("To pay ") { return String(row.label.dropFirst("To pay ".count)) }
        return row.label
    }

    private var caption: String? {
        guard !isPending else { return nil }
        if row.label == "Received" { return "Paid" }
        if row.label.hasPrefix("Refunded to ") || row.label == "Refunded" { return "Refunded" }
        if row.label == "Paid at court" { return "Paid at court" }
        return nil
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
        .padding(.vertical, 14)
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
                Text(heading).font(.system(size: 16, weight: .medium)).epText(.primary)
                ForEach(Array(detailLines.enumerated()), id: \.offset) { _, line in
                    Text(line).font(.system(size: 13)).epText(.secondary).lineLimit(1)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var amount: some View {
        VStack(alignment: .trailing, spacing: 2) {
            if let caption {
                Text(caption).font(.caption.weight(.semibold)).epText(.secondary).lineLimit(2).multilineTextAlignment(.trailing)
            }
            amountBadge
        }
    }

    @ViewBuilder
    private var amountBadge: some View {
        let badge = HStack(spacing: 4) {
            PastFlowMark(income: row.amountCents >= 0, expense: row.amountCents < 0, pending: isPending, ring: false)
            amountText
        }
        if isPending {
            badge
                .padding(.horizontal, 6)
                .padding(.vertical, 2)
                .overlay(RoundedRectangle(cornerRadius: 7, style: .continuous).strokeBorder(EP.readable, style: StrokeStyle(lineWidth: 1, dash: [5, 4])))
        } else {
            badge
        }
    }

    private var amountText: some View {
        Text(row.amountText)
            .font(.system(size: 13, weight: .bold).monospacedDigit())
            .epText(.primary)
            .accessibilityLabel(Text(verbatim: isPending ? pendingSpeech : row.amountText))
    }

    private var pendingSpeech: String {
        if row.side != "receive" { return "To pay \(VamoFormat.money(abs(row.amountCents)))" }
        return pendingAmountSpeech
    }

    private var pendingAmountSpeech: String {
        switch row.amountText.first {
        case "+": "Pending plus \(row.amountText.dropFirst())"
        case "−", "-": "Pending minus \(row.amountText.dropFirst())"
        default: "Pending \(row.amountText)"
        }
    }

}

struct MoneyIdentity: View {
    let row: MoneyLedgerRow
    var size: CGFloat = 32

    var body: some View {
        if let kind = eventKind {
            kindCircle(kind)
        } else if row.group == true {
            kindCircle("group_lesson", symbol: "person.2.fill")
        } else if let photo = row.photoUrl, !photo.isEmpty {
            Avatar(name: row.person, photoUrl: photo, size: size)
        } else {
            initialsCircle
        }
    }

    private var eventKind: String? {
        if row.sessionKind == "tournament" { return "tournament" }
        if row.sessionKind == "camp" || row.kind == "registration" { return "camp" }
        return nil
    }

    private func kindCircle(_ kind: String, symbol: String? = nil) -> some View {
        let pair = KindStyle.typeFillInk(kind)
        let glyph = size * EmeraldPearl.Geometry.iconGlyphFraction
        return Image(systemName: symbol ?? KindStyle(kind).icon)
            .resizable()
            .scaledToFit()
            .frame(width: glyph, height: glyph)
            .foregroundStyle(pair?.ink ?? EP.green)
            .frame(width: size, height: size)
            .background(Circle().fill(pair?.fill ?? EP.tintMint))
            .accessibilityHidden(true)
    }

    private var initialsCircle: some View {
        let initials = row.person.split(separator: " ").prefix(2).compactMap(\.first).map(String.init).joined().uppercased()
        return Text(initials)
            .font(.system(size: size * 0.36, weight: .semibold))
            .foregroundStyle(Color(hex: 0x4F7463))
            .frame(width: size, height: size)
            .background(Circle().fill(Color(hex: 0xE8F6EF)))
            .accessibilityHidden(true)
    }
}
