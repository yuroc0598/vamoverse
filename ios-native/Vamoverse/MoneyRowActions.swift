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
    @State private var confirmingGotIt: MoneyLedgerAction?
    @State private var confirmingRemind: MoneyLedgerAction?
    @State private var confirmingLetGo: MoneyLedgerAction?
    @State private var confirmingRefund: MoneyLedgerAction?

    private struct SentConfirmation {
        let action: MoneyLedgerAction
        let method: String?
        var methods: [String] = []
    }

    private var personFirst: String { row.person.split(separator: " ").first.map(String.init) ?? row.person }

    private var refundName: String { [row.what, row.title].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " ") }

    private func sentDialogTitle() -> String {
        guard let pending = confirmingSent else { return SentConfirmCopy.title }
        let methodLabel = pending.methods.count > 1 ? nil : pending.method.map(moneyMethodLabel)
        return SentConfirmCopy.question(amount: VamoFormat.money(abs(row.amountCents)), coachFirst: personFirst, methodLabel: methodLabel, item: row.title)
    }

    private func sentDialogMessage(_ pending: SentConfirmation) -> String {
        if pending.methods.count > 1 {
            return SentConfirmCopy.paidCaution(amount: VamoFormat.money(abs(row.amountCents)), coachFirst: personFirst)
        }
        return SentConfirmCopy.message(amount: VamoFormat.money(abs(row.amountCents)), coachName: row.person)
    }

    private func sentOptions(_ pending: SentConfirmation) -> [(id: String, label: String)] {
        if pending.methods.count > 1 {
            return pending.methods.map { (id: $0, label: SentConfirmCopy.paidBy(moneyMethodLabel($0))) }
        }
        return [(id: "yes", label: SentConfirmCopy.confirm)]
    }

    var body: some View {
        let actions = row.actions.compactMap(rowAction) + (messageAction.map { [$0] } ?? [])
        Group {
            if !actions.isEmpty { RowActionBar(actions: actions, inlineLimit: includeMessage ? 3 : 2, moneyPills: true) }
        }
        .bookingCheckout($bookingPage) { _ in Task { await reload() } }
        .checkoutSession($checkoutPage) { _ in Task { await reload() } }
        .sheet(item: $paySheet) { source in
            PackPaySheet(source: source, paid: { await reload() }) { url in
                if case .balance(let pay) = source, pay.kind == .bookingBalance || pay.kind == .bookingCheckout {
                    if let page = HostedPage.booking(url: url, bookingId: pay.ref, capturedViewer: checkoutScope(session), session: session) {
                        bookingPage = page
                    } else {
                        checkoutPage = HostedPage(url: url)
                    }
                } else {
                    checkoutPage = HostedPage(url: url)
                }
            }
        }
        .fullScreenCover(isPresented: Binding { confirmingSent != nil } set: { if !$0 { confirmingSent = nil } }) {
            if let pending = confirmingSent {
                SentQuestionBox(title: sentDialogTitle(), message: sentDialogMessage(pending),
                                options: sentOptions(pending), backTitle: pending.methods.count > 1 ? SentConfirmCopy.methodCancel : SentConfirmCopy.back,
                                onPick: { id in confirmingSent = nil; Task { await run(pending.action, method: pending.methods.count > 1 ? id : pending.method) } },
                                onBack: { confirmingSent = nil })
                .presentationBackground(.clear)
            }
        }
        .fullScreenCover(isPresented: Binding { confirmingGotIt != nil } set: { if !$0 { confirmingGotIt = nil } }) {
            if let action = confirmingGotIt {
                let choices = row.method == nil ? (action.methods ?? []) : []
                SentQuestionBox(title: GotItCopy.question(amount: VamoFormat.money(abs(row.amountCents)), payerFirst: personFirst, item: row.title, method: row.method, day: row.whenText),
                                message: GotItCopy.message,
                                options: choices.isEmpty ? [(id: "yes", label: GotItCopy.yes)] : choices.map { (id: $0, label: moneyMethodLabel($0)) },
                                backTitle: choices.isEmpty ? GotItCopy.back : SentConfirmCopy.methodCancel,
                                onPick: { id in confirmingGotIt = nil; Task { await run(action, method: choices.isEmpty ? (action.defaultMethod ?? row.method) : id) } },
                                onBack: { confirmingGotIt = nil })
                .presentationBackground(.clear)
            }
        }
        .fullScreenCover(isPresented: Binding { confirmingRemind != nil } set: { if !$0 { confirmingRemind = nil } }) {
            if let action = confirmingRemind {
                SentQuestionBox(title: (action.confirm?.isEmpty == false ? action.confirm : nil) ?? RemindCopy.question(amount: VamoFormat.money(abs(row.amountCents)), payerFirst: personFirst, item: row.title),
                                message: RemindCopy.message, options: [(id: "yes", label: RemindCopy.yes)], backTitle: RemindCopy.back,
                                onPick: { _ in confirmingRemind = nil; Task { await run(action) } },
                                onBack: { confirmingRemind = nil })
                .presentationBackground(.clear)
            }
        }
        .fullScreenCover(isPresented: Binding { confirmingRefund != nil } set: { if !$0 { confirmingRefund = nil } }) {
            if let action = confirmingRefund, let method = row.method {
                SentQuestionBox(title: (action.confirm?.isEmpty == false ? action.confirm : nil) ?? RefundCopy.question(amount: VamoFormat.money(abs(row.amountCents)), firstName: personFirst),
                                message: RefundCopy.message(whenText: row.whenText, kind: row.kind, methodLabel: moneyMethodLabel(method), name: refundName, sessionKind: row.sessionKind),
                                options: [(id: "yes", label: RefundCopy.yes)], backTitle: RefundCopy.back,
                                onPick: { _ in confirmingRefund = nil; Task { await run(action) } },
                                onBack: { confirmingRefund = nil })
                .presentationBackground(.clear)
            }
        }
        .confirmCardCover(isPresented: Binding { confirmingLetGo != nil } set: { if !$0 { confirmingLetGo = nil } }) {
            if confirmingLetGo != nil {
                EPConfirmCard(
                    title: LetGoCopy.title,
                    message: letGoMessage(),
                    actionLabel: LetGoCopy.confirm,
                    cardId: "money.letgo.card",
                    goId: "money.letgo.go",
                    backId: "money.letgo.back",
                    onAction: {
                        if let action = confirmingLetGo {
                            confirmingLetGo = nil
                            Task { await run(action) }
                        }
                    },
                    onBack: { confirmingLetGo = nil },
                    backLabel: LetGoCopy.keep
                )
            }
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
            try await session.api.run(.messageAboutMoney, MoneyMessageRowInput(messageRef: ref))
        }), checkoutScope(session) == viewer else { return }
        navigator.open(.conversation(id: started.threadId), isProvider: session.account?.isProvider ?? false)
    }

    private func rowAction(_ action: MoneyLedgerAction) -> RowAction? {
        guard let label = actionLabel(action), action.methods?.isEmpty != true else { return nil }
        let role: ButtonRole? = action.key == "markNotPaid" ? .destructive : nil
        let emphasis: RowAction.Emphasis = ["gotIt", "pay", "checkout", "tryAgain", "iRefunded"].contains(action.key) ? .primary : .secondary
        let confirm = action.confirm.map { RowAction.Confirm(title: $0, yes: label, role: role) }
        if action.key == "letGo" {
            return RowAction(id: action.key, label: label, role: role, emphasis: emphasis) { confirmingLetGo = action }
        }
        if action.key == "gotIt" {
            if action.command == "money.refundGotIt" || isRefundAck(action) {
                return RowAction(id: action.key, label: label, role: role, emphasis: emphasis) { await run(action) }
            }
            return RowAction(id: action.key, label: label, role: role, emphasis: emphasis) { confirmingGotIt = action }
        }
        if action.key == "remind" {
            return RowAction(id: action.key, label: label, role: role, emphasis: emphasis) { confirmingRemind = action }
        }
        if action.key == "iRefunded", row.method != nil {
            return RowAction(id: action.key, label: label, role: role, emphasis: emphasis) { confirmingRefund = action }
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

    private func isRefundAck(_ action: MoneyLedgerAction) -> Bool {
        guard let path = action.request?.path else { return false }
        return path.hasPrefix("/v1/money/refunds/") && path.hasSuffix("/got-it")
    }

    private func sendOrConfirm(_ action: MoneyLedgerAction, method: String? = nil) async {
        guard action.key == "iPaid" else { await run(action, method: method); return }
        confirmingSent = SentConfirmation(action: action, method: method)
    }

    private func run(_ action: MoneyLedgerAction, method: String? = nil) async {
        guard let request = action.request else { return }
        if action.key == "pay" || action.key == "checkout" || action.key == "tryAgain" {
            if row.kind == "order" {
                if let path = row.destination?.path {
                    if path.hasPrefix("/r/") {
                        paySheet = .balance(BalancePay(title: row.title, subtitle: row.what, kind: .eventBalance, ref: String(path.dropFirst(3)), token: nil, orderId: row.ref))
                        return
                    }
                    if path.hasPrefix("/b/") {
                        paySheet = .balance(BalancePay(title: row.title, subtitle: row.what, kind: .bookingBalance, ref: String(path.dropFirst(3)), token: nil, orderId: row.ref))
                        return
                    }
                }
                toasts.warn(MoneyOrderCopy.noDetail)
                return
            }
            let kind: BalancePay.Kind?
            if row.kind == "booking" {
                kind = action.key == "checkout" ? .bookingCheckout : .bookingBalance
            } else if row.kind == "registration" {
                kind = action.key == "checkout" ? .eventCheckout : .eventBalance
            } else {
                kind = nil
            }
            if let kind, !row.ref.isEmpty {
                paySheet = .balance(BalancePay(title: row.title, subtitle: row.what, kind: kind, ref: row.ref, token: nil, covers: row.covers ?? [row.ref]))
                return
            }
        }
        var body = request.body
        if action.key == "iPaid", case .object(var fields) = body ?? .object([:]) {
            fields["seenAmountCents"] = .number(Double(abs(row.amountCents)))
            if let method { fields["method"] = .string(method) }
            body = .object(fields)
        } else if let method, case .object(var fields) = body ?? .object([:]) {
            fields["method"] = .string(method)
            body = .object(fields)
        }
        let viewer = checkoutScope(session)
        guard let output = await perform(session, toasts, onError: action.key == "iPaid" ? { [action, method] error in
            guard error.reason == "amount_changed" || error.reason == "nothing_owed" else { return }
            Task { @MainActor in
                await reload()
                if error.reason == "amount_changed" { confirmingSent = SentConfirmation(action: action, method: method) }
            }
        } : nil, refresh: false, resolveError: action.key == "iPaid" ? { error in
            if error.reason == "amount_changed", let cents = error.detailNumber("amountCents") {
                return SentConfirmCopy.changedAmount(VamoFormat.money(cents))
            }
            if error.reason == "nothing_owed" { return SentConfirmCopy.nothingOwed }
            return error.message
        } : nil, { () async throws(APIError) in
            try await session.api.runAction(request.method, request.path, body, as: JSONValue.self)
        }), checkoutScope(session) == viewer else { return }
        if case .object(let fields) = output {
            if case .string(let message)? = fields["message"], !message.isEmpty { toasts.success(message) }
            else if action.key == "iPaid" {
                let first = row.person.split(separator: " ").first.map(String.init) ?? row.person
                toasts.success(PackPay.doneMessage(method: method, coachFirst: first, amountCents: abs(row.amountCents), serverMessage: nil))
            }
            else if action.key == "gotIt" { toasts.success(GotItCopy.done) }
            else if action.key == "remind" { toasts.success(RemindCopy.done(payerFirst: personFirst)) }
            if (action.key == "pay" || action.key == "checkout" || action.key == "tryAgain"),
               case .string(let link)? = fields["checkoutUrl"], let url = URL(string: link) {
                if row.kind == "booking" {
                    if let page = HostedPage.booking(url: url, bookingId: row.ref, capturedViewer: viewer, session: session) {
                        bookingPage = page
                    } else {
                        checkoutPage = HostedPage(url: url)
                    }
                } else {
                    checkoutPage = HostedPage(url: url)
                }
                return
            }
        }
        await reload()
    }

    private func actionLabel(_ action: MoneyLedgerAction) -> String? {
        guard action.request != nil else { return nil }
        switch action.key {
        case "pay", "checkout": return "Pay"
        case "tryAgain": return "Try again"
        case "iPaid": return "I paid"
        case "gotIt": return "Got it"
        case "iRefunded": return "Record refund"
        case "remind": return "Remind"
        case "letGo": return "Let go"
        case "changeMethod", "changePaid": return "Change method"
        case "markNotPaid": return "Mark not paid"
        case "notReceived": return "Not received"
        default: return nil
        }
    }
}
