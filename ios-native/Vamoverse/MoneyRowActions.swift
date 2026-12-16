import SwiftUI
import VamoKit

func moneyMethodLabel(_ method: String) -> String {
    method == "cash" ? "Cash at court" : Labels.shared.payMethod(method)
}

struct MoneyRowActionBar: View {
    let row: MoneyLedgerRow
    let reload: @MainActor () async -> Void
    var includeMessage = false
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(Toasts.self) private var toasts
    @State private var bookingPage: HostedPage?
    @State private var checkoutPage: HostedPage?
    @State private var paySheet: PaySheetSource?
    @State private var confirmingSent: SentConfirmation?
    @State private var confirmingLetGo: MoneyLedgerAction?

    private struct SentConfirmation {
        let action: MoneyLedgerAction
        let method: String?
        var methods: [String] = []
    }

    private var personFirst: String { row.person.split(separator: " ").first.map(String.init) ?? row.person }

    private func sentDialogTitle() -> String {
        guard let pending = confirmingSent else { return SentConfirmCopy.title }
        if pending.methods.count > 1 { return SentConfirmCopy.title }
        if let method = pending.method {
            return SentConfirmCopy.methodConfirmTitle(amount: VamoFormat.money(abs(row.amountCents)), coachFirst: personFirst, method: moneyMethodLabel(method))
        }
        return SentConfirmCopy.title
    }

    var body: some View {
        let actions = row.actions.compactMap(rowAction) + (messageAction.map { [$0] } ?? [])
        Group {
            if !actions.isEmpty { RowActionBar(actions: actions, inlineLimit: includeMessage ? 3 : 2) }
        }
        .bookingCheckout($bookingPage) { _ in Task { await reload() } }
        .checkoutSession($checkoutPage) { _ in Task { await reload() } }
        .sheet(item: $paySheet) { source in
            PackPaySheet(source: source, paid: { await reload() }) { url in
                if case .balance(let pay) = source, pay.kind == .bookingBalance || pay.kind == .bookingCheckout {
                    bookingPage = HostedPage.booking(url: url, bookingId: pay.ref, capturedViewer: checkoutScope(session), session: session)
                } else {
                    checkoutPage = HostedPage(url: url)
                }
            }
        }
        .confirmationDialog(sentDialogTitle(), isPresented: Binding { confirmingSent != nil } set: { if !$0 { confirmingSent = nil } }, titleVisibility: .visible) {
            if let pending = confirmingSent {
                if pending.methods.count > 1 {
                    ForEach(pending.methods, id: \.self) { method in
                        Button(SentConfirmCopy.paidBy(moneyMethodLabel(method))) { confirmingSent = nil; Task { await run(pending.action, method: method) } }
                    }
                    Button(SentConfirmCopy.methodCancel, role: .cancel) {}
                } else if pending.method != nil {
                    Button(SentConfirmCopy.methodConfirmYes) { confirmingSent = nil; Task { await run(pending.action, method: pending.method) } }
                    Button(SentConfirmCopy.methodCancel, role: .cancel) {}
                } else {
                    Button(SentConfirmCopy.confirm) { if let pending = confirmingSent { confirmingSent = nil; Task { await run(pending.action, method: pending.method) } } }
                    Button(SentConfirmCopy.back, role: .cancel) {}
                }
            }
        } message: {
            if let pending = confirmingSent, pending.methods.count > 1 {
                Text(SentConfirmCopy.paidCaution(amount: VamoFormat.money(abs(row.amountCents)), coachFirst: personFirst))
            } else {
                Text(SentConfirmCopy.message(amount: VamoFormat.money(abs(row.amountCents)), coachName: row.person))
            }
        }
        .confirmationDialog(LetGoCopy.title, isPresented: Binding { confirmingLetGo != nil } set: { if !$0 { confirmingLetGo = nil } }, titleVisibility: .visible) {
            Button(LetGoCopy.confirm, role: .destructive) { if let action = confirmingLetGo { confirmingLetGo = nil; Task { await run(action) } } }
            Button(LetGoCopy.keep, role: .cancel) {}
        } message: {
            Text(letGoMessage())
        }
    }

    private var letGoPlayer: String {
        let parts = row.title.components(separatedBy: " · ")
        guard parts.count > 1, let last = parts.last, !last.isEmpty else { return row.title }
        return last
    }

    private var letGoCamp: String {
        if let what = row.what, !what.isEmpty { return what }
        let parts = row.title.components(separatedBy: " · ")
        return parts.count > 1 ? parts.dropLast().joined(separator: " · ") : row.title
    }

    private func letGoMessage() -> String {
        let amount = abs(row.amountCents)
        return LetGoCopy.message(player: letGoPlayer, camp: letGoCamp, amount: amount > 0 ? VamoFormat.money(amount) : nil)
    }

    private var messageAction: RowAction? {
        guard includeMessage, let ref = row.messageRef, !ref.isEmpty else { return nil }
        return RowAction(id: "message", label: "Message \(row.person)", role: nil, emphasis: .secondary, confirm: nil) { await openMessage(ref) }
    }

    private func openMessage(_ ref: String) async {
        let viewer = checkoutScope(session)
        guard let started = await perform(session, toasts, onError: { error in
            if error.reason == "message_ref_expired" { Task { await reload() } }
        }, refresh: false, { () async throws(APIError) in
            try await session.api.run(.moneyMessageRow, MoneyMessageRowInput(messageRef: ref))
        }), checkoutScope(session) == viewer else { return }
        navigator.open(.conversation(id: started.threadId), isProvider: session.account?.isProvider ?? false)
    }

    private func rowAction(_ action: MoneyLedgerAction) -> RowAction? {
        guard let label = actionLabel(action), action.methods?.isEmpty != true else { return nil }
        let role: ButtonRole? = action.key == "markNotPaid" ? .destructive : nil
        let emphasis: RowAction.Emphasis = ["gotIt", "pay", "checkout", "iRefunded"].contains(action.key) ? .primary : .secondary
        let confirm = action.confirm.map { RowAction.Confirm(title: $0, yes: label, role: role) }
        if action.key == "letGo" {
            return RowAction(id: action.key, label: label, role: role, emphasis: emphasis) { confirmingLetGo = action }
        }
        if action.key == "iPaid" {
            if let methods = action.methods {
                var seen = Set<String>()
                let unique = methods.filter { seen.insert($0).inserted }
                if unique.count == 1, let sole = unique.first {
                    return RowAction(id: action.key, label: label, role: role, emphasis: emphasis) {
                        await sendOrConfirm(action, method: sole)
                    }
                }
                return RowAction(id: action.key, label: label, role: role, emphasis: emphasis) {
                    confirmingSent = SentConfirmation(action: action, method: nil, methods: unique)
                }
            }
            return RowAction(id: action.key, label: label, role: role, emphasis: emphasis) { await sendOrConfirm(action) }
        }
        if let methods = action.methods {
            var seen = Set<String>()
            return RowAction(id: action.key, label: label, role: role, emphasis: emphasis, confirm: confirm ?? .init(title: label, yes: label),
                             choices: methods.filter { seen.insert($0).inserted }.map { method in
                RowAction.Choice(label: moneyMethodLabel(method), preferred: method == action.defaultMethod) {
                    await sendOrConfirm(action, method: method)
                }
            }) {}
        }
        return RowAction(id: action.key, label: label, role: role, emphasis: emphasis, confirm: confirm) { await sendOrConfirm(action) }
    }

    private func sendOrConfirm(_ action: MoneyLedgerAction, method: String? = nil) async {
        guard action.key == "iPaid" else { await run(action, method: method); return }
        confirmingSent = SentConfirmation(action: action, method: method)
    }

    private func run(_ action: MoneyLedgerAction, method: String? = nil) async {
        if (action.key == "pay" || action.key == "checkout"),
           action.command.hasPrefix("bookings.") || action.command.hasPrefix("events.") {
            let kind: BalancePay.Kind?
            let ref: String?
            if action.command.hasPrefix("bookings.") {
                ref = action.input["bookingId"]
                kind = action.key == "checkout" ? .bookingCheckout : .bookingBalance
            } else {
                ref = action.input["registrationId"]
                kind = action.key == "checkout" ? .eventCheckout : .eventBalance
            }
            if let kind, let ref, !ref.isEmpty {
                paySheet = .balance(BalancePay(title: row.title, subtitle: row.what, kind: kind, ref: ref, token: nil))
                return
            }
        }
        var input = action.input
        if let method { input["method"] = method }
        let viewer = checkoutScope(session)
        guard let output = await perform(session, toasts, refresh: false, { () async throws(APIError) in
            try await session.api.run(Command<[String: String], JSONValue>(action.command), input)
        }), checkoutScope(session) == viewer else { return }
        if case .object(let fields) = output {
            if case .string(let message)? = fields["message"], !message.isEmpty { toasts.success(message) }
            else if action.key == "iPaid" {
                let first = row.person.split(separator: " ").first.map(String.init) ?? row.person
                toasts.success(PackPay.doneMessage(method: method, coachFirst: first, amountCents: abs(row.amountCents), serverMessage: nil))
            }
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
             ("gotIt", "money.refundGotIt"), ("gotIt", "packages.markPaid"): "Got it"
        case ("iRefunded", "bookings.refundSent"), ("iRefunded", "events.refundSent"): "I refunded"
        case ("remind", "money.remind"): "Remind"
        case ("letGo", "checkout.letGo"): "Let go"
        case ("changeMethod", "bookings.changeMethod"), ("changePaid", "bookings.changePaid"),
             ("changePaid", "events.changePaid"): "Change method"
        case ("markNotPaid", "bookings.markNotPaid"), ("markNotPaid", "events.markNotPaid"): "Mark not paid"
        case ("notReceived", "packages.markNotReceived"): "Not received"
        default: nil
        }
    }
}
