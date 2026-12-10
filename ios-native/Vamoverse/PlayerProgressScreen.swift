import SwiftUI
import VamoKit

@MainActor
func myPageLearnerContent(_ session: SessionStore) async -> Bool {
    guard let pid = session.account?.playerId else { return false }
    async let fetchedProgress = attempt { () async throws(APIError) in try await session.api.run(.progressGet, ProgressInput(playerId: pid)) }
    async let fetchedHistory = attempt { () async throws(APIError) in try await session.api.run(.lessonsHistory, LessonsHistoryInput(playerId: pid)) }
    let progressResult = await fetchedProgress
    let historyResult = await fetchedHistory
    guard !Task.isCancelled, session.account?.playerId == pid else { return false }
    if case .success(let fetched) = progressResult, ProgressRadar.hasAnyLevel(fetched.axes) { return true }
    if case .success(let fetched) = historyResult, !fetched.history.isEmpty { return true }
    return false
}

struct PlayerProgressScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @State private var progress: PlayerProgress?
    @State private var history: [LessonHistoryRow]?
    @State private var selected: LessonHistoryRow?
    @State private var showAll = false

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: "Progress", back: { navigator.pop() }, avatar: AnyView(Avatar(name: session.account?.displayName ?? "Progress", photoUrl: session.account?.photoUrl, size: 26)))
        }) {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if let axes = progress?.axes, ProgressRadar.hasAnyLevel(axes) {
                        ProgressRadarView(axes: axes)
                            .padding(.horizontal, 16)
                    }
                    if let rows = history, !rows.isEmpty {
                        LessonHistorySection(rows: rows, person: session.account?.displayName ?? "", open: { selected = $0 }, seeAll: { showAll = true })
                            .padding(.horizontal, 18)
                    }
                }
                .padding(.vertical, 12)
            }
        }
        .task { await load() }
        .accessibilityIdentifier("progress.screen")
        .navigationDestination(item: $selected) { row in LessonDetailScreen(sessionId: row.sessionId, playerId: row.playerId).sagePush() }
        .navigationDestination(isPresented: $showAll) { LessonHistoryListScreen(rows: history ?? [], person: session.account?.displayName ?? "").sagePush() }
    }

    @MainActor
    private func load() async {
        guard let pid = session.account?.playerId else { return }
        async let fetchedProgress = attempt { () async throws(APIError) in try await session.api.run(.progressGet, ProgressInput(playerId: pid)) }
        async let fetchedHistory = attempt { () async throws(APIError) in try await session.api.run(.lessonsHistory, LessonsHistoryInput(playerId: pid)) }
        let progressResult = await fetchedProgress
        let historyResult = await fetchedHistory
        guard !Task.isCancelled, session.account?.playerId == pid else { return }
        if case .success(let fetched) = progressResult { progress = fetched }
        if case .success(let fetched) = historyResult { history = fetched.history }
    }
}
