import SwiftUI
import VamoKit

struct MyPageScreen: View {
    let store: MeSnapshotStore
    @Environment(SessionStore.self) private var session
    @State private var eligibleFor: String?
    @State private var visits = 0

    private struct Check: Hashable {
        let scope: String?
        let visit: Int
    }

    var body: some View {
        Group {
            if let data = store.visible(for: meScope(session)) {
                content(data)
            } else {
                Color.clear
            }
        }
        .navigationTitle("My page")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            eligibleFor = nil
            visits += 1
        }
        .task(id: Check(scope: meScope(session), visit: visits)) { await confirm() }
    }

    private func content(_ data: MeScreen.Data) -> some View {
        let scope = meScope(session)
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
            if scope != nil, eligibleFor == scope {
                Section {
                    NavigationLink(value: AppLink.business(welcome: true)) { HubLabel(title: "Start coaching", symbol: "paperplane") }
                        .accessibilityIdentifier("mypage.startCoaching")
                }
            }
        }
        .meListStyle()
    }

    @MainActor
    private func confirm() async {
        let scope = meScope(session)
        guard scope != nil, let account = session.account else {
            eligibleFor = nil
            return
        }
        let page = try? await session.api.run(.meGet)
        guard !Task.isCancelled, scope == meScope(session) else { return }
        eligibleFor = MyPage.startCoachingEligible(isProvider: account.isProvider, adultConfirmed: account.adultConfirmed, page: page) ? scope : nil
        await store.refresh(session)
    }
}
