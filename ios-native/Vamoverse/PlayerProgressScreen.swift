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

private let progressEmptyCopy = "Levels show here after the first lesson."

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

private enum ProgressScope: Hashable {
    case kid(String)
    case own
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
    @State private var showAll = false
    @State private var scope: ProgressScope?
    @State private var picking = false

    private var isRoot: Bool { playerId == nil }
    private var kids: [Player] { juniors ?? [] }
    private var tabs: [ProgressScope] { kids.map { .kid($0.id) } + (ownLessons ? [.own] : []) }
    private var showTabs: Bool { isRoot && session.account?.isProvider != true && !kids.isEmpty }
    private var gateTabs: Bool { isRoot && session.account?.isProvider != true && !familyLoaded }
    private var scopePid: String? {
        switch scope {
        case .kid(let id): id
        case .own: session.account?.playerId
        case nil: nil
        }
    }
    private var scopeKid: Player? {
        if case .kid(let id) = scope { return kids.first { $0.id == id } }
        return nil
    }
    private var effectivePid: String? { playerId ?? scopePid ?? session.account?.playerId }
    private var personName: String {
        if let person { return person }
        if let kid = scopeKid { return kid.displayName }
        return session.account?.displayName ?? ""
    }
    private var viewingJunior: Bool {
        if playerId != nil { return playerId != session.account?.playerId }
        return scopeKid != nil
    }
    private var progressEmpty: String {
        progressEmptyCopy
    }
    private var hasRadar: Bool { progress.map { ProgressRadar.hasAnyLevel($0.axes) } ?? false }

    var body: some View {
        EPPageScreen(title: nil, band: Color(hex: 0xF5F6F6), header: {
            HStack(spacing: 0) {
                Button { playerId == nil ? navigator.pop() : dismiss() } label: {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(EP.ink)
                        .frame(width: 42, height: 42)
                        .accessibilityHidden(true)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Back")
                .accessibilityIdentifier("progress.back")
                Spacer(minLength: 8)
                VStack(spacing: 1) {
                    Text("Progress")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(EP.ink)
                        .accessibilityIdentifier("progress.title")
                    if viewingJunior {
                        Text(personName)
                            .font(.system(size: 12))
                            .foregroundStyle(SagePaint.secondaryText)
                            .accessibilityIdentifier("progress.person")
                    }
                }
                Spacer(minLength: 8)
                Color.clear.frame(width: 42, height: 42).accessibilityHidden(true)
            }
        }) {
            ScrollView {
                if showTabs {
                    tabContent
                } else if !gateTabs {
                    ownContent
                }
            }
        }
        .task { await boot() }
        .accessibilityIdentifier("progress.screen")
        .navigationDestination(item: $selected) { row in LessonDetailScreen(sessionId: row.sessionId, playerId: row.playerId).sagePush() }
        .navigationDestination(isPresented: $showAll) { LessonHistoryListScreen(rows: history ?? [], person: personName).sagePush() }
        .sheet(isPresented: $picking) { pickSheet }
    }

    @ViewBuilder
    private var tabContent: some View {
        VStack(alignment: .leading, spacing: 12) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 12) {
                    ForEach(tabs, id: \.self) { tab in
                        Button { Task { await pick(tab, dismissSheet: false) } } label: {
                            HStack(spacing: 8) {
                                Avatar(name: tabAvatarName(tab), photoUrl: tabAvatarPhoto(tab), size: 28, selected: tab == scope)
                                Text(tabName(tab))
                                    .font(.subheadline.weight(.semibold))
                            }
                            .foregroundStyle(tab == scope ? Color.white : EP.ink)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 8)
                            .background(tab == scope ? EP.green : Color.white, in: Capsule())
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier(tabId(tab))
                    }
                }
                .padding(.horizontal, 16)
            }
            ownContent
        }
        .padding(.vertical, 12)
    }

    private func tabName(_ tab: ProgressScope) -> String {
        switch tab {
        case .kid(let id): kids.first { $0.id == id }.map { InviteOptions.firstName($0.displayName) } ?? ""
        case .own: "Me"
        }
    }

    private func tabAvatarName(_ tab: ProgressScope) -> String {
        switch tab {
        case .kid(let id): kids.first { $0.id == id }?.displayName ?? ""
        case .own: ownPlayer?.displayName ?? personName
        }
    }

    private func tabAvatarPhoto(_ tab: ProgressScope) -> String? {
        switch tab {
        case .kid(let id): kids.first { $0.id == id }?.photoUrl
        case .own: ownPlayer?.photoUrl
        }
    }

    private func tabId(_ tab: ProgressScope) -> String {
        switch tab {
        case .kid(let id): "progress.tab.\(id)"
        case .own: "progress.tab.own"
        }
    }

    private var pickSheet: some View {
        NavigationStack {
            List {
                ForEach(kids) { junior in
                    Button { Task { await pick(.kid(junior.id), dismissSheet: true) } } label: { juniorRow(junior) }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Open \(junior.displayName)'s progress")
                        .accessibilityIdentifier("progress.pick.\(junior.id)")
                }
                if ownLessons {
                    Button { Task { await pick(.own, dismissSheet: true) } } label: { ownRow }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Open my progress")
                        .accessibilityIdentifier("progress.pick.own")
                }
                Button { picking = false } label: {
                    Text("Close")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(EP.green)
                        .frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("progress.pick.close")
            }
            .navigationTitle("Progress")
            .navigationBarTitleDisplayMode(.inline)
        }
        .presentationDetents([.medium])
    }

    @ViewBuilder
    private var ownContent: some View {
        VStack(alignment: .leading, spacing: 12) {
            if hasRadar, let shown = progress {
                VStack(alignment: .leading, spacing: 8) {
                    if let line = summaryLine(shown) {
                        line
                            .multilineTextAlignment(.center)
                            .frame(maxWidth: .infinity, alignment: .center)
                            .accessibilityIdentifier("progress.summary")
                    }
                    ProgressRadarView(axes: shown.axes)
                }
                .padding(12)
                .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Color.white))
                .padding(.horizontal, 16)
            } else if loaded, let rows = history, !rows.isEmpty {
                Text("No levels yet. The coach adds them after a lesson.")
                    .font(.subheadline)
                    .foregroundStyle(SagePaint.secondaryText)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity, alignment: .center)
                    .padding(16)
                    .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Color.white))
                    .padding(.horizontal, 16)
                    .accessibilityIdentifier("progress.levelsEmpty")
            }
            if let rows = history, !rows.isEmpty {
                LessonHistorySection(rows: rows, person: personName, open: { selected = $0 }, seeAll: { showAll = true })
                    .padding(16)
                    .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Color.white))
                    .padding(.horizontal, 16)
                    .accessibilityIdentifier("progress.history")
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

    private func summaryLine(_ shown: PlayerProgress) -> Text? {
        if let strong = shown.strongest, let weak = shown.needsWork {
            return Text("Strongest: ").bold() + Text("\(strong) · ") + Text("Needs work: ").bold() + Text(weak)
        }
        guard let found = ProgressRadar.summary(axes: shown.axes),
              let strongTier = found.strong.tier,
              let weakTier = found.weak.tier else { return nil }
        return Text("Strongest: ").bold() + Text("\(found.strong.label) \(strongTier) · ") + Text("Needs work: ").bold() + Text("\(found.weak.label) \(weakTier)")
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
            if let player = ownPlayer, let line = progressSubtitle(player) { return "Me · \(line)" }
            return "Me"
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
    private func pick(_ tab: ProgressScope, dismissSheet: Bool) async {
        scope = tab
        progress = nil
        history = nil
        loaded = false
        if dismissSheet { picking = false }
        await load()
    }

    @MainActor
    private func boot() async {
        if isRoot, session.account?.isProvider != true {
            let result = await attempt { () async throws(APIError) in try await session.api.run(.listPlayers, NoInput()) }
            if case .success(let fetched) = result {
                juniors = fetched.filter(\.isJunior)
                ownPlayer = fetched.first { $0.id == session.account?.playerId }
            }
            familyLoaded = true
            if showTabs {
                ownLessons = await myPageLearnerContent(session)
                picking = true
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
        guard !Task.isCancelled, playerId != nil || (scopePid ?? session.account?.playerId) == pid else { return }
        if case .success(let fetched) = progressResult { progress = fetched }
        if case .success(let fetched) = historyResult { history = fetched }
        loaded = true
    }
}
