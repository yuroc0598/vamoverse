import SwiftUI
import VamoKit

struct EventInviteSearch: View {
    let eventTitle: String
    let clients: [Client]
    let excludedIds: Set<String>
    @Binding var query: String
    var phoneEnabled = true
    var audience: String? = nil
    var spotsLeft: Int? = nil
    var waitlistCount: Int = 0
    let onInvite: (Client) async -> Void
    let onInvitePhone: (String) async -> Void

#if VAMO_DIAG
    @State private var phoneTaps = 0
    @State private var nameTaps = 0
#endif
    @FocusState private var fieldFocused: Bool

    private var suggestions: [Client] {
        EventInviteFilter.suggestions(clients: clients, query: query, excludedIds: excludedIds, audience: audience)
    }

    private var isPhone: Bool { EventInviteFilter.isPhoneQuery(query) }
    private var isShortPhone: Bool { EventInviteFilter.isShortPhone(query) }
    private var full: Bool { spotsLeft.map { $0 <= 0 } ?? false }

    private var fullNameLine: String {
        waitlistCount > 0
            ? "Full · \(waitlistCount) on waitlist · Raise the player limit in Edit to invite someone."
            : "Full · Raise the player limit in Edit to invite someone."
    }

    private var spotsLine: String? {
        guard let left = spotsLeft else { return nil }
        if left <= 0 { return fullNameLine }
        return left == 1 ? "1 spot left." : "\(left) spots left."
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass")
                    .foregroundStyle(SagePaint.secondaryText)
                    .accessibilityHidden(true)
                TextField("Invite by name or phone number", text: $query)
                    .submitLabel(.search)
                    .onSubmit { fieldFocused = false }
                    .accessibilityLabel("Invite players")
                    .accessibilityIdentifier("event.invite.search")
                    .autocorrectionDisabled()
                    .focused($fieldFocused)
                    .toolbar {
                        ToolbarItemGroup(placement: .keyboard) {
                            // The number pad has no Return key and can cover the
                            // inline pill: the keyboard always offers Invite + Done.
                            if isPhone, phoneEnabled {
                                Button("Invite") { Task { await onInvitePhone(String((EventInviteFilter.phoneDigits(query) ?? "").suffix(10))) } }
                                    .font(.subheadline.weight(.semibold))
                                    .disabled(full)
                                    .frame(minWidth: 64, minHeight: 44)
                                    .contentShape(Rectangle())
                                    .accessibilityIdentifier("event.invite.keyboardGo")
                            } else if suggestions.count == 1 {
                                Button("Invite") { Task { await onInvite(suggestions[0]) } }
                                    .font(.subheadline.weight(.semibold))
                                    .disabled(full)
                                    .frame(minWidth: 64, minHeight: 44)
                                    .contentShape(Rectangle())
                                    .accessibilityIdentifier("event.invite.keyboardGo")
                            }
                            Spacer(minLength: 8)
                            Button("Done") { fieldFocused = false }
                                .font(.subheadline)
                                .frame(minWidth: 64, minHeight: 44)
                                .contentShape(Rectangle())
                                .accessibilityIdentifier("event.invite.keyboardDone")
                        }
                    }
            }
            .padding(.horizontal, 12)
            .frame(height: 44)
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(SagePaint.hairline, lineWidth: 1))
            .accessibilityIdentifier("event.invite.searchRow")
            if !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                if isPhone, phoneEnabled {
                    let digits = String((EventInviteFilter.phoneDigits(query) ?? "").suffix(10))
                    HStack(spacing: 12) {
                        Text("#")
                            .font(.headline)
                            .frame(width: 40, height: 40)
                            .background(SagePaint.fill)
                            .clipShape(Circle())
                            .accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 2) {
                            if full {
                                Text("Full. Raise the player limit in Edit first.")
                                    .font(.subheadline)
                                    .foregroundStyle(SagePaint.secondaryText)
                            } else {
                                Text("Text an invite to \(PickedPlayer.formatInvitePhone(digits))")
                                    .font(.subheadline.weight(.semibold))
                                Text("They get a link to join \(eventTitle).")
                                    .font(.caption)
                                    .foregroundStyle(SagePaint.secondaryText)
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        Button("Send text") { Task { await onInvitePhone(digits) } }
                            .buttonStyle(EPProminent())
                            .disabled(full)
                            .frame(minWidth: 44, minHeight: 44)
                            .contentShape(Rectangle())
                            .accessibilityIdentifier("event.invite.phone")
#if VAMO_DIAG
                            .simultaneousGesture(TapGesture().onEnded { phoneTaps += 1 })
                            .accessibilityValue("taps:\(phoneTaps)")
#endif
#if VAMO_DIAG
                        Text("diag taps:\(phoneTaps)").font(.system(size: 8)).foregroundStyle(SagePaint.secondaryText)
#endif
                    }
                    .accessibilityIdentifier("event.invite.phoneRow")
                    .zIndex(1)
                } else if isShortPhone, phoneEnabled {
                    Text("Keep typing. A phone number needs 10 digits.")
                        .font(.subheadline)
                        .foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("event.invite.shortPhone")
                } else if suggestions.isEmpty {
                    Text("No one by that name. Enter a phone number to text an invite.")
                        .font(.subheadline)
                        .foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("event.invite.empty")
                } else {
                    if let spots = spotsLine {
                        Text(spots)
                            .font(.subheadline)
                            .foregroundStyle(SagePaint.secondaryText)
                            .accessibilityIdentifier("event.invite.spots")
                    }
                    ForEach(suggestions) { client in
                        HStack(spacing: 12) {
                            Avatar(name: client.playerName, photoUrl: client.photoUrl, size: 40)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(client.playerName).font(.subheadline.weight(.semibold))
                                if let parent = EventInviteFilter.parentLine(client) {
                                    Text(parent).font(.caption).foregroundStyle(SagePaint.secondaryText)
                                }
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            Button("Invite") { Task { await onInvite(client) } }
                                .buttonStyle(EPProminent())
                                .disabled(full)
                                .frame(minWidth: 44, minHeight: 44)
                                .contentShape(Rectangle())
                                .accessibilityIdentifier("event.invite.\(client.playerId)")
#if VAMO_DIAG
                                .simultaneousGesture(TapGesture().onEnded { nameTaps += 1 })
                                .accessibilityValue("taps:\(nameTaps)")
#endif
#if VAMO_DIAG
                            Text("t:\(nameTaps)").font(.system(size: 8)).foregroundStyle(SagePaint.secondaryText)
#endif
                        }
                        .accessibilityIdentifier("event.suggest.\(client.playerId)")
                        .zIndex(1)
                    }
                }
            }
        }
        .accessibilityIdentifier("event.invite.searchBlock")
        .dismissKeyboardOnTapOutside()
    }
}

struct EventWaitlistRow: View {
    let entry: RosterEntry
    let parentName: String?
    let onMore: () -> Void

    var body: some View {
        HStack(spacing: 12) {
            Avatar(name: entry.playerName, photoUrl: entry.photoUrl, size: 40)
            VStack(alignment: .leading, spacing: 2) {
                Text(entry.playerName).font(.subheadline.weight(.semibold))
                if let parentName {
                    Text("Parent \(parentName)").font(.caption).foregroundStyle(SagePaint.secondaryText)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Text("Waitlist")
                .font(.subheadline)
                .foregroundStyle(SagePaint.secondaryText)
                .accessibilityIdentifier("event.waitlist.\(entry.bookingId).status")
            Button { onMore() } label: {
                Image(systemName: "ellipsis")
                    .font(.body.weight(.semibold))
                    .frame(width: 34, height: 34)
                    .overlay(Circle().strokeBorder(SagePaint.hairline, lineWidth: 1))
            }
            .buttonStyle(.plain)
            .accessibilityLabel("More for \(entry.playerName)")
            .accessibilityIdentifier("event.waitlist.\(entry.bookingId).more")
        }
        .frame(minHeight: 58)
        .accessibilityIdentifier("event.waitlist.\(entry.bookingId)")
    }
}
