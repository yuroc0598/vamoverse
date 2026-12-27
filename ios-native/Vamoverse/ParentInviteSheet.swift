import SwiftUI
import VamoKit

struct ParentInviteSheet: View {
    let userId: String
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var kids: [PeerChild]?
    @State private var parentName = ""
    @State private var failed = false
    @State private var picked: [String]?
    @State private var inviteBook: InviteTargets.Player?
    @State private var collected: [InviteSent] = []
    @State private var sentPage = false
    @State private var sentCombined: InviteSent?
    @State private var settings: ProviderSettings?

    var body: some View {
        NavigationStack {
            Group {
            if let picked {
                InviteSheet(playerId: picked[0], playerIds: picked.count > 1 ? picked : nil, pickedNames: pickedNames(picked), isHitter: !(settings?.offersCoaching ?? true), finished: { dismiss() }, onPrivate: { inviteBook = $0 }, dismissOnPrivate: false, onSent: { collect($0, total: picked.count) }, addressee: parentName)
            } else if let kids {
                if kids.count > 1 {
                    InviteKidsChooser(kids: kids) { picked = $0 }
                } else if let kid = kids.first {
                    InviteSheet(playerId: kid.id, isHitter: !(settings?.offersCoaching ?? true), finished: { dismiss() }, onPrivate: { inviteBook = $0 }, dismissOnPrivate: false, onSent: { collect($0, total: 1) }, addressee: parentName)
                } else {
                    ContentUnavailableView("No children to invite.", systemImage: "person.2")
                        .accessibilityIdentifier("invite.family.empty")
                }
            } else if failed {
                ContentUnavailableView("Could not load the children.", systemImage: "exclamationmark.triangle")
                    .accessibilityIdentifier("invite.family.failed")
            } else {
                ProgressView()
                    .accessibilityIdentifier("invite.family.loading")
            }
        }
        .task { await load() }
        .navigationDestination(item: $inviteBook) { player in
            if let settings {
                AvailabilityBookScreen(slug: settings.slug, role: ProviderBookEntry.role(offersCoaching: settings.offersCoaching, offersHitting: settings.offersHitting), invite: InviteContext(player: player, coachName: settings.displayName, methods: settings.payHow.methodChoices.filter(\.allowed).map(\.value), done: { inviteBook = nil }, pushSent: { sentCombined = $0; sentPage = true }))
            }
        }
        .navigationDestination(isPresented: $sentPage) {
            if let sentCombined {
                InviteSentScreen(sent: sentCombined, done: { inviteBook = nil; sentPage = false; dismiss() })
            }
        }
        .toolbar(.hidden, for: .navigationBar)
        }
    }

    private func load() async {
        async let profileResult: Result<PlayerProfile, APIError> = attempt { () async throws(APIError) in try await session.api.run(.getPerson, PlayerProfileInput(userId: userId)) }
        async let settingsResult: Result<ProviderSettings, APIError> = attempt { () async throws(APIError) in try await session.api.run(.getCoachSettings, NoInput()) }
        let (profile, loaded) = await (profileResult, settingsResult)
        if let settings = try? loaded.get() { self.settings = settings }
        switch profile {
        case .success(let person):
            parentName = person.name
            let photos = Dictionary(uniqueKeysWithValues: (person.children ?? []).map { ($0.playerId, $0.photoUrl) })
            kids = person.invite?.players.map { PeerChild(id: $0.playerId, name: $0.name, photoUrl: photos[$0.playerId] ?? nil) } ?? []
        case .failure:
            failed = true
        }
    }

    private func pickedNames(_ ids: [String]) -> [String]? {
        guard let kids else { return nil }
        let names = ids.compactMap { id in kids.first(where: { $0.id == id }).map { $0.name } }
        return names.isEmpty ? nil : names
    }

    private func collect(_ sent: InviteSent, total: Int) {
        collected.append(sent)
        guard collected.count >= total, let first = collected.first else { return }
        let names = (picked ?? []).compactMap { id in kids?.first(where: { $0.id == id }).map { $0.name } }
        let who = names.isEmpty ? nil : FindCardText.andList(names)
        let decider = parentName.isEmpty ? nil : InviteSent.waiting(firstName: InviteOptions.firstName(parentName))
        sentCombined = InviteSent(heading: who.map { "Invite sent to \($0)" } ?? first.heading, waiting: decider ?? first.waiting, rows: first.rows)
        collected = []
        sentPage = true
    }
}
