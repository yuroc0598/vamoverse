import SwiftUI
import VamoKit

struct FollowScreen: View {
    let startTab: String
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(Toasts.self) private var toasts
    @State private var tab: String
    @State private var following: [FollowedPerson] = []
    @State private var followers: [FollowedPerson] = []
    @State private var connected: [FollowedPerson] = []
    @State private var loaded = false
    @State private var failed = false
    @State private var search = ""
    @State private var seenMarked = false

    init(startTab: String) {
        self.startTab = startTab
        _tab = State(initialValue: ["following", "followers", "connected"].contains(startTab) ? startTab : "followers")
    }

    private var tabs: [String] { ["following", "followers", "connected"] }

    private func title(_ tab: String) -> String {
        switch tab {
        case "following": "Following"
        case "followers": "Followers"
        default: "Connected"
        }
    }

    private func rows(_ tab: String) -> [FollowedPerson] {
        switch tab {
        case "following": following
        case "followers": followers
        default: connected
        }
    }

    private func empty(_ tab: String) -> String {
        switch tab {
        case "following": "Not following anyone yet."
        case "followers": "No followers yet."
        default: "No connections yet."
        }
    }

    private var shown: [FollowedPerson] {
        let list = rows(tab)
        let q = search.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return list }
        return list.filter { $0.name.localizedCaseInsensitiveContains(q) || ($0.username ?? "").localizedCaseInsensitiveContains(q) }
    }

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: title(tab), back: { navigator.pop() })
        }) {
            VStack(spacing: 0) {
                HStack(spacing: 0) {
                    ForEach(tabs, id: \.self) { key in
                        Button { tab = key } label: {
                            VStack(spacing: 4) {
                                Text("\(title(key)) \(rows(key).count)")
                                    .font(.subheadline.weight(tab == key ? .semibold : .regular))
                                    .foregroundStyle(tab == key ? EP.ink : SagePaint.secondaryText)
                                Rectangle()
                                    .fill(tab == key ? EP.green : Color.clear)
                                    .frame(height: 2)
                            }
                            .frame(maxWidth: .infinity, minHeight: 44)
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("follow.tab.\(key)")
                    }
                }
                .padding(.horizontal, 16)
                if rows(tab).count >= 11 {
                    TextField("Search", text: $search)
                        .textFieldStyle(.roundedBorder)
                        .padding(.horizontal, 16)
                        .padding(.top, 8)
                        .accessibilityIdentifier("follow.search")
                }
                if loaded {
                    if tab == "connected" && !shown.isEmpty {
                        Text("You follow each other.")
                            .font(.subheadline)
                            .foregroundStyle(SagePaint.secondaryText)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.horizontal, 16)
                            .padding(.top, 12)
                            .accessibilityIdentifier("follow.connectedNote")
                    }
                    if shown.isEmpty {
                        Text(search.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? empty(tab) : "No matches.")
                            .font(.subheadline)
                            .foregroundStyle(SagePaint.secondaryText)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 48)
                            .accessibilityIdentifier("follow.empty.\(tab)")
                    } else {
                        ScrollView {
                            VStack(spacing: 0) {
                                ForEach(Array(shown.enumerated()), id: \.element.id) { index, person in
                                    if index > 0 { EPCardDivider().padding(.horizontal, 16) }
                                    FollowRow(person: person)
                                }
                            }
                            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Color.white))
                            .padding(.horizontal, 16)
                            .padding(.top, 12)
                        }
                    }
                } else if failed {
                    Text("Couldn’t load the list.")
                        .font(.subheadline)
                        .foregroundStyle(SagePaint.secondaryText)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 48)
                        .accessibilityIdentifier("follow.failed")
                } else {
                    ProgressView()
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 48)
                        .accessibilityIdentifier("follow.loading")
                }
            }
        }
        .task { await load() }
        .onChange(of: tab) { _, next in
            search = ""
            if next == "followers" { Task { await markSeen() } }
        }
        .accessibilityIdentifier("follow.screen")
    }

    private func load() async {
        do throws(APIError) {
            async let ing = attempt { () async throws(APIError) in try await session.api.allPages(.listFollowing, FollowListInput()) as [FollowedPerson] }
            async let ers = attempt { () async throws(APIError) in try await session.api.allPages(.listFollowers, FollowListInput()) as [FollowedPerson] }
            async let con = attempt { () async throws(APIError) in try await session.api.allPages(.listConnected, FollowListInput()) as [FollowedPerson] }
            let a = try await ing.get()
            let b = try await ers.get()
            let c = try await con.get()
            guard !Task.isCancelled else { return }
            following = a.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
            followers = b.sorted {
                let left = $0.followedBy && !$0.following
                let right = $1.followedBy && !$1.following
                if left != right { return left }
                return $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending
            }
            connected = c.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
            loaded = true
            if tab == "followers" { await markSeen() }
        } catch {
            if Task.isCancelled { return }
            session.handle(error)
            failed = true
        }
    }

    private func markSeen() async {
        guard !seenMarked else { return }
        seenMarked = true
        _ = await perform(session, toasts, refresh: false, { () async throws(APIError) in
            try await session.api.run(.markFollowersSeen, NoInput()) as Ignored
        })
        session.dataChanged()
    }
}

private struct FollowRow: View {
    let person: FollowedPerson
    @Environment(Navigator.self) private var navigator
    @Environment(SessionStore.self) private var session
    @State private var follow: DirectFollowState?

    init(person: FollowedPerson) {
        self.person = person
        _follow = State(initialValue: DirectFollowState(following: person.following, followedBy: person.followedBy, connected: person.connected))
    }

    private var detail: String {
        let text = FollowText.detail(person)
        return text.isEmpty ? (person.username ?? "") : text
    }

    var body: some View {
        HStack(spacing: 12) {
            Button { navigator.open(.player(userId: person.userId), isProvider: session.account?.isProvider ?? false) } label: {
                HStack(spacing: 12) {
                    Avatar(name: person.name, photoUrl: person.photoUrl, size: 44)
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 6) {
                            Text(person.name).font(.headline).foregroundStyle(EP.ink)
                            if FollowText.isNew(person) {
                                Circle().fill(Color.red).frame(width: 8, height: 8)
                                    .accessibilityHidden(true)
                            }
                        }
                        if !detail.isEmpty {
                            Text(detail).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        }
                    }
                    Spacer(minLength: 8)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            PairFollowButton(follow: $follow, userId: person.userId, name: person.name, green: true, compact: true, identifier: "follow.button.\(person.userId)")
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        .accessibilityIdentifier("follow.row.\(person.userId)")
    }
}
