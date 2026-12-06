import SwiftUI
import VamoKit

struct MoneyLedgerRowView: View {
    let row: MoneyLedgerRow
    let isPending: Bool
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(Toasts.self) private var toasts
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .subheadline) private var amountWidth = 76.0
    @State private var bookingPage: HostedPage?
    @State private var checkoutPage: HostedPage?

    private var heading: String {
        [row.person, row.what.flatMap { $0.isEmpty ? nil : $0 } ?? row.title].filter { !$0.isEmpty }.joined(separator: " · ")
    }

    private var detail: String {
        [row.dateText.flatMap { $0.isEmpty ? nil : $0 } ?? row.whenText, row.method.map(methodLabel) ?? "", compactLabel(row.label)].filter { !$0.isEmpty }.joined(separator: " · ")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let destination = row.destination {
                Button {
                    navigator.open(AppLink.parse(destination.path), isProvider: session.account?.isProvider ?? false)
                } label: {
                    summary
                }
                .buttonStyle(.plain)
            } else {
                summary
            }
            let actions = row.actions.compactMap(rowAction)
            if !actions.isEmpty {
                RowActionBar(actions: actions)
                    .padding(.leading, typeSize.isAccessibilitySize ? 0 : 38)
            }
        }
        .alignmentGuide(.listRowSeparatorLeading) { dimensions in typeSize.isAccessibilitySize ? dimensions[.leading] : dimensions[.leading] + 38 }
        .bookingCheckout($bookingPage) { _ in Task { await reload() } }
        .checkoutSession($checkoutPage) { _ in Task { await reload() } }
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
            Avatar(name: row.person, photoUrl: row.photoUrl, size: 28)
            VStack(alignment: .leading, spacing: 2) {
                Text(heading).font(.subheadline.weight(.semibold)).foregroundStyle(.primary).lineLimit(1)
                if !detail.isEmpty {
                    Text(detail).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var amount: some View {
        Text(row.amountText)
            .font(.subheadline.weight(.semibold).monospacedDigit())
            .foregroundStyle(.primary)
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background {
                if isPending {
                    RoundedRectangle(cornerRadius: 5).fill(Color(.secondarySystemBackground))
                }
            }
            .overlay {
                if isPending {
                    RoundedRectangle(cornerRadius: 5)
                        .strokeBorder(Color(.systemGray), style: StrokeStyle(lineWidth: 1, dash: [3, 2]))
                        .accessibilityHidden(true)
                }
            }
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

    private func methodLabel(_ method: String) -> String {
        method == "cash" ? "Cash at court" : Labels.shared.payMethod(method)
    }

    private func rowAction(_ action: MoneyLedgerAction) -> RowAction? {
        guard let label = actionLabel(action), action.methods?.isEmpty != true else { return nil }
        let role: ButtonRole? = action.key == "markNotPaid" ? .destructive : nil
        let emphasis: RowAction.Emphasis = ["gotIt", "pay", "checkout", "iRefunded"].contains(action.key) ? .primary : .secondary
        let confirm = action.confirm.map { RowAction.Confirm(title: $0, yes: label, role: role) }
        if let methods = action.methods {
            var seen = Set<String>()
            return RowAction(id: action.key, label: label, role: role, emphasis: emphasis, confirm: confirm ?? .init(title: label, yes: label),
                             choices: methods.filter { seen.insert($0).inserted }.map { method in
                RowAction.Choice(label: methodLabel(method), preferred: method == action.defaultMethod) {
                    await run(action, method: method)
                }
            }) {}
        }
        return RowAction(id: action.key, label: label, role: role, emphasis: emphasis, confirm: confirm) { await run(action) }
    }

    private func run(_ action: MoneyLedgerAction, method: String? = nil) async {
        var input = action.input
        if let method { input["method"] = method }
        let viewer = checkoutScope(session)
        guard let output = await perform(session, toasts, refresh: false, { () async throws(APIError) in
            try await session.api.run(Command<[String: String], JSONValue>(action.command), input)
        }), checkoutScope(session) == viewer else { return }
        if case .object(let fields) = output {
            if case .string(let message)? = fields["message"], !message.isEmpty { toasts.success(message) }
            if (action.key == "pay" || action.key == "checkout"),
               case .string(let link)? = fields["checkoutUrl"], let url = URL(string: link) {
                if let booking = action.input["bookingId"] {
                    bookingPage = HostedPage.booking(url: url, bookingId: booking, capturedViewer: viewer, session: session)
                } else {
                    checkoutPage = HostedPage(url: url)
                }
                return
            }
        }
        await reload()
    }

    private func actionLabel(_ action: MoneyLedgerAction) -> String? {
        switch (action.key, action.command) {
        case ("pay", "orders.payByCard"), ("pay", "bookings.payBalance"), ("pay", "events.payBalance"),
             ("checkout", "bookings.checkout"), ("checkout", "events.checkout"): "Pay by card"
        case ("iPaid", "orders.markSent"), ("iPaid", "bookings.markSent"), ("iPaid", "events.markSent"): "I paid"
        case ("gotIt", "orders.markPaid"), ("gotIt", "bookings.markPaid"), ("gotIt", "events.markPaid"),
             ("gotIt", "money.refundGotIt"): "Got it"
        case ("iRefunded", "bookings.refundSent"), ("iRefunded", "events.refundSent"): "I refunded"
        case ("remind", "money.remind"): "Remind"
        case ("letGo", "checkout.letGo"): "Let go"
        case ("changeMethod", "bookings.changeMethod"), ("changePaid", "bookings.changePaid"),
             ("changePaid", "events.changePaid"): "Change method"
        case ("markNotPaid", "bookings.markNotPaid"), ("markNotPaid", "events.markNotPaid"): "Mark not paid"
        default: nil
        }
    }
}
