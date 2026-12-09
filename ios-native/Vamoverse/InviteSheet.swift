import SwiftUI
import VamoKit

/// Student → Invite (frames 36/37/126-129): "Invite <name> to..." with only the eligible options.
struct InviteSheet: View {
    let playerId: String
    let settings: ProviderSettings
    let finished: @MainActor () -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var targets: InviteTargets?
    @State private var failure: APIError?
    @State private var busy = false
    @State private var privateOpen = false

    var body: some View {
        NavigationStack {
            Group {
                if let targets {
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
            .navigationTitle(targets.map { InviteOptions.heading($0.player) } ?? "Invite")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() }.accessibilityIdentifier("invite.close") } }
            .sagePush()
        }
        .task { await load() }
    }

    private func list(_ targets: InviteTargets) -> some View {
        let rows = InviteOptions.rows(targets)
        return List {
            if rows.isEmpty {
                Text(InviteOptions.empty(targets.player)).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("invite.empty")
            }
            ForEach(rows) { row in
                switch row.kind {
                case .privateTime:
                    Button { privateOpen = true } label: { rowLabel(row, symbol: "tennis.racket") }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("invite.private")
                case .group(let sessionId):
                    Button { Task { await add(sessionId, targets.player) } } label: { rowLabel(row, symbol: "person.2") }
                        .buttonStyle(.plain)
                        .disabled(busy)
                        .accessibilityIdentifier("invite.group")
                case .event:
                    EmptyView()
                }
            }
        }
        .navigationDestination(isPresented: $privateOpen) {
            AvailabilityBookScreen(slug: settings.slug, role: ProviderBookEntry.role(offersCoaching: settings.offersCoaching, offersHitting: settings.offersHitting),
                                   invite: InviteContext(player: targets.player, coachName: settings.displayName, methods: settings.payHow.methodChoices.filter(\.allowed).map(\.value), done: { dismiss(); finished() }))
                .sagePush()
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
        .frame(minHeight: 44)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private func load() async {
        do throws(APIError) {
            targets = try await session.api.run(.invitesTargets, InviteTargetsInput(playerId: playerId))
            failure = nil
        } catch {
            if targets == nil { failure = error }
        }
    }

    private func add(_ sessionId: String, _ player: InviteTargets.Player) async {
        busy = true
        defer { busy = false }
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.bookingsAddPlayer, AddPlayerInput(sessionId: sessionId, playerId: player.id, allFuture: false)) }) != nil {
            toasts.success(InviteOptions.pending(player))
            dismiss()
            finished()
        }
    }
}
