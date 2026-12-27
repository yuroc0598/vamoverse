import SwiftUI
import VamoKit

enum FollowPair: Equatable {
    case none
    case followedBy
    case following
    case connected

    init(_ state: DirectFollowState?) {
        guard let state else { self = .none; return }
        if state.connected { self = .connected }
        else if state.following { self = .following }
        else if state.followedBy { self = .followedBy }
        else { self = .none }
    }
}

enum FollowActionText {
    static func followed(_ first: String) -> String { "You follow \(first). When \(first) follows you back, you’re connected." }
    static func followedBack(_ first: String) -> String { "You and \(first) are connected." }
    static func unfollowed(_ first: String) -> String { "You don’t follow \(first) any more." }
    static func unfollowTitle(_ first: String) -> String { "Unfollow \(first)?" }
    static let unfollowBody = "You won’t be connected any more. After that, each of you can send the other at most 3 messages. Bookings stay."
    static func blocked(_ first: String) -> String { "You can’t follow \(first)." }
    static let verifyPhone = "Verify your phone number to follow people."

    static func failure(_ error: APIError, first: String) -> String {
        switch error.reason ?? error.code {
        case "blocked", "blocked_pair": return blocked(first)
        case "phone_not_verified": return verifyPhone
        default: return error.plainMessage
        }
    }

    static func firstName(_ name: String) -> String {
        name.split(separator: " ").first.map(String.init) ?? name
    }
}

struct PairFollowButton: View {
    @Binding var follow: DirectFollowState?
    let userId: String
    let name: String
    var blocked: Bool = false
    var green: Bool = false
    var onGreen: Bool = false
    var compact: Bool = false
    var identifier: String
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var busy = false
    @State private var confirmUnfollow = false

    private var first: String { FollowActionText.firstName(name) }
    private var pair: FollowPair { FollowPair(follow) }

    private func actionFrame(_ text: Text) -> some View {
        Group {
            if compact {
                text.padding(.horizontal, 16).frame(minWidth: 88, minHeight: 44)
            } else {
                text.frame(maxWidth: .infinity, minHeight: 44)
            }
        }
    }

    var body: some View {
        switch pair {
        case .none, .followedBy:
            Button { Task { await followBack() } } label: {
                actionFrame(Text(pair == .followedBy ? "Follow back" : "Follow")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(green ? Color.white : EP.ink))
                    .background((green ? EP.green : Color.white).opacity(busy ? 0.6 : 1), in: Capsule())
            }
            .buttonStyle(.plain)
            .disabled(busy)
            .accessibilityIdentifier(identifier)
        case .following, .connected:
            Button {
                if pair == .connected { confirmUnfollow = true } else { Task { await unfollow() } }
            } label: {
                actionFrame(Text(pair == .connected ? "Connected" : "Following")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(onGreen ? Color.white : EP.ink))
                    .background((onGreen ? Color.white.opacity(0.15) : Color(.systemGray5)).opacity(busy ? 0.6 : 1), in: Capsule())
            }
            .buttonStyle(.plain)
            .disabled(busy)
            .accessibilityIdentifier(identifier)
            .confirmationDialog(FollowActionText.unfollowTitle(first), isPresented: $confirmUnfollow, titleVisibility: .visible) {
                Button("Unfollow", role: .destructive) { Task { await unfollow() } }
                Button("Back", role: .cancel) {}
            } message: {
                Text(FollowActionText.unfollowBody)
            }
        }
    }

    private func followBack() async {
        if blocked {
            toasts.warn(FollowActionText.blocked(first), seconds: 6)
            return
        }
        busy = true
        defer { busy = false }
        let wasFollowedBy = follow?.followedBy == true
        if let result = await perform(session, toasts, resolveError: { FollowActionText.failure($0, first: first) }, { () async throws(APIError) in
            try await session.api.run(.followPerson, FollowPersonInput(userId: userId)) as FollowResult
        }) {
            follow = DirectFollowState(following: result.following, followedBy: follow?.followedBy ?? false, connected: result.connected)
            toasts.success(wasFollowedBy || result.connected ? FollowActionText.followedBack(first) : FollowActionText.followed(first))
            session.dataChanged()
        }
    }

    private func unfollow() async {
        busy = true
        defer { busy = false }
        guard await perform(session, toasts, { () async throws(APIError) in
            try await session.api.run(.unfollowPerson, UnfollowPersonInput(userId: userId)) as Ignored
        }) != nil else { return }
        follow = DirectFollowState(following: false, followedBy: follow?.followedBy ?? false, connected: false)
        toasts.success(FollowActionText.unfollowed(first))
        session.dataChanged()
    }
}

struct FollowCountsLine: View {
    let counts: PersonFollowCounts?
    let following: Int?
    let followers: Int?

    init(counts: PersonFollowCounts?) {
        self.counts = counts
        self.following = nil
        self.followers = nil
    }

    init(following: Int, followers: Int) {
        self.counts = nil
        self.following = following
        self.followers = followers
    }

    private var followingValue: Int { counts?.following ?? following ?? 0 }
    private var followersValue: Int { counts?.followers ?? followers ?? 0 }

    var body: some View {
        if counts != nil || following != nil {
            HStack(spacing: 12) {
                Text("\(followingValue) Following").font(.subheadline).foregroundStyle(Color.white.opacity(0.85))
                Text(followersValue == 1 ? "1 Follower" : "\(followersValue) Followers").font(.subheadline).foregroundStyle(Color.white.opacity(0.85))
            }
            .accessibilityIdentifier("person.followCounts")
        }
    }
}
