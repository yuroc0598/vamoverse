import SwiftUI
import VamoKit

@MainActor
func myPageLearnerContent(_ session: SessionStore) async -> Bool {
    guard let pid = session.account?.playerId else { return false }
    async let fetchedProgress = attempt { () async throws(APIError) in try await session.api.run(.getProgress, ProgressInput(playerId: pid)) }
    async let fetchedHistory: Result<[LessonHistoryRow], APIError> = attempt { () async throws(APIError) in try await session.api.allPages(.listLessons, LessonsHistoryInput(playerId: pid)) }
    let progressResult = await fetchedProgress
    let historyResult = await fetchedHistory
    guard !Task.isCancelled, session.account?.playerId == pid else { return false }
    if case .success(let fetched) = progressResult, ProgressRadar.hasAnyLevel(fetched.axes) { return true }
    if case .success(let fetched) = historyResult, !fetched.isEmpty { return true }
    return false
}

private let progressEmptyCopy = "Your skill radar and lesson history will appear here after your first lesson."

private func progressAgeLine(_ player: Player) -> String? {
    guard let text = player.birthDate, let date = dateFromCalendarString(text) else { return nil }
    guard let years = Calendar.current.dateComponents([.year], from: date, to: Date()).year, years >= 0 else { return nil }
    return "Age \(years)"
}

private func progressSubtitle(_ junior: Player) -> String? {
    var parts: [String] = []
    if let age = progressAgeLine(junior) { parts.append(age) }
    if let level = levelLine(junior) { parts.append(level) }
    return parts.isEmpty ? nil : parts.joined(separator: " · ")
}

struct PlayerProgressScreen: View {
    var playerId: String? = nil
    var person: String? = nil
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(\.dismiss) private var dismiss
    @State private var progress: PlayerProgress?
    @State private var history: [LessonHistoryRow]?
    @State private var juniors: [Player]?
    @State private var ownPlayer: Player?
    @State private var familyLoaded = false
    @State private var ownLessons = false
    @State private var loaded = false
    @State private var selected: LessonHistoryRow?
    @State private var selectedJunior: Player?
    @State private var showingOwn = false
    @State private var showAll = false

    private var effectivePid: String? { playerId ?? session.account?.playerId }
    private var personName: String { person ?? session.account?.displayName ?? "" }
    private var viewingJunior: Bool { playerId != nil && playerId != session.account?.playerId }
    private var progressTitle: String {
        guard viewingJunior else { return "Progress" }
        let first = InviteOptions.firstName(personName)
        return first.isEmpty ? "Progress" : "\(first)'s Progress"
    }
    private var progressEmpty: String {
        guard viewingJunior else { return progressEmptyCopy }
        let first = InviteOptions.firstName(personName)
        guard !first.isEmpty else { return progressEmptyCopy }
        return "\(first)'s skill radar and lesson history will appear here after their first lesson."
    }
    private var showFamily: Bool {
        playerId == nil && session.account?.isProvider != true && !(juniors ?? []).isEmpty
    }
    private var gateOwn: Bool { playerId == nil && session.account?.isProvider != true && !familyLoaded }
    private var hasRadar: Bool { progress.map { ProgressRadar.hasAnyLevel($0.axes) } ?? false }

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: progressTitle, back: { playerId == nil ? navigator.pop() : dismiss() })
        }) {
            ScrollView {
                if showFamily {
                    familyContent
                } else if !gateOwn {
                    ownContent
                }
            }
        }
        .task { await boot() }
        .accessibilityIdentifier("progress.screen")
        .navigationDestination(item: $selected) { row in LessonDetailScreen(sessionId: row.sessionId, playerId: row.playerId).sagePush() }
        .navigationDestination(isPresented: $showAll) { LessonHistoryListScreen(rows: history ?? [], person: personName).sagePush() }
        .navigationDestination(item: $selectedJunior) { junior in PlayerProgressScreen(playerId: junior.id, person: junior.displayName).sagePush() }
        .navigationDestination(isPresented: $showingOwn) { PlayerProgressScreen(playerId: session.account?.playerId ?? "", person: session.account?.displayName).sagePush() }
    }

    @ViewBuilder
    private var ownContent: some View {
        VStack(alignment: .leading, spacing: 12) {
            if hasRadar, let axes = progress?.axes {
                ProgressRadarView(axes: axes)
                    .padding(.horizontal, 16)
            }
            if let rows = history, !rows.isEmpty {
                LessonHistorySection(rows: rows, person: personName, open: { selected = $0 }, seeAll: { showAll = true })
                    .padding(.horizontal, 18)
            }
            if loaded, !hasRadar, (history ?? []).isEmpty {
                Text(progressEmpty)
                    .font(.subheadline)
                    .foregroundStyle(SagePaint.secondaryText)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity, alignment: .center)
                    .padding(.horizontal, 32)
                    .padding(.vertical, 48)
                    .accessibilityIdentifier("progress.empty")
            }
        }
        .padding(.vertical, 12)
    }

    private var familyContent: some View {
        let kids = juniors ?? []
        return VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(kids.enumerated()), id: \.element.id) { index, junior in
                Button { selectedJunior = junior } label: { juniorRow(junior) }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Open \(junior.displayName)'s progress")
                    .accessibilityIdentifier("progress.kid.\(junior.id)")
                if index < kids.count - 1 || ownLessons {
                    EPCardDivider().padding(.horizontal, 16)
                }
            }
            if ownLessons {
                Button { showingOwn = true } label: { ownRow }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Open your progress")
                    .accessibilityIdentifier("progress.own")
            }
        }
        .padding(.vertical, 12)
    }

    private func juniorRow(_ junior: Player) -> some View {
        HStack(spacing: 12) {
            Avatar(name: junior.displayName, photoUrl: junior.photoUrl, size: 36)
            VStack(alignment: .leading, spacing: 2) {
                Text(junior.displayName).foregroundStyle(.primary)
                if let line = progressSubtitle(junior) { Text(line).font(.caption).foregroundStyle(SagePaint.secondaryText) }
            }
            Spacer()
            Image(systemName: "chevron.right").font(.caption).foregroundStyle(SagePaint.secondaryText)
        }
        .frame(minHeight: 44)
        .contentShape(Rectangle())
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
    }

    private var ownRow: some View {
        let subtitle: String = {
            if let player = ownPlayer, let line = progressSubtitle(player) { return "You · \(line)" }
            return "You"
        }()
        return HStack(spacing: 12) {
            Avatar(name: personName, photoUrl: nil, size: 36)
            VStack(alignment: .leading, spacing: 2) {
                Text(personName).foregroundStyle(.primary)
                Text(subtitle).font(.caption).foregroundStyle(SagePaint.secondaryText)
            }
            Spacer()
            Image(systemName: "chevron.right").font(.caption).foregroundStyle(SagePaint.secondaryText)
        }
        .frame(minHeight: 44)
        .contentShape(Rectangle())
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
    }

    @MainActor
    private func boot() async {
        if playerId == nil, session.account?.isProvider != true {
            let result = await attempt { () async throws(APIError) in try await session.api.run(.listPlayers, NoInput()) }
            if case .success(let fetched) = result {
                juniors = fetched.filter(\.isJunior)
                ownPlayer = fetched.first { $0.id == session.account?.playerId }
            }
            familyLoaded = true
            if showFamily {
                ownLessons = await myPageLearnerContent(session)
                return
            }
        } else {
            familyLoaded = true
        }
        await load()
    }

    @MainActor
    private func load() async {
        guard let pid = effectivePid else { loaded = true; return }
        async let fetchedProgress = attempt { () async throws(APIError) in try await session.api.run(.getProgress, ProgressInput(playerId: pid)) }
        async let fetchedHistory: Result<[LessonHistoryRow], APIError> = attempt { () async throws(APIError) in try await session.api.allPages(.listLessons, LessonsHistoryInput(playerId: pid)) }
        let progressResult = await fetchedProgress
        let historyResult = await fetchedHistory
        guard !Task.isCancelled, playerId != nil || session.account?.playerId == pid else { return }
        if case .success(let fetched) = progressResult { progress = fetched }
        if case .success(let fetched) = historyResult { history = fetched }
        loaded = true
    }
}
