import SwiftUI
import VamoKit

enum AdmitAskResult {
    case done(ok: Bool)
    case reask(title: String, body: String)
}

struct EventPlayerMenuSheet: View {
    let entry: RosterEntry
    let eventTitle: String
    let eventFree: Bool
    let timeZone: String
    let onRemind: () async -> Bool
    let onMarkPaid: (PayMethod?) async -> Bool
    let onRemove: (String?, String?, String?) async -> Bool
    let onRemovePreview: () async -> RemovePreview?
    let onCancelInvite: () async -> Bool
    let onAdmit: (Bool) async -> AdmitAskResult
    let onAttended: () async -> Bool
    let onNoShow: () async -> Bool
    let onRemoveWaitlist: () async -> Bool
    let onGotIt: () async -> Bool
    let onChangePaid: (PayMethod) async -> Bool
    let onApprove: () async -> Bool
    let onDecline: () async -> Bool
    let onChanged: () -> Void
    var takeoffDays: [EventDayView]? = nil
    var dayLabel: String = ""
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var confirming: ConfirmKind?
    @State private var takingOff = false
    @State private var methods: ConfirmKind?
    @State private var preview: RemovePreview?
    @State private var reasonKey: String?
    @State private var note = ""
    @State private var missingReason = false
    @State private var loadingRemove = false
    @State private var answering = false
    @State private var paying = false
    @State private var overLimit = false
    @State private var admitRetry: (title: String, body: String)?

    private enum ConfirmKind: Identifiable {
        case remove, cancelInvite, admit, removeWaitlist, markPaid, changePaid, gotIt, noshow
        var id: String {
            switch self {
            case .remove: "remove"
            case .cancelInvite: "cancelInvite"
            case .admit: "admit"
            case .removeWaitlist: "removeWaitlist"
            case .markPaid: "markPaid"
            case .changePaid: "changePaid"
            case .gotIt: "gotIt"
            case .noshow: "noshow"
            }
        }
    }

    private var status: EventPlayerStatus { EventPlayerStatus.of(entry: entry, eventFree: eventFree) }
    private var first: String { EventPlayerStatus.firstName(entry.playerName) }
    private var payer: String { EventPlayerStatus.payerName(entry: entry) }
    private var payerFirst: String { EventPlayerStatus.firstName(payer) }
    private var can: RosterActions? { entry.actions }
    private var changeOthers: [PayMethod] {
        guard let fix = entry.paidFix else { return [] }
        return fix.methods.filter { $0 != fix.current }
    }

    var body: some View {
        ZStack {
            // Spec v4: the title band is full-bleed to the sheet edges, so it
            // lives outside the padded content stack (outer padding insets it).
            VStack(alignment: .leading, spacing: 0) {
                if methods == nil && confirming == nil {
                    HStack(spacing: 10) {
                        Avatar(name: entry.playerName, photoUrl: entry.photoUrl, size: 36)
                        Text(entry.playerName).font(.headline)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        Button("Close", role: .cancel) { dismiss() }
                            .font(.subheadline)
                            .foregroundStyle(SagePaint.secondaryText)
                            .accessibilityIdentifier("event.menu.close")
                    }
                    .padding(.vertical, 8)
                    .padding(.horizontal, 16)
                    .frame(maxWidth: .infinity)
                    .background(EP.headerMint)
                }
                if methods == nil && confirming == nil {
                    VStack(alignment: .leading, spacing: 8) {
                        if status == .paid, let paidBy = ClassWaitlistLogic.paidByLine(method: entry.payMethod) {
                            Text(paidBy).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                                .accessibilityIdentifier("event.menu.paidby")
                        }
                        if let sub = ClassWaitlistLogic.subline(entry, timeZone: timeZone) {
                            Text(sub).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                                .accessibilityIdentifier("event.menu.info")
                        }
                        if let claim = entry.sentClaim {
                            Text(ClassWaitlistLogic.claimLine(first: payerFirst, amountCents: claim.amountCents, method: claim.method))
                                .font(.subheadline.weight(.medium))
                                .accessibilityIdentifier("event.menu.claim")
                        }
                        if status == .requested {
                            if can?.approve != false {
                                Button("Approve") { Task { await direct { await onApprove() } } }
                                    .buttonStyle(EPProminent())
                                    .frame(maxWidth: .infinity)
                                    .accessibilityIdentifier("event.menu.approve")
                            }
                            if can?.decline != false {
                                Button("Decline") { Task { await direct { await onDecline() } } }
                                    .buttonStyle(.bordered)
                                    .frame(maxWidth: .infinity)
                                    .accessibilityIdentifier("event.menu.decline")
                            }
                        }
                        if status == .waitlisted && can?.admit != false {
                            Button(entry.admitLabel ?? "Admit \(first)") { overLimit = false; admitRetry = nil; confirming = .admit }
                                .buttonStyle(EPProminent())
                                .frame(maxWidth: .infinity)
                                .accessibilityIdentifier("event.menu.admit")
                        }
                        if status == .reported && entry.sentClaim != nil {
                            Button("Got it") { confirming = .gotIt }
                                .buttonStyle(EPProminent())
                                .frame(maxWidth: .infinity)
                                .accessibilityIdentifier("event.menu.gotit")
                        }
                        if status == .paid, !changeOthers.isEmpty {
                            Button("Change how they paid") { methods = .changePaid }
                                .buttonStyle(.bordered)
                                .frame(maxWidth: .infinity)
                                .accessibilityIdentifier("event.menu.changepaid")
                        }
                        if status == .unpaid || status == .reported || status == .invited {
                            if can?.remind != false {
                                Button("Send reminder") { Task { await remind() } }
                                    .buttonStyle(.bordered)
                                    .frame(maxWidth: .infinity)
                                    .accessibilityIdentifier("event.menu.remind")
                            }
                        }
                        if status == .unpaid {
                            if can?.markPaid != false {
                                Button(entry.markPaidLabel ?? "Mark paid") { methods = .markPaid }
                                    .buttonStyle(.bordered)
                                    .frame(maxWidth: .infinity)
                                    .accessibilityIdentifier("event.menu.markpaid")
                            }
                        }
                        if can?.attendance == true, entry.registrationId == nil {
                            if entry.status != "attended" {
                                Button("Attended") { Task { await direct { await onAttended() } } }
                                    .buttonStyle(.bordered)
                                    .frame(maxWidth: .infinity)
                                    .accessibilityIdentifier("event.menu.attended")
                            }
                            if entry.status != "no_show" {
                                Button("No-show") { confirming = .noshow }
                                    .buttonStyle(.bordered)
                                    .frame(maxWidth: .infinity)
                                    .accessibilityIdentifier("event.menu.noshow")
                            }
                        }
                        if status == .invited {
                            Button("Cancel invite", role: .destructive) { confirming = .cancelInvite }
                                .buttonStyle(.bordered)
                                .frame(maxWidth: .infinity)
                                .accessibilityIdentifier("event.menu.cancelinvite")
                        } else if status == .waitlisted || status == .offered {
                            if can?.remove != false {
                                Button("Remove from waitlist", role: .destructive) { confirming = .removeWaitlist }
                                    .buttonStyle(.bordered)
                                    .frame(maxWidth: .infinity)
                                    .accessibilityIdentifier("event.menu.removewaitlist")
                            }
                        } else if status != .requested {
                            Button { if takeoffDays != nil && entry.registrationId != nil { takingOff = true } else { Task { await startRemove() } } } label: {
                                Text("Remove")
                                    .font(.system(size: 15, weight: .semibold))
                                    .foregroundStyle(EP.red)
                                    .frame(maxWidth: .infinity, minHeight: 48)
                                    .background(Color.white)
                                    .clipShape(RoundedRectangle(cornerRadius: 10))
                                    .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(EP.red, lineWidth: 1))
                                    .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("event.menu.remove")
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding()
                }
                if let kind = methods {
                    EPConfirmCard.choices(
                        title: kind == .markPaid ? (entry.markPaidConfirm ?? "Mark \(first)’s \(VamoFormat.money(entry.priceCents)) paid? How did they pay?") : "How did \(first) pay?",
                        message: kind == .changePaid ? "This only corrects the record. Nothing new is charged." : nil,
                        actions: (kind == .changePaid ? changeOthers : (entry.markPaidMethods ?? [])).map { method in
                            EPConfirmAction(id: method, title: ClassWaitlistLogic.methodName(method), tone: .confirm) { Task { await payWith(kind: kind, method: method) } }
                        },
                        cardId: "event.ask",
                        backId: "event.ask.back",
                        onBack: { methods = nil })
                }
            }
            .frame(maxHeight: .infinity, alignment: .top)
            if confirming == .remove, let info = preview {
                VStack(alignment: .leading, spacing: 8) {
                    Text(removeTitle).font(.headline).accessibilityIdentifier("event.confirm.title")
                    Text(ClassWaitlistLogic.removeRefundLine(info.refund)).font(.subheadline).accessibilityIdentifier("event.confirm.refund")
                    if let offered = info.offeredName, !offered.isEmpty {
                        Text(ClassWaitlistLogic.offeredSpotLine(name: offered)).font(.subheadline).accessibilityIdentifier("event.confirm.offered")
                    }
                    if info.reasonNeeded {
                        MoveReasonField(reasons: MoveReasonList.ordered, selection: $reasonKey, note: $note, coachFirst: first, missingReason: missingReason)
                    }
                    Button { Task { await confirm() } } label: { Text("Remove").frame(maxWidth: .infinity) }
                        .buttonStyle(EPProminent())
                        .accessibilityIdentifier("event.confirm.go")
                    Button("Back", role: .cancel) { confirming = nil; preview = nil }
                        .buttonStyle(.bordered)
                        .accessibilityIdentifier("event.confirm.back")
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding()
            } else if confirming != nil {
                EPConfirmCard(
                    title: confirmTitle,
                    message: confirmMessage,
                    actionLabel: confirmAction,
                    cardId: "event.confirm.card",
                    goId: "event.confirm.go",
                    backId: "event.confirm.back",
                    onAction: { Task { await confirm() } },
                    onBack: { confirming = nil },
                    actionTone: confirming == .gotIt ? .confirm : .destructive,
                    actionEnabled: !answering
                )
            }
        }
        .sheet(isPresented: $takingOff) {
            if let days = takeoffDays {
                EventTakeoffSheet(entry: entry, days: days, timeZone: timeZone) { onChanged() }
            }
        }
        .accessibilityIdentifier("event.menu.\(entry.bookingId)")
    }

    private var confirmTitle: String {
        switch confirming {
        case .cancelInvite: "Cancel the invite to \(first)?"
        case .admit: admitRetry?.title ?? entry.admitConfirm ?? entry.admitLabel ?? "Admit \(first)?"
        case .removeWaitlist: "Remove \(first) from the waitlist for \(eventTitle)?"
        case .gotIt: GotItCopy.question(amount: VamoFormat.money(entry.sentClaim?.amountCents ?? entry.priceCents), payerFirst: payerFirst, item: ClassWaitlistLogic.gotItItem(entry: entry, title: eventTitle), method: entry.sentClaim?.method, day: dayLabel)
        case .noshow: entry.noShowConfirm ?? ClassWaitlistLogic.noShowFallback(first: first)
        default: "Remove \(first) from \(eventTitle)?"
        }
    }

    private var confirmMessage: String {
        switch confirming {
        case .cancelInvite: "\(payerFirst) is told the invite is off."
        case .admit: admitRetry?.body ?? ""
        case .removeWaitlist: "\(payerFirst) is told."
        case .gotIt: GotItCopy.message
        case .noshow: ""
        default: "\(payerFirst) is told\(status == .paid ? " and refunded" : "")."
        }
    }

    private var confirmAction: String {
        switch confirming {
        case .cancelInvite: "Cancel invite"
        case .admit: entry.admitLabel ?? "Admit \(first)"
        case .removeWaitlist: "Remove"
        case .gotIt: GotItCopy.yes
        case .noshow: "No-show"
        default: "Remove"
        }
    }

    private func direct(_ run: () async -> Bool) async {
        guard await run() else { return }
        dismiss()
        onChanged()
    }

    private var removeTitle: String {
        "Remove \(first)?"
    }

    private func startRemove() async {
        guard !loadingRemove else { return }
        loadingRemove = true
        defer { loadingRemove = false }
        if let info = await onRemovePreview() {
            preview = info
            reasonKey = nil
            note = ""
            missingReason = false
        } else {
            preview = nil
        }
        confirming = .remove
    }

    private func remind() async {
        guard await onRemind() else { return }
        toasts.success("Reminder sent to \(payerFirst).")
        dismiss()
        onChanged()
    }

    private func payWith(kind: ConfirmKind, method: PayMethod) async {
        guard !paying else { return }
        paying = true
        defer { paying = false }
        let ok = kind == .changePaid ? await onChangePaid(method) : await onMarkPaid(method)
        guard ok else { return }
        methods = nil
        dismiss()
        onChanged()
    }

    private func confirm() async {
        guard !answering else { return }
        answering = true
        defer { answering = false }
        switch confirming {
        case .cancelInvite:
            guard await onCancelInvite() else { return }
            toasts.success("Invite cancelled.")
        case .admit:
            switch await onAdmit(overLimit) {
            case .done(let ok): guard ok else { return }
            case .reask(let title, let body):
                admitRetry = (title, body)
                overLimit = true
                return
            }
        case .removeWaitlist:
            guard await onRemoveWaitlist() else { return }
            toasts.success("\(first) removed.")
        case .gotIt:
            guard await onGotIt() else { return }
        case .noshow:
            guard await onNoShow() else { return }
        default:
            if let info = preview {
                if info.reasonNeeded, reasonKey == nil {
                    missingReason = true
                    return
                }
                let ok = await onRemove(info.version, reasonKey, note.isEmpty ? nil : note)
                if !ok {
                    await startRemove()
                    return
                }
            } else {
                guard await onRemove(nil, nil, nil) else { return }
            }
            toasts.success("\(first) removed.")
        }
        dismiss()
        onChanged()
    }
}
