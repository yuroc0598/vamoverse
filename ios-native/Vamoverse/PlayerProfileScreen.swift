import SwiftUI
import VamoKit

struct PlayerProfileScreen: View {
    let userId: String
    let account: Account
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var load = FindLoad<PlayerProfile>()
    @State private var coach = CoachContextStore()

    private struct LoadKey: Equatable {
        let userId: String
        let scope: ReadScope
    }

    var body: some View {
        let key = LoadKey(userId: userId, scope: checkoutReadScope(session))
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
            CoachProfileActions(store: coach, userId: userId)
            if let about = AboutMe.shown(profile.aboutMe) {
                Text(about).font(.subheadline)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 16)
                    .padding(.top, 12.5)
                    .accessibilityIdentifier("player.aboutMe")
            }
            CoachProfilePrepaid(store: coach, userId: userId)
        }
        }
        .toolbar(.hidden, for: .navigationBar)
    }

    private func failed(_ message: String) -> some View {
        VStack(spacing: 12) {
            Text(message).font(.subheadline).multilineTextAlignment(.center)
            if message != PlayerProfileText.unavailable {
                Button("Try again") { Task { await fetch(LoadKey(userId: userId, scope: checkoutReadScope(session))) } }.buttonStyle(.bordered).frame(minHeight: 44)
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
