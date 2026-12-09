import SwiftUI
import VamoKit

@MainActor
private func startCoachingKey(_ session: SessionStore, visit: Int) -> StartCoachingKey? {
    guard let account = session.account else { return nil }
    return StartCoachingGate.key(userId: account.userId, generation: session.signInGeneration, confirmedGeneration: session.confirmedGeneration,
                                 onboarded: account.onboarded, next: account.next, choosingPassword: session.choosingPassword,
                                 adultConfirmed: account.adultConfirmed, isProvider: account.isProvider, visit: visit, dataVersion: session.dataVersion)
}

private struct MyPageEditLabel: View {
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let accent: Color = scheme == .light ? CalendarPalette.accent : Color.accentColor
        let shape = RoundedRectangle(cornerRadius: AppActionStyle.cornerRadius, style: .continuous)
        Text("Edit")
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(accent)
            .padding(.horizontal, 14)
            .frame(maxWidth: .infinity, minHeight: AppActionStyle.minimumSize)
            .background(scheme == .light ? Color.white : Color.clear, in: shape)
            .overlay { shape.strokeBorder(accent, lineWidth: 1) }
            .contentShape(shape)
    }
}

struct MyPageScreen: View {
    let store: MeSnapshotStore
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(\.colorScheme) private var scheme
    @State private var verdict: MyPageVerdict?
    @State private var visits = 0
    @State private var openingSetup: StartCoachingKey?
    @State private var hasLearner = false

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
            verdict = nil
            visits += 1
        }
        .task(id: key) { await confirm(key) }
        .task { hasLearner = await myPageLearnerContent(session) }
        .navigationDestination(item: $openingSetup) { intended in
            if intended == currentKey, verdict?.key == intended, verdict?.startCoaching == true, let account = session.account {
                BusinessScreen(account: account, welcome: true).sagePush()
            } else {
                Color.clear.onAppear { if openingSetup == intended { openingSetup = nil } }
            }
        }
    }

    private func content(_ data: MeScreen.Data) -> some View {
        let rating = MyPage.ownRating(MeLayout(data.page).profile?.detail)
        let current = currentKey
        let fresh = verdict.flatMap { $0.key == current ? $0 : nil }
        return ScrollView {
            VStack(spacing: 12) {
                HStack(spacing: 14) {
                    MePortrait(name: data.details.displayName, photoUrl: data.details.photoUrl, circular: true)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(data.details.displayName).meNameFont().foregroundStyle(CalendarInkStyle())
                        Text("@\(data.details.username)").font(.subheadline).foregroundStyle(CalendarMutedStyle())
                        if let role = fresh?.role { Text(role.rawValue).font(.subheadline).foregroundStyle(CalendarMutedStyle()) }
                        if let rating { Text(rating).font(.subheadline).foregroundStyle(CalendarMutedStyle()) }
                    }
                    Spacer(minLength: 0)
                }
                .padding(14)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(scheme == .light ? Color(.systemBackground) : Color(.secondarySystemBackground)))
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(CalendarPalette.line, lineWidth: 1))
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("mypage.header")
                NavigationLink(value: AppLink.account) { MyPageEditLabel() }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("mypage.edit")
                if hasLearner {
                    Button { navigator.open(.myProgress, isProvider: session.account?.isProvider ?? false) } label: {
                        Text("Progress")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Color.accentColor)
                            .padding(.horizontal, 14)
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .background(Color(.systemBackground), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                            .overlay { RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Color.accentColor, lineWidth: 1) }
                    }
                    .accessibilityIdentifier("mypage.progress")
                }
                if let key = current, fresh?.key == key, fresh?.startCoaching == true {
                    Button { openSetup(key) } label: { Text("Start coaching").frame(maxWidth: .infinity) }
                        .buttonStyle(AppActionStyle(role: .secondary))
                        .accessibilityIdentifier("mypage.startCoaching")
                }
            }
            .padding(16)
        }
        .background(scheme == .light ? CalendarPalette.quiet : Color.clear)
    }

    @MainActor
    private func openSetup(_ key: StartCoachingKey) {
        guard key == currentKey, verdict?.key == key, verdict?.startCoaching == true else {
            verdict = nil
            return
        }
        openingSetup = key
    }

    @MainActor
    private func confirm(_ key: StartCoachingKey?) async {
        guard !Task.isCancelled, key == currentKey else { return }
        verdict = nil
        guard let key else { return }
        let data = try? await store.load(session)
        guard !Task.isCancelled, let accepted = StartCoachingGate.verdict(started: key, current: currentKey, page: data?.page) else { return }
        verdict = accepted
    }
}

