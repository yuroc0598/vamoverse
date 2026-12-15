import SwiftUI
import VamoKit

struct EventPlayerMenuSheet: View {
    let entry: RosterEntry
    let eventTitle: String
    let eventFree: Bool
    let onRemind: () async -> Bool
    let onMarkPaid: () async -> Bool
    let onRemove: () async -> Bool
    let onCancelInvite: () async -> Bool
    let onChanged: () -> Void
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var confirming: ConfirmKind?

    private enum ConfirmKind: Identifiable {
        case remove, cancelInvite
        var id: String { self == .remove ? "remove" : "cancelInvite" }
    }

    private var status: EventPlayerStatus { EventPlayerStatus.of(entry: entry, eventFree: eventFree) }
    private var first: String { EventPlayerStatus.firstName(entry.playerName) }
    private var payer: String { EventPlayerStatus.payerName(entry: entry) }
    private var payerFirst: String { EventPlayerStatus.firstName(payer) }

    var body: some View {
        ZStack {
            // Spec v4: the title band is full-bleed to the sheet edges, so it
            // lives outside the padded content stack (outer padding insets it).
            VStack(alignment: .leading, spacing: 0) {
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
                VStack(alignment: .leading, spacing: 8) {
                if status == .unpaid || status == .invited {
                    Button("Send reminder") { Task { await remind() } }
                        .buttonStyle(.bordered)
                        .frame(maxWidth: .infinity)
                        .accessibilityIdentifier("event.menu.remind")
                }
                if status == .unpaid {
                    Button("Mark paid") { Task { await markPaid() } }
                        .buttonStyle(.bordered)
                        .frame(maxWidth: .infinity)
                        .accessibilityIdentifier("event.menu.markpaid")
                }
                if status == .invited {
                    Button("Cancel invite", role: .destructive) { confirming = .cancelInvite }
                        .buttonStyle(.bordered)
                        .frame(maxWidth: .infinity)
                        .accessibilityIdentifier("event.menu.cancelinvite")
                } else {
                    Button { confirming = .remove } label: {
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
            if confirming != nil {
                EPConfirmCard(
                    title: confirmTitle,
                    message: confirmMessage,
                    actionLabel: confirmAction,
                    cardId: "event.confirm.card",
                    goId: "event.confirm.go",
                    backId: "event.confirm.back",
                    onAction: { Task { await confirm() } },
                    onBack: { confirming = nil }
                )
            }
        }
        }
        .accessibilityIdentifier("event.menu.\(entry.bookingId)")
    }

    private var confirmTitle: String {
        confirming == .cancelInvite ? "Cancel the invite to \(first)?" : "Remove \(first) from \(eventTitle)?"
    }

    private var confirmMessage: String {
        if confirming == .cancelInvite { return "\(payerFirst) is told the invite is off." }
        return "\(payerFirst) is told\(status == .paid ? " and refunded" : "")."
    }

    private var confirmAction: String { confirming == .cancelInvite ? "Cancel invite" : "Remove" }

    private func remind() async {
        guard await onRemind() else { return }
        toasts.success("Reminder sent to \(payerFirst).")
        dismiss()
        onChanged()
    }

    private func markPaid() async {
        guard await onMarkPaid() else { return }
        toasts.success("\(payer) sees it as paid.")
        dismiss()
        onChanged()
    }

    private func confirm() async {
        if confirming == .cancelInvite {
            guard await onCancelInvite() else { return }
            toasts.success("Invite cancelled.")
        } else {
            guard await onRemove() else { return }
            toasts.success("\(first) removed.")
        }
        dismiss()
        onChanged()
    }
}
