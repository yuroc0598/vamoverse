import SwiftUI
import VamoKit

struct PlayerProfileScreen: View {
    let userId: String
    let account: Account
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss
    @Environment(\.visitorSignUp) private var visitorSignUp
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
            if session.account == nil {
                VStack(spacing: 12) {
                    Text("Sign in to see this profile.").font(.subheadline).multilineTextAlignment(.center)
                    Button("Sign in") { visitorSignUp?.start(Resume(link: .player(userId: userId))) }
                        .buttonStyle(EPProminent())
                        .frame(minHeight: 44)
                        .accessibilityIdentifier("player.signIn")
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .padding(16)
                .accessibilityIdentifier("player.signedOut")
            } else {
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
        }
        .task(id: key) { await fetch(key) }
        .coachProfileContext(coach, userId: userId, account: account)
    }

    @ViewBuilder private func content(_ profile: PlayerProfile) -> some View {
        if let student = coach.current(for: profile.userId)?.client {
            StudentScreen(playerId: student.playerId)
                .toolbar(.hidden, for: .navigationBar)
        } else {
            PlayerProfileContent(profile: profile, account: account, coach: coach, outerDismiss: dismiss)
                .toolbar(.hidden, for: .navigationBar)
        }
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
            let profile = try await session.api.run(.getPerson, PlayerProfileInput(userId: key.userId))
            load.accept(profile, ticket: ticket, current: checkoutReadScope(session))
        } catch {
            if Task.isCancelled { return }
            session.handle(error)
            load.fail(PlayerProfileText.message(error), ticket: ticket, current: checkoutReadScope(session))
        }
    }
}

private struct PlayerProfileContent: View {
    let profile: PlayerProfile
    let account: Account
    @Bindable var coach: CoachContextStore
    let outerDismiss: DismissAction
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var follow: DirectFollowState?
    @State private var familyInvite = false

    init(profile: PlayerProfile, account: Account, coach: CoachContextStore, outerDismiss: DismissAction) {
        self.profile = profile
        self.account = account
        self.coach = coach
        self.outerDismiss = outerDismiss
        _follow = State(initialValue: profile.follow)
    }

    private var isSelf: Bool { profile.userId == account.userId }
    private var pair: FollowPair { FollowPair(follow) }
    private var stateOnTop: Bool { pair == .following || pair == .connected }

    private var counts: PersonFollowCounts? {
        guard let base = profile.followCounts else { return nil }
        let was = profile.follow?.following == true ? 1 : 0
        let now = follow?.following == true ? 1 : 0
        return PersonFollowCounts(following: max(0, base.following + now - was), followers: max(0, base.followers + now - was))
    }

    private var chips: [String] {
        [profile.roleLabel, profile.ratingText, profile.city].compactMap { $0 }.filter { !$0.isEmpty }
    }

    var body: some View {
        GeometryReader { proxy in
            ScrollView {
                VStack(spacing: 0) {
                    hero
                    PersonSheet(minHeight: proxy.size.height) {
                        VStack(alignment: .leading, spacing: 12) {
                            if let about = AboutMe.shown(profile.aboutMe) {
                                Text(about).font(.subheadline)
                                    .accessibilityIdentifier("player.aboutMe")
                            }
                            if !isSelf {
                                CoachProfileActions(store: coach, userId: profile.userId)
                            }
                            if !isSelf, let players = profile.invite?.players, !players.isEmpty {
                                Button("Invite to a session") { familyInvite = true }
                                    .buttonStyle(EPButtonStyle(role: .primary))
                                    .frame(maxWidth: .infinity)
                                    .accessibilityIdentifier("player.inviteFamily")
                            }
                            CoachProfilePrepaid(store: coach, userId: profile.userId)
                        }
                    }
                }
            }
            .safeAreaInset(edge: .top, spacing: 0) { topBar }
            .epSwipeBack()
        }
        .background(LinearGradient(colors: [MeProfileLook.topGreen, MeProfileLook.bottomGreen], startPoint: .top, endPoint: .bottom).ignoresSafeArea())
        .toolbar(.hidden, for: .navigationBar)
        .sheet(isPresented: $familyInvite) { ParentInviteSheet(userId: profile.userId) }
    }

    private var topBar: some View {
        PersonBar(dismiss: outerDismiss, backId: "player.back") {
            if !isSelf && stateOnTop {
                PairFollowButton(follow: $follow, userId: profile.userId, name: profile.name, blocked: PairBlocked(profile.blocked).isBlocked, onGreen: true, compact: true, identifier: "player.followState")
            }
        }
    }

    private var hero: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 14) {
                Avatar(name: profile.name, photoUrl: profile.photoUrl, size: 84, light: true)
                    .accessibilityIdentifier("player.photo")
                VStack(alignment: .leading, spacing: 2) {
                    Text(profile.name).font(.system(size: 24, weight: .semibold)).foregroundStyle(Color.white)
                        .accessibilityIdentifier("player.name")
                    if !profile.username.isEmpty {
                        Text("@\(profile.username)").font(.subheadline).foregroundStyle(Color.white.opacity(0.85))
                            .accessibilityIdentifier("player.handle")
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("player.profile")
            FollowCountsLine(counts: counts)
            PersonChips(chips: chips)
            if !isSelf {
                HStack(spacing: 12) {
                    if !stateOnTop {
                        PairFollowButton(follow: $follow, userId: profile.userId, name: profile.name, blocked: PairBlocked(profile.blocked).isBlocked, onGreen: true, identifier: "player.follow")
                    }
                    Button { Task { await message() } } label: {
                        Text("Message")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(stateOnTop ? EP.ink : Color.white)
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .background(stateOnTop ? Color.white : Color.white.opacity(0.15), in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("player.message")
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, 8)
        .padding(.bottom, 20)
    }

    private func message() async {
        if let started = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.startThread, StartThreadInput(userId: profile.userId)) }) {
            navigator.open(.conversation(id: started.threadId), isProvider: session.account?.isProvider ?? false)
        }
    }
}
