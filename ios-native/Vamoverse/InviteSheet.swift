import SwiftUI
import VamoKit

struct InviteSheet: View {
    let playerId: String
    var playerIds: [String]? = nil
    var pickedNames: [String]? = nil
    var isHitter = false
    let finished: @MainActor () -> Void
    var onPrivate: (@MainActor (InviteTargets.Player) -> Void)? = nil
    var dismissOnPrivate = true
    var onSent: (@MainActor (InviteSent) -> Void)? = nil
    var addressee: String? = nil
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var targets: InviteTargets?
    @State private var failure: APIError?
    @State private var busy = false
    @State private var multiTargets: [InviteTargets]?
    @State private var multiRows: [InviteOptions.Row]?
    @State private var confirm: InviteConfirmation?

    private var isMulti: Bool { (playerIds?.count ?? 0) > 1 }
    private var multiPlayers: [InviteTargets.Player]? { multiTargets?.map { $0.player } }

    private var singleTitle: String {
        guard let targets else { return "Invite to a session" }
        return "Invite \(InviteOptions.firstName(targets.player.displayName)) to a session"
    }

    var body: some View {
        VStack(spacing: 0) {
            VStack(spacing: 0) {
                EPModalTitleBand(title: isMulti ? (pickedNames.map(InviteKidPickerCopy.groupTitle) ?? "Invite") : singleTitle)
                Group {
                    if let asking = confirm {
                        InviteConfirmView(names: asking.players.map { InviteOptions.firstName($0.displayName) }, title: asking.row.title, sessionId: asking.sessionId, eventWhen: asking.eventId == nil ? nil : asking.row.subtitle, eventFacts: asking.eventId == nil ? nil : asking.row.facts, payer: confirmPayer(asking.players), sendLabel: InviteConfirmCopy.sendLabel(count: asking.players.count), busy: busy, send: { Task { await send(row: asking.row, players: asking.players) } }, back: { confirm = nil })
                    } else if isMulti {
                        multiContent
                    } else if let targets {
                            list(targets)
                        } else if let failure {
                            ContentUnavailableView {
                                Label("Something went wrong", systemImage: "exclamationmark.triangle")
                            } description: {
                                Text(failure.message)
                            } actions: {
                                Button("Try again") { Task { await load() } }.buttonStyle(EPProminent())
                            }
                        } else {
                            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                        }
                    }
                }
        }
        .epSheetPresentation(height: 370)
        .task { if isMulti { await loadMulti() } else { await load() } }
        .toastLayer(toasts)
    }

    private func list(_ targets: InviteTargets) -> some View {
        let rows = InviteOptions.rows(targets, hitting: isHitter)
        return ScrollView {
            VStack(spacing: 0) {
                if rows.isEmpty {
                    Text(InviteOptions.empty(targets.player)).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("invite.empty")
                        .frame(maxWidth: .infinity).padding()
                } else {
                    VStack(spacing: 0) {
                        ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
                            if index > 0 { Divider().padding(.horizontal, 16) }
                            rowButton(row, targets.player)
                        }
                    }
                    .background(Color.white, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1))
                }
            }
            .padding(.horizontal, 17)
            .padding(.vertical, 8)
        }
    }

    @ViewBuilder
    private func rowButton(_ row: InviteOptions.Row, _ player: InviteTargets.Player) -> some View {
        switch row.kind {
        case .privateTime:
            Button { if dismissOnPrivate { dismiss() }; onPrivate?(player) } label: { rowLabel(row, symbol: "tennis.racket") }
                .buttonStyle(.plain)
                .accessibilityIdentifier("invite.private")
        case .group:
            Button { ask(row: row, players: [player]) } label: { rowLabel(row, symbol: "person.2") }
                .buttonStyle(.plain)
                .disabled(busy)
                .accessibilityIdentifier("invite.group")
        case .event:
            Button { ask(row: row, players: [player]) } label: { rowLabel(row, symbol: "calendar") }
                .buttonStyle(.plain)
                .disabled(busy)
                .accessibilityIdentifier("invite.event")
        }
    }

    private func rowLabel(_ row: InviteOptions.Row, symbol: String) -> some View {
        HStack(spacing: 12) {
            Image(systemName: symbol).font(.footnote.weight(.semibold)).foregroundStyle(EP.green)
                .frame(width: 32, height: 32).background(EP.tintMint, in: Circle()).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 0) {
                Text(row.title).font(.subheadline.weight(.bold))
                Text(row.subtitle).font(.footnote).foregroundStyle(SagePaint.secondaryText)
            }
            Spacer(minLength: 8)
            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(SagePaint.secondaryText).accessibilityHidden(true)
        }
        .frame(minHeight: 55)
        .padding(.horizontal, 16)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private func load() async {
        do throws(APIError) {
            targets = try await session.api.run(.listInviteTargets, InviteTargetsInput(playerId: playerId))
            failure = nil
        } catch {
            if targets == nil { failure = error }
        }
    }

    private var multiContent: some View {
        Group {
            if let rows = multiRows, let players = multiPlayers {
                multiList(rows, players: players)
            } else if let failure {
                ContentUnavailableView {
                    Label("Something went wrong", systemImage: "exclamationmark.triangle")
                } description: {
                    Text(failure.message)
                } actions: {
                    Button("Try again") { Task { await loadMulti() } }.buttonStyle(EPProminent())
                }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
    }

    private func multiList(_ rows: [InviteOptions.Row], players: [InviteTargets.Player]) -> some View {
        ScrollView {
            VStack(spacing: 0) {
                if rows.isEmpty {
                    Text(InviteGroupFit.multiEmpty).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("invite.empty")
                        .frame(maxWidth: .infinity).padding()
                } else {
                    VStack(spacing: 0) {
                        ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
                            if index > 0 { Divider().padding(.horizontal, 16) }
                            Button { ask(row: row, players: players) } label: { rowLabel(row, symbol: "person.2") }
                                .buttonStyle(.plain)
                                .disabled(busy)
                                .accessibilityIdentifier("invite.group")
                        }
                    }
                    .background(Color.white, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1))
                }
            }
            .padding(.horizontal, 17)
            .padding(.vertical, 8)
        }
    }

    private func loadMulti() async {
        guard let ids = playerIds, ids.count > 1 else { return }
        do throws(APIError) {
            var lists: [InviteTargets] = []
            for id in ids {
                lists.append(try await session.api.run(.listInviteTargets, InviteTargetsInput(playerId: id)))
            }
            lists.sort { (ids.firstIndex(of: $0.player.id) ?? Int.max) < (ids.firstIndex(of: $1.player.id) ?? Int.max) }
            multiTargets = lists
            var fitting: [InviteTargets.Group] = []
            for group in InviteGroupFit.commonGroups(lists) {
                guard let sessionId = group.nextSessionId else { continue }
                if let view = try? await session.api.run(Call<SessionIdInput, SessionView>.getCoachSession, SessionIdInput(sessionId: sessionId)),
                   InviteGroupFit.hasSpace(seatsTaken: view.seatsTaken, capacity: view.capacity, pickedCount: ids.count) {
                    fitting.append(group)
                }
            }
            let regular = fitting.filter { !InviteGroupFit.isSemiPrivate($0) }
            var rows = InviteGroupFit.groupRows(groups: regular)
            if let semi = InviteGroupFit.semiEntry(groups: fitting), let sessionId = semi.nextSessionId {
                rows.append(InviteGroupFit.semiPrivateRow(sessionId: sessionId, subtitle: semi.subtitle))
            }
            multiRows = rows
        } catch {
            if multiTargets == nil { failure = error }
        }
    }

    private func ask(row: InviteOptions.Row, players: [InviteTargets.Player]) {
        switch row.kind {
        case .group(let sessionId): confirm = InviteConfirmation(sessionId: sessionId, eventId: nil, row: row, players: players)
        case .event(let eventId): confirm = InviteConfirmation(sessionId: nil, eventId: eventId, row: row, players: players)
        case .privateTime: return
        }
    }

    private func confirmPayer(_ players: [InviteTargets.Player]) -> String {
        if players.count == 1, let player = players.first { return InviteConfirmCopy.payer(player: player) }
        return InviteConfirmCopy.payerParents(addressee ?? players.map { InviteOptions.firstName($0.displayName) }.joined(separator: " and "))
    }

    private func send(row: InviteOptions.Row, players: [InviteTargets.Player]) async {
        switch row.kind {
        case .group(let sessionId): await sendSession(row: row, players: players, sessionId: sessionId)
        case .event(let eventId): await sendEvent(row: row, players: players, eventId: eventId)
        case .privateTime: return
        }
    }

    private func sendSession(row: InviteOptions.Row, players: [InviteTargets.Player], sessionId: String) async {
        busy = true
        defer { busy = false }
        let view = try? await session.api.run(Call<SessionIdInput, SessionView>.getCoachSession, SessionIdInput(sessionId: sessionId))
        if let onSent {
            var sentAny = false
            for player in players {
                do throws(APIError) {
                    _ = try await session.api.run(.inviteToSession, SessionInviteInput(sessionId: sessionId, playerId: player.id))
                } catch {
                    session.handle(error)
                    toasts.error(InviteGroupFit.inviteFailure(firstName: InviteOptions.firstName(player.displayName), lessonTitle: row.title))
                    continue
                }
                sentAny = true
                let first = InviteOptions.firstName(addressee ?? player.guardianName ?? player.displayName)
                let sent: InviteSent
                if let view {
                    sent = InviteSent.makeGroup(addressee: addressee ?? player.displayName, sessionTitle: row.title, view: view, waiting: InviteSent.waiting(firstName: first))
                } else {
                    sent = InviteSent.makeGroup(addressee: addressee ?? player.displayName, sessionTitle: row.title, startsAtISO: nil, priceCents: nil, fallbackWhen: row.subtitle, waiting: InviteSent.waiting(firstName: first))
                }
                onSent(sent)
            }
            if sentAny { dismiss() }
        } else {
            guard let player = players.first else { return }
            do throws(APIError) {
                _ = try await session.api.run(.inviteToSession, SessionInviteInput(sessionId: sessionId, playerId: player.id))
            } catch {
                session.handle(error)
                toasts.error(InviteGroupFit.inviteFailure(firstName: InviteOptions.firstName(player.displayName), lessonTitle: row.title))
                return
            }
            toasts.success(InviteOptions.pending(player))
            dismiss()
            finished()
        }
    }

    private func sendEventInvites(row: InviteOptions.Row, players: [InviteTargets.Player], eventId: String) async {
        let result: SendInvitesResult
        do throws(APIError) {
            result = try await session.api.run(.sendInvites, SendInvitesInput(playerIds: players.map(\.id), eventId: eventId), idempotencyKey: UUID().uuidString.lowercased())
        } catch {
            session.handle(error)
            toasts.error(InviteGroupFit.inviteFailure(firstName: InviteOptions.firstName(players.first?.displayName ?? ""), lessonTitle: row.title))
            return
        }
        let skipped = (result.skipped ?? []).compactMap { skip -> String? in
            guard let reason = skip.reason, !reason.isEmpty else { return nil }
            if let name = skip.name, !name.isEmpty { return "\(name): \(reason)" }
            return reason
        }
        if !skipped.isEmpty {
            toasts.warn(skipped.joined(separator: "; "), seconds: 6)
            return
        }
        guard (result.sent ?? 0) > 0 else { return }
        if let onSent {
            for player in players {
                let first = InviteOptions.firstName(addressee ?? player.guardianName ?? player.displayName)
                onSent(InviteSent.makeGroup(addressee: addressee ?? player.displayName, sessionTitle: row.title, startsAtISO: nil, priceCents: nil, fallbackWhen: row.subtitle, waiting: InviteSent.waiting(firstName: first)))
            }
        } else {
            finished()
        }
        toasts.success("Invite sent.")
        dismiss()
    }

    private func sendEvent(row: InviteOptions.Row, players: [InviteTargets.Player], eventId: String) async {
        busy = true
        defer { busy = false }
        guard let detail = try? await session.api.run(.getHostedEvent, EventIdInput(eventId: eventId)) else {
            toasts.error(InviteGroupFit.inviteFailure(firstName: InviteOptions.firstName(players.first?.displayName ?? ""), lessonTitle: row.title)); return
        }
        if detail.event.kind != "camp" {
            await sendEventInvites(row: row, players: players, eventId: eventId)
            return
        }
        guard let optionId = InviteOptions.resolveOptionId(detail.options) else {
            toasts.error(InviteGroupFit.inviteFailure(firstName: InviteOptions.firstName(players.first?.displayName ?? ""), lessonTitle: row.title)); return
        }
        if let onSent {
            var sentAny = false
            for player in players {
                do throws(APIError) {
                    _ = try await session.api.run(.inviteToEvent, EventInviteToOptionInput(eventId: eventId, optionId: optionId, playerId: player.id))
                } catch {
                    session.handle(error)
                    toasts.error(InviteGroupFit.inviteFailure(firstName: InviteOptions.firstName(player.displayName), lessonTitle: row.title))
                    continue
                }
                sentAny = true
                let first = InviteOptions.firstName(addressee ?? player.guardianName ?? player.displayName)
                onSent(InviteSent.makeGroup(addressee: addressee ?? player.displayName, sessionTitle: row.title, startsAtISO: nil, priceCents: nil, fallbackWhen: row.subtitle, waiting: InviteSent.waiting(firstName: first)))
            }
            if sentAny { dismiss() }
        } else {
            guard let player = players.first else { return }
            do throws(APIError) {
                _ = try await session.api.run(.inviteToEvent, EventInviteToOptionInput(eventId: eventId, optionId: optionId, playerId: player.id))
            } catch {
                session.handle(error)
                toasts.error(InviteGroupFit.inviteFailure(firstName: InviteOptions.firstName(player.displayName), lessonTitle: row.title))
                return
            }
            toasts.success(InviteOptions.pending(player))
            dismiss()
            finished()
        }
    }
}

private struct InviteConfirmation: Identifiable {
    let sessionId: String?
    let eventId: String?
    let row: InviteOptions.Row
    let players: [InviteTargets.Player]
    var id: String { row.id }
}

private struct InviteConfirmView: View {
    let names: [String]
    let title: String
    let sessionId: String?
    let eventWhen: String?
    let eventFacts: String?
    let payer: String
    let sendLabel: String
    let busy: Bool
    let send: () -> Void
    let back: () -> Void
    @Environment(SessionStore.self) private var session
    @State private var view: SessionView?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                Text(InviteConfirmCopy.question(names: names, title: title))
                    .font(.headline)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("invite.confirm.question")
                if let eventWhen {
                    Text(eventWhen)
                        .font(.subheadline)
                        .accessibilityIdentifier("invite.confirm.when")
                    if let eventFacts, !eventFacts.isEmpty {
                        Text(eventFacts)
                            .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                            .accessibilityIdentifier("invite.confirm.facts")
                    }
                } else if let view {
                    Text(InviteSent.whenText(start: view.startsAt, end: view.endsAt, zone: view.timezone))
                        .font(.subheadline)
                        .accessibilityIdentifier("invite.confirm.when")
                    Text([view.locationName, view.priceCents > 0 ? VamoFormat.money(view.priceCents) : nil].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "))
                        .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("invite.confirm.facts")
                } else {
                    ProgressView().frame(maxWidth: .infinity)
                        .accessibilityIdentifier("invite.confirm.loading")
                }
                Text(payer).font(.caption).foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("invite.confirm.payer")
                HStack(spacing: 8) {
                    Button("Back", action: back)
                        .buttonStyle(EPButtonStyle(role: .secondary))
                        .accessibilityIdentifier("invite.confirm.back")
                    Button(busy ? "Sending…" : sendLabel, action: send)
                        .buttonStyle(EPButtonStyle(role: .primary))
                        .disabled(busy || (view == nil && eventWhen == nil))
                        .accessibilityIdentifier("invite.confirm.send")
                }
            }
            .padding(.horizontal, 17)
            .padding(.vertical, 8)
        }
        .task {
            if let sessionId {
                view = try? await session.api.run(Call<SessionIdInput, SessionView>.getCoachSession, SessionIdInput(sessionId: sessionId))
            }
        }
    }
}
