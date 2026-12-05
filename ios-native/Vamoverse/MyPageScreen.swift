import SwiftUI
import VamoKit

@MainActor
private func startCoachingKey(_ session: SessionStore, visit: Int) -> StartCoachingKey? {
    guard let account = session.account else { return nil }
    return StartCoachingGate.key(userId: account.userId, generation: session.signInGeneration, confirmedGeneration: session.confirmedGeneration,
                                 onboarded: account.onboarded, next: account.next, choosingPassword: session.choosingPassword,
                                 adultConfirmed: account.adultConfirmed, isProvider: account.isProvider, visit: visit, dataVersion: session.dataVersion)
}

struct MyPageScreen: View {
    let store: MeSnapshotStore
    @Environment(SessionStore.self) private var session
    @State private var confirmed: StartCoachingKey?
    @State private var visits = 0
    @State private var openingSetup: StartCoachingKey?

    private var currentKey: StartCoachingKey? { startCoachingKey(session, visit: visits) }

    var body: some View {
        let key = currentKey
        return Group {
            if let data = store.visible(for: meScope(session)) {
                content(data)
            } else {
                Color.clear
            }
        }
        .navigationTitle("My page")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            confirmed = nil
            visits += 1
        }
        .task(id: key) { await confirm(key) }
        .navigationDestination(item: $openingSetup) { intended in
            if intended == currentKey, confirmed == intended, let account = session.account {
                BusinessScreen(account: account, welcome: true)
            } else {
                Color.clear.onAppear { if openingSetup == intended { openingSetup = nil } }
            }
        }
    }

    private func content(_ data: MeScreen.Data) -> some View {
        let rating = MyPage.ownRating(MeLayout(data.page).profile?.detail)
        return List {
            Section {
                HStack(spacing: 14) {
                    MePortrait(name: data.details.displayName, photoUrl: data.details.photoUrl)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(data.details.displayName).meNameFont().foregroundStyle(CalendarInkStyle())
                        Text("@\(data.details.username)").font(.subheadline).foregroundStyle(CalendarMutedStyle())
                        if let rating { Text(rating).font(.subheadline).foregroundStyle(CalendarMutedStyle()) }
                    }
                    Spacer(minLength: 0)
                }
                .frame(minHeight: 44)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("mypage.header")
                NavigationLink(value: AppLink.account) { HubLabel(title: "Edit", symbol: "square.and.pencil") }
                    .accessibilityIdentifier("mypage.edit")
            }
            if let key = currentKey, confirmed == key {
                Section {
                    Button { openSetup(key) } label: {
                        HStack {
                            HubLabel(title: "Start coaching", symbol: "paperplane", neutralTitle: true)
                            Spacer(minLength: 0)
                            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary).accessibilityHidden(true)
                        }
                        .contentShape(Rectangle())
                    }
                    .accessibilityIdentifier("mypage.startCoaching")
                }
            }
        }
        .meListStyle()
    }

    @MainActor
    private func openSetup(_ key: StartCoachingKey) {
        guard key == currentKey, confirmed == key else {
            confirmed = nil
            return
        }
        openingSetup = true
    }

    @MainActor
    private func confirm(_ key: StartCoachingKey?) async {
        guard !Task.isCancelled, key == currentKey else { return }
        confirmed = nil
        guard let key else { return }
        let data = try? await store.load(session)
        guard !Task.isCancelled, StartCoachingGate.accepts(started: key, current: currentKey, page: data?.page) else { return }
        confirmed = key
    }
}
