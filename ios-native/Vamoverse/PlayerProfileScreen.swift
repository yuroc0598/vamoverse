import SwiftUI
import VamoKit

struct PlayerProfileScreen: View {
    let userId: String
    let account: Account
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var load = FindLoad<PlayerProfile>()
    @State private var coach = CoachContextStore()
    @State private var tick = 0

    private struct LoadKey: Equatable {
        let userId: String
        let scope: ReadScope
        let tick: Int
    }

    var body: some View {
        let key = LoadKey(userId: userId, scope: checkoutReadScope(session), tick: tick)
        Group {
            switch load.phase(for: key.scope) {
            case .loading:
                ProgressView()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .accessibilityLabel("Loading")
                    .accessibilityIdentifier("player.loading")
            case .failed(let message):
                failed(message)
            case .loaded(let profile):
                if let slug = profile.providerSlug {
                    ProviderScreen(slug: slug, invite: nil, account: account)
                } else {
                    content(profile)
                }
            }
        }
        .task(id: key) { await fetch(key) }
        .coachProfileContext(coach, userId: userId, account: account)
    }

    private func content(_ profile: PlayerProfile) -> some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: "Profile", back: { dismiss() })
        }) {
        ScrollView {
            HStack(alignment: .center, spacing: 16) {
                Avatar(name: profile.name, photoUrl: profile.photoUrl, size: 58).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(profile.name).font(.title3.weight(.bold)).accessibilityIdentifier("player.name")
                    if !profile.username.isEmpty {
                        Text("@\(profile.username)").font(.subheadline).foregroundStyle(CalendarMutedStyle()).accessibilityIdentifier("player.handle")
                    }
                    Text([profile.city, profile.ratingText, profile.roleLabel].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")).font(.subheadline).foregroundStyle(CalendarMutedStyle()).accessibilityIdentifier("player.line")
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(16)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("player.profile")
            if profile.userId != account.userId {
                CoachProfileActions(store: coach, userId: userId)
                ProfileConnectButton(profile: profile, clientKnown: coach.current(for: userId)?.client != nil, reloaded: { tick += 1 })
            }
            if let about = AboutMe.shown(profile.aboutMe) {
                Text(about).font(.subheadline)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 16)
                    .padding(.top, 10)
                    .accessibilityIdentifier("player.aboutMe")
            } else {
                Text("No intro yet").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 16)
                    .padding(.top, 10)
                    .accessibilityIdentifier("player.noIntro")
            }
            CoachProfilePrepaid(store: coach, userId: userId)
        }
        }
        .toolbar(.hidden, for: .navigationBar)
    }

    private func firstName(_ name: String) -> String {
        name.split(separator: " ").first.map(String.init) ?? name
    }

    private func failed(_ message: String) -> some View {
        VStack(spacing: 12) {
            Text(message).font(.subheadline).multilineTextAlignment(.center)
            if message != PlayerProfileText.unavailable {
                Button("Try again") { Task { await fetch(LoadKey(userId: userId, scope: checkoutReadScope(session), tick: tick)) } }.buttonStyle(.bordered).frame(minHeight: 44)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .padding(16)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(message == PlayerProfileText.unavailable ? "player.unavailable" : "player.error")
    }

    private func fetch(_ key: LoadKey) async {
        guard FindBoundary.mayDispatch(ticket: key.scope, current: checkoutReadScope(session), signedIn: session.account != nil) else { return }
        let ticket = load.begin(scope: key.scope)
        do throws(APIError) {
            let profile = try await session.api.run(.playersProfile, PlayerProfileInput(userId: key.userId))
            load.accept(profile, ticket: ticket, current: checkoutReadScope(session))
        } catch {
            if Task.isCancelled { return }
            session.handle(error)
            load.fail(PlayerProfileText.message(error), ticket: ticket, current: checkoutReadScope(session))
        }
    }
}

private struct ProfileConnectButton: View {
    let profile: PlayerProfile
    let clientKnown: Bool
    let reloaded: () -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(Toasts.self) private var toasts
    @State private var sent = false
    @State private var sheet = false
    @State private var note = ""
    @State private var requests: ConnectionRequests?
    @State private var requestsLoaded = false
    @State private var requestsFailed = false
    @State private var retry = 0

    private struct RequestsKey: Equatable {
        let userId: String
        let connection: String?
        let retry: Int
    }

    private var first: String { profile.name.split(separator: " ").first.map(String.init) ?? profile.name }

    var body: some View {
        Group {
            if profile.connection == nil && !sent {
                Button { sheet = true } label: { Text("Add").frame(maxWidth: .infinity, minHeight: 44) }
                    .buttonStyle(EPButtonStyle(role: .secondary))
                    .accessibilityIdentifier("player.add")
            } else if profile.connection == "sent" || sent {
                Button { toasts.success("Waiting for \(first) to accept.") } label: { Text("Requested").frame(maxWidth: .infinity, minHeight: 44) }
                    .buttonStyle(EPButtonStyle(role: .secondary))
                    .accessibilityIdentifier("player.requested")
            } else if profile.connection == "connected" && !clientKnown {
                Button { Task { await message() } } label: { Text("Message").frame(maxWidth: .infinity, minHeight: 44) }
                    .buttonStyle(EPButtonStyle(role: .secondary))
                    .accessibilityIdentifier("player.message")
            } else if profile.connection == "received" {
                if let requestId = requests?.incoming.first(where: { $0.person.userId == profile.userId })?.requestId {
                    HStack(spacing: 8) {
                        Button { Task { await answer(requestId, accept: true) } } label: { Text(RequestsCopy.accept).frame(maxWidth: .infinity, minHeight: 44) }
                            .buttonStyle(EPButtonStyle(role: .primary))
                            .accessibilityIdentifier("player.accept")
                        Button { Task { await answer(requestId, accept: false) } } label: { Text(RequestsCopy.decline).frame(maxWidth: .infinity, minHeight: 44) }
                            .buttonStyle(EPButtonStyle(role: .secondary))
                            .accessibilityIdentifier("player.decline")
                    }
                } else if requestsFailed {
                    VStack(spacing: 8) {
                        Text("Couldn’t load the request.").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        Button { retry += 1 } label: { Text("Try again").frame(maxWidth: .infinity, minHeight: 44) }
                            .buttonStyle(EPButtonStyle(role: .secondary))
                            .accessibilityIdentifier("player.retryRequest")
                    }
                } else if requestsLoaded {
                    Text(RequestsCopy.gone).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .accessibilityIdentifier("player.requestGone")
                } else {
                    ProgressView()
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .accessibilityIdentifier("player.requestLoading")
                }
            }
        }
        .padding(.horizontal, 16)
        .task(id: RequestsKey(userId: profile.userId, connection: profile.connection, retry: retry)) {
            if profile.connection == "received" {
                do throws(APIError) {
                    requests = try await session.api.run(.connectionsRequests, NoInput())
                } catch {
                    if Task.isCancelled { return }
                    session.handle(error)
                    toasts.error(error)
                    requestsFailed = true
                }
                requestsLoaded = true
            }
        }
        .sheet(isPresented: $sheet) {
            VStack(spacing: 0) {
                EPModalTitleBand(title: "Add \(first)")
                MultilineField(label: "Note (optional)", placeholder: "Note (optional)", text: $note)
                    .padding(.horizontal, 16)
                    .padding(.top, 12)
                    .accessibilityIdentifier("player.addNote")
                Button { Task { await send() } } label: { Text("Send request").frame(maxWidth: .infinity, minHeight: 44) }
                    .buttonStyle(EPButtonStyle(role: .primary))
                    .padding(16)
                    .accessibilityIdentifier("player.sendRequest")
            }
            .epSheetPresentation(height: 370)
        }
    }

    private func send() async {
        let trimmed = String(note.trimmingCharacters(in: .whitespacesAndNewlines).prefix(200))
        guard await perform(session, toasts, { () async throws(APIError) in
            try await session.api.run(.connectionsRequest, ConnectionSendInput(userId: profile.userId, note: trimmed.isEmpty ? nil : trimmed))
        }) != nil else { return }
        sheet = false
        sent = true
        toasts.success("Request sent. You’ll be connected when \(first) accepts.")
    }

    private func message() async {
        if let started = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.messagesStart, StartThreadInput(userId: profile.userId)) }) {
            navigator.open(.conversation(id: started.threadId), isProvider: session.account?.isProvider ?? false)
        }
    }

    private func answer(_ requestId: String, accept: Bool) async {
        if accept {
            if let started = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.connectionsAccept, ConnectionRequestInput(requestId: requestId)) }) {
                toasts.success(RequestsCopy.connected(profile.name))
                navigator.open(.conversation(id: started.threadId), isProvider: session.account?.isProvider ?? false)
            } else { return }
        } else {
            guard await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.connectionsDecline, ConnectionRequestInput(requestId: requestId)) }) != nil else { return }
        }
        reloaded()
    }
}
