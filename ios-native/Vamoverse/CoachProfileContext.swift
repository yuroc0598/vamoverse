import Observation
import SwiftUI
import VamoKit

@MainActor @Observable
final class CoachContextStore {
    var context: PlayerClientContext?
    var loadedFor: String?
    var settings: ProviderSettings?
    var inviting = false
    var inviteBook: InviteTargets.Player?
    var tick = 0

    func current(for userId: String) -> PlayerClientContext? { PlayerClientContextRules.isCurrent(loadedFor: loadedFor, userId: userId) ? context : nil }

    func clear() {
        context = nil
        loadedFor = nil
        settings = nil
        inviting = false
        inviteBook = nil
    }
}

struct CoachContextKey: Equatable {
    let userId: String
    let scope: ReadScope
    let tick: Int
}

struct CoachProfileLoader: ViewModifier {
    let store: CoachContextStore
    let userId: String
    let account: Account
    @Environment(SessionStore.self) private var session
    @Environment(\.scenePhase) private var scenePhase

    func body(content: Content) -> some View {
        content
            .task(id: CoachContextKey(userId: userId, scope: checkoutReadScope(session), tick: store.tick)) { await load() }
            .onChange(of: scenePhase) { _, phase in if phase == .active { store.tick += 1 } }
            .onChange(of: userId) { _, _ in store.clear() }
            .onChange(of: session.signInGeneration) { _, _ in store.clear() }
    }

    private func load() async {
        guard PlayerClientContextRules.mayRead(isProvider: account.isProvider, signedIn: session.account != nil) else { store.clear(); return }
        let scope = checkoutReadScope(session)
        let userId = userId
        do throws(APIError) {
            let api = session.api
            async let read = attempt { () async throws(APIError) in try await api.run(.playersClientContext, PlayerClientContextInput(userId: userId)) }
            async let settings = attempt { () async throws(APIError) in try await api.run(.providerSettings) }
            let value = try await read.get()
            let loadedSettings = try? await settings.get()
            guard !Task.isCancelled, ReadScope.accepts(ticket: scope, current: checkoutReadScope(session)) else { return }
            store.context = value
            store.loadedFor = userId
            store.settings = loadedSettings
        } catch {
            if Task.isCancelled { return }
            store.clear()
        }
    }
}

extension View {
    func coachProfileContext(_ store: CoachContextStore, userId: String, account: Account) -> some View {
        modifier(CoachProfileLoader(store: store, userId: userId, account: account))
    }
}

struct CoachProfileActions: View {
    @Bindable var store: CoachContextStore
    let userId: String
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(Toasts.self) private var toasts

    var body: some View {
        if let client = store.current(for: userId)?.client {
            VStack(spacing: 8) {
                Button { Task { await openInvite() } } label: { Text(PlayerClientContextRules.inviteLabel).frame(maxWidth: .infinity, minHeight: 44) }
                    .buttonStyle(EPButtonStyle(role: .primary))
                    .accessibilityIdentifier("player.invite")
                Button { Task { await start(client.playerId) } } label: { Text(PlayerClientContextRules.messageLabel).frame(maxWidth: .infinity, minHeight: 44) }
                    .buttonStyle(EPButtonStyle(role: .secondary))
                    .accessibilityIdentifier("player.message")
            }
            .padding(.horizontal, 16)
            .sheet(isPresented: $store.inviting) {
                if let settings = store.settings {
                    InviteSheet(playerId: client.playerId, finished: { store.tick += 1 }, onPrivate: { store.inviteBook = $0 })
                } else {
                    ProgressView().accessibilityIdentifier("player.invite.loading")
                }
            }
            .navigationDestination(isPresented: Binding(get: { store.inviteBook != nil }, set: { if !$0 { store.inviteBook = nil } })) {
                if let settings = store.settings, let book = store.inviteBook {
                    AvailabilityBookScreen(slug: settings.slug, role: ProviderBookEntry.role(offersCoaching: settings.offersCoaching, offersHitting: settings.offersHitting), invite: InviteContext(player: book, coachName: settings.displayName, methods: settings.payHow.methodChoices.filter(\.allowed).map(\.value), done: { store.inviteBook = nil; store.tick += 1 }))
                        .sagePush()
                }
            }
        }
    }

    private func openInvite() async {
        if store.settings == nil {
            let loaded: ProviderSettings? = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.providerSettings) })
            guard let loaded else { return }
            store.settings = loaded
        }
        if store.settings != nil { store.inviting = true }
    }

    private func start(_ playerId: String) async {
        if let started = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.messagesStart, StartThreadInput(playerId: playerId)) }) {
            navigator.open(.conversation(id: started.threadId), isProvider: true)
            store.tick += 1
        }
    }
}

struct CoachProfilePrepaid: View {
    let store: CoachContextStore
    let userId: String

    var body: some View {
        if let prepaid = PlayerClientContextRules.prepaid(store.current(for: userId)) {
            VStack(alignment: .leading, spacing: 8) {
                SageHeader(prepaid.title).font(.caption.weight(.semibold)).textCase(.uppercase).accessibilityAddTraits(.isHeader)
                PrepaidRowsView(prepaid: prepaid, showUseBy: false)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 16)
            .padding(.top, 9.5)
            .accessibilityIdentifier("player.prepaid")
        }
    }
}
