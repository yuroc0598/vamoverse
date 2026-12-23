import SwiftUI
import VamoKit

struct InviteSheet: View {
    let playerId: String
    var playerIds: [String]? = nil
    var pickedNames: [String]? = nil
    let finished: @MainActor () -> Void
    var onPrivate: (@MainActor (InviteTargets.Player) -> Void)? = nil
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

    private var isMulti: Bool { (playerIds?.count ?? 0) > 1 }
    private var multiPlayers: [InviteTargets.Player]? { multiTargets?.map { $0.player } }

    var body: some View {
        VStack(spacing: 0) {
            VStack(spacing: 0) {
                EPModalTitleBand(title: isMulti ? (pickedNames.map(InviteKidPickerCopy.groupTitle) ?? "Invite") : "Invite to a lesson")
                    Group {
                        if isMulti {
                            multiContent
                        } else if let targets {
                            list(targets)
                        } else if let failure {
                            ContentUnavailableView {
                                Label("Something went wrong", systemImage: "exclamationmark.triangle")
                            } description: {
                                Text(failure.message)
                            } actions: {
                                Button("Try again") { Task { await load() } }.buttonStyle(.borderedProminent)
                            }
                        } else {
                            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                        }
                    }
                }
        }
        .epSheetPresentation(height: 370)
        .task { if isMulti { await loadMulti() } else { await load() } }
    }

    private func list(_ targets: InviteTargets) -> some View {
        let rows = InviteOptions.rows(targets)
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
            Button { dismiss(); onPrivate?(player) } label: { rowLabel(row, symbol: "tennis.racket") }
                .buttonStyle(.plain)
                .accessibilityIdentifier("invite.private")
        case .group:
            Button { Task { await add(row, player) } } label: { rowLabel(row, symbol: "person.2") }
                .buttonStyle(.plain)
                .disabled(busy)
                .accessibilityIdentifier("invite.group")
        case .event:
            EmptyView()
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
                    Button("Try again") { Task { await loadMulti() } }.buttonStyle(.borderedProminent)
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
                            Button { Task { await sendGroupInvites(row: row, players: players) } } label: { rowLabel(row, symbol: "person.2") }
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

    private func sendGroupInvites(row: InviteOptions.Row, players: [InviteTargets.Player]) async {
        guard case .group(let sessionId) = row.kind else { return }
        busy = true
        defer { busy = false }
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
            onSent?(InviteSent.makeGroup(addressee: player.displayName, sessionTitle: row.title, startsAtISO: nil, priceCents: nil, fallbackWhen: row.subtitle))
        }
        if sentAny { dismiss() }
    }

    private func add(_ row: InviteOptions.Row, _ player: InviteTargets.Player) async {
        guard case .group(let sessionId) = row.kind else { return }
        busy = true
        defer { busy = false }
        guard let added = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.addPlayerToSession, AddPlayerInput(sessionId: sessionId, playerId: player.id, allFuture: false)) }) else { return }
        let result = added.results.first
        let sent = InviteSent.makeGroup(addressee: addressee ?? player.displayName, sessionTitle: row.title, startsAtISO: result?.startsAt, priceCents: result?.priceCents, fallbackWhen: row.subtitle)
        if let onSent {
            dismiss()
            onSent(sent)
        } else {
            toasts.success(InviteOptions.pending(player))
            dismiss()
            finished()
        }
    }
}
