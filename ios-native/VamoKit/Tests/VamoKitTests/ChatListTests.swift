import Foundation
import Testing
@testable import VamoKit

struct ChatListTests {
    private func thread(_ id: String = "t1", kind: String = "direct", title: String = "Dave Kim", subtitle: String? = nil, last: String? = "Hi", unread: Int = 0,
                        past: Bool = false, muted: Bool = false, swipeLeft: String? = "delete", photoUrl: String? = nil) -> MessageThread {
        MessageThread(id: id, kind: kind, title: title, photoUrl: photoUrl, subtitle: subtitle, muted: muted, past: past, lastMessage: last, unread: unread, swipeLeft: swipeLeft)
    }

    private func fixtureThreads(_ role: String) throws -> [MessageThread] {
        try FixtureTests.decode(try #require(FixtureTests.fixtures.first { $0.file == "messages.threads.\(role).json" }).data, as: [MessageThread].self)
    }

    @Test func everyRoleFixtureDecodesTheCurrentServerShape() throws {
        for role in ["coach", "hitter", "parent", "player"] {
            let threads = try fixtureThreads(role)
            #expect(!threads.isEmpty)
            #expect(threads.allSatisfy { ["delete", "mute", "unmute"].contains($0.swipeLeft) && !$0.title.isEmpty })
        }
        let coach = try fixtureThreads("coach")
        #expect(coach.contains { $0.kind == "direct" && $0.swipeLeft == "delete" && $0.username != nil })
        #expect(coach.contains { ChatList.isGroup($0.kind) })
    }

    @Test func recordedSearchAndRequestFixturesDecodeForEveryRole() throws {
        for role in ["coach", "hitter", "parent", "player"] {
            let search = try FixtureTests.decode(try #require(FixtureTests.fixtures.first { $0.file == "messages.search.\(role).json" }).data, as: ChatSearchResult.self)
            #expect(search.threads.allSatisfy { !$0.title.isEmpty } && search.people.allSatisfy { !$0.username.isEmpty })
            _ = try FixtureTests.decode(try #require(FixtureTests.fixtures.first { $0.file == "connections.requests.\(role).json" }).data, as: ConnectionRequests.self)
        }
        let coach = try FixtureTests.decode(try #require(FixtureTests.fixtures.first { $0.file == "messages.search.coach.json" }).data, as: ChatSearchResult.self)
        #expect(coach.people.first?.start?.playerId != nil)
        let parent = try FixtureTests.decode(try #require(FixtureTests.fixtures.first { $0.file == "messages.search.parent.json" }).data, as: ChatSearchResult.self)
        #expect(parent.people.first?.start?.providerId != nil)
    }

    @Test func groupsFilterKeepsOnlyGroupKindsAndPastGroupsLandInPast() {
        let all = [thread("a"), thread("g1", kind: "offering", title: "Tue Clinic", subtitle: "Tue 4 PM · 8 kids"), thread("g2", kind: "event", title: "Camp", past: true),
                   thread("p", kind: "pair", title: "Sam"), thread("x", kind: "group", title: "Saturday drills")]
        let everything = ChatList.sections(all, filter: .all)
        #expect(everything.live.map(\.id) == ["a", "g1", "p", "x"] && everything.past.map(\.id) == ["g2"])
        let groups = ChatList.sections(all, filter: .groups)
        #expect(groups.live.map(\.id) == ["g1", "x"] && groups.past.map(\.id) == ["g2"])
        #expect(ChatList.sections(all, filter: .requests).isEmpty)
    }

    @Test func theRequestsChipExistsOnlyWhenThereAreRequestsAndShowsTheCount() {
        #expect(ChatList.filters(requestCount: 0).map(\.label) == ["All", "Groups"])
        #expect(ChatList.filters(requestCount: 3).map(\.label) == ["All", "Groups", "Requests (3)"])
        #expect(ChatList.filters(requestCount: 3).map(\.filter) == [.all, .groups, .requests])
    }

    @Test func aGroupRowShowsItsLiveFactAndAOneToOneShowsTheLastMessage() {
        #expect(ChatList.subtitle(thread(kind: "offering", subtitle: "Tue/Thu 4 PM · 8 kids", last: "ignored")) == "Tue/Thu 4 PM · 8 kids")
        #expect(ChatList.subtitle(thread(kind: "event", subtitle: nil)) == "")
        #expect(ChatList.subtitle(thread(last: "See you Thursday")) == "See you Thursday")
        #expect(ChatList.subtitle(thread(last: nil)) == "No messages yet")
    }

    @Test func swipeRightTogglesReadAndSwipeLeftFollowsTheServer() {
        #expect(ChatList.rightSwipe(thread(unread: 2)) == .read && ChatList.rightSwipe(thread(unread: 2))?.label == "Read")
        #expect(ChatList.rightSwipe(thread(unread: 0)) == .unread && ChatList.rightSwipe(thread(unread: 0))?.label == "Unread")
        #expect(ChatList.leftSwipe(thread(swipeLeft: "delete")) == .delete)
        #expect(ChatList.leftSwipe(thread(kind: "offering", swipeLeft: "mute")) == .mute)
        #expect(ChatList.leftSwipe(thread(kind: "offering", muted: true, swipeLeft: "unmute")) == .unmute)
        #expect(ChatList.leftSwipe(thread(swipeLeft: "something_new")) == nil)
    }

    @Test func aMissingOrUnknownSwipeLeftShowsNoActionAndNeverDefaultsToDelete() throws {
        #expect(ChatList.leftSwipe(thread(swipeLeft: nil)) == nil)
        #expect(ChatList.leftSwipe(thread(swipeLeft: "")) == nil)
        #expect(ChatList.leftSwipe(thread(swipeLeft: "Delete")) == nil)
        func decode(_ extra: String) throws -> MessageThread {
            let body = #"{"id":"c1","kind":"direct","title":"Dave Kim","unread":0\#(extra)}"#
            return try VamoJSON.decoder().decode(MessageThread.self, from: Data(body.utf8))
        }
        #expect(try ChatList.leftSwipe(decode("")) == nil)                                  // field absent (older server)
        #expect(try ChatList.leftSwipe(decode(#","swipeLeft":null"#)) == nil)
        #expect(try ChatList.leftSwipe(decode(#","swipeLeft":"archive""#)) == nil)           // a value from a newer server
        #expect(try ChatList.leftSwipe(decode(#","swipeLeft":7"#)) == nil)                   // a wrong type still decodes the row
        #expect(try decode(#","swipeLeft":7"#).title == "Dave Kim")
        #expect(try ChatList.leftSwipe(decode(#","swipeLeft":"delete""#)) == .delete)
    }

    @Test func anUnknownKindGetsNoDestructiveActionNoPhotoAndNeverCountsAsAGroup() {
        let odd = thread(kind: "channel", title: "New thing", swipeLeft: "delete", photoUrl: "/p/other-family.jpg")
        #expect(ChatList.leftSwipe(odd) == nil)
        #expect(ChatList.usesGeneratedAvatar(odd))
        #expect(!ChatList.isGroup("channel") && !ChatList.isKnownKind("channel"))
        #expect(ChatList.leftSwipe(thread(kind: "direct", swipeLeft: "delete")) == .delete)
        #expect(ChatList.leftSwipe(thread(kind: "pair", swipeLeft: "delete")) == .delete)
        #expect(ChatList.leftSwipe(thread(kind: "event", past: true, swipeLeft: "delete")) == .delete)   // past groups may be deleted
        #expect(ChatList.leftSwipe(thread(kind: "offering", swipeLeft: "mute")) == .mute)
        #expect(ChatList.leftSwipe(thread(kind: "direct", swipeLeft: "mute")) == nil)                      // mute only exists for groups
        #expect(ChatList.leftSwipe(thread(kind: "pair", swipeLeft: "unmute")) == nil)
        let all = ChatList.sections([odd, thread("g", kind: "offering")], filter: .groups)
        #expect(all.live.map(\.id) == ["g"])
    }

    @Test func anUnknownKindShowsNeitherSwipeActionNorAPreview() {
        let odd = thread(kind: "channel", title: "New thing", subtitle: "private fact", last: "Another family's words", unread: 3, swipeLeft: "delete")
        #expect(ChatList.rightSwipe(odd) == nil && ChatList.leftSwipe(odd) == nil)
        #expect(ChatList.subtitle(odd) == "")
        #expect(ChatList.rightSwipe(thread(kind: "pair", unread: 1)) == .read && ChatList.rightSwipe(thread(kind: "event", unread: 0)) == .unread)
        #expect(ChatList.subtitle(thread(kind: "pair", last: "See you")) == "See you")
    }

    @Test func aFailedQuietRefreshKeepsTheReconciledResultsForTheSameQuery() {
        let shown = ChatSearchResult(threads: [thread("b")], people: [])           // "a" was hidden and already reconciled away
        let offline = APIError(code: "network", message: "offline", status: 0)
        #expect(ChatSearchGate.afterQuietRefresh(current: shown, outcome: .failure(offline)) == shown)
        let fresh = ChatSearchResult(threads: [thread("b"), thread("c")], people: [])
        #expect(ChatSearchGate.afterQuietRefresh(current: shown, outcome: .success(fresh)) == fresh)
    }

    @Test func deleteAndMuteWordingMatchesTheSpec() {
        let direct = thread(title: "Dave Kim"), group = thread(kind: "offering", title: "Tue Clinic")
        #expect(ChatList.deleteTitle(direct) == "Delete your chat with Dave?")
        #expect(ChatList.deleteMessage(direct) == "Only from your list. It comes back if Dave writes.")
        #expect(ChatList.deletedToast(direct) == "Deleted for you. It comes back if Dave writes.")
        #expect(ChatList.deleteTitle(group) == "Delete Tue Clinic?")
        #expect(ChatList.deleteMessage(group) == "Only from your list. It comes back if someone posts.")
        #expect(ChatList.deletedToast(group) == "Deleted for you. It comes back if someone posts.")
        #expect(ChatList.muteToast(muted: true) == "Muted. No notifications from this group." && ChatList.muteToast(muted: false) == "Unmuted.")
    }

    @Test func groupAvatarsAreGeneratedAndADirectPhotoOnlyAppearsWhenTheServerSendsOne() {
        #expect(ChatList.usesGeneratedAvatar(thread(kind: "offering", photoUrl: "/p/x.jpg")))
        #expect(ChatList.usesGeneratedAvatar(thread(kind: "event")))
        #expect(ChatList.usesGeneratedAvatar(thread(kind: "direct", photoUrl: nil)))
        #expect(!ChatList.usesGeneratedAvatar(thread(kind: "direct", photoUrl: "/p/x.jpg")))
        #expect(!ChatList.usesGeneratedAvatar(thread(kind: "pair", photoUrl: "/p/y.jpg")))
        #expect(ChatList.initials("Tue Clinic") == "TC" && ChatList.initials("Dave") == "D" && ChatList.initials("") == "")
        let hue = ChatList.avatarHue("cnv_1")
        #expect(hue >= 0 && hue < 1 && hue == ChatList.avatarHue("cnv_1") && hue != ChatList.avatarHue("cnv_2"))
    }

    @Test func searchAndRequestsDecodeAndPeopleMapToTheRightStartTarget() throws {
        let search = #"{"threads":[{"id":"c1","kind":"direct","title":"Dave Kim","username":"davekim","photoUrl":null,"subtitle":null,"providerId":"pr1","mode":null,"muted":false,"past":false,"lastMessageAt":null,"lastMessage":null,"unread":0,"swipeLeft":"delete"}],"people":[{"name":"Alex Rivera","username":"alexrivera","playerId":null,"target":{"providerId":"pr1"}},{"name":"Maya Chen","username":"mayachen","playerId":"ply_1","target":{"playerId":"ply_1"}},{"name":"Other","username":"other","playerId":null,"target":{"userId":"usr_1"}}]}"#
        let result = try FixtureTests.decode(Data(#"{"data":\#(search)}"#.utf8), as: ChatSearchResult.self)
        #expect(result.threads.map(\.id) == ["c1"] && result.people.count == 3)
        #expect(result.people[0].start?.providerId == "pr1" && result.people[1].start?.playerId == "ply_1" && result.people[2].start == nil)
        let requests = #"{"incoming":[{"requestId":"r1","person":{"userId":"u1","name":"Priya Shah","username":"priya","photoUrl":null,"roleLabel":"Player","city":"Fremont"},"note":"Want to hit?","sentAt":"2026-12-02T18:00:00.000Z"}],"outgoing":[{"requestId":"r2","person":{"userId":"u2","name":"Sam Okafor","username":"sam","photoUrl":null,"roleLabel":"Hitting partner","city":null},"sentAt":"2026-12-02T17:00:00.000Z"}]}"#
        let parsed = try FixtureTests.decode(Data(#"{"data":\#(requests)}"#.utf8), as: ConnectionRequests.self)
        #expect(parsed.incoming.first?.note == "Want to hit?" && parsed.incoming.first?.person.roleLabel == "Player" && parsed.outgoing.first?.person.city == nil)
    }

    @Test func swipeAndSearchInputsEncodeExactlyWhatTheServerExpects() throws {
        func keys(_ value: some Encodable) throws -> [String: Any] {
            try JSONSerialization.jsonObject(with: VamoJSON.encoder().encode(value)) as? [String: Any] ?? [:]
        }
        let unread = try keys(ThreadUnreadInput(threadId: "t", unread: true))
        #expect(Set(unread.keys) == ["threadId", "unread"] && unread["unread"] as? Bool == true)
        let mute = try keys(ThreadMuteInput(threadId: "t", muted: false))
        #expect(Set(mute.keys) == ["threadId", "muted"] && mute["muted"] as? Bool == false)
        #expect(Set(try keys(ThreadHideInput(threadId: "t")).keys) == ["threadId"])
        #expect(Set(try keys(ChatSearchInput(q: "dave")).keys) == ["q"])
    }

    @Test func aStaleSearchAnswerIsNeverAccepted() {
        var gate = ChatSearchGate()
        let first = gate.begin("dave")
        let refresh = gate.begin("dave")                 // a quiet re-run for the same query after a swipe
        #expect(!gate.accepts(first, for: "dave") && gate.accepts(refresh, for: "dave"))
        let typed = gate.begin("dav")                    // the user kept typing
        #expect(!gate.accepts(refresh, for: "dav") && gate.accepts(typed, for: "dav"))
        #expect(!gate.accepts(typed, for: "dave"))       // an answer for an older text never lands on newer text
    }

    @Test func aSuccessfulSwipeReconcilesTheDisplayedSearchRows() {
        let rows = ChatSearchResult(threads: [thread("a", unread: 2), thread("g", kind: "offering", swipeLeft: "mute"), thread("b")], people: [])
        #expect(ChatSearchGate.apply(rows, after: .hidden("a")).threads.map(\.id) == ["g", "b"])
        #expect(ChatSearchGate.apply(rows, after: .unread("a", false)).threads.first { $0.id == "a" }?.unread == 0)
        #expect(ChatSearchGate.apply(rows, after: .unread("b", true)).threads.first { $0.id == "b" }?.unread == 1)
        let muted = ChatSearchGate.apply(rows, after: .muted("g", true)).threads.first { $0.id == "g" }
        #expect(muted?.muted == true && ChatList.leftSwipe(muted!) == .unmute)
        let unmuted = ChatSearchGate.apply(ChatSearchGate.apply(rows, after: .muted("g", true)), after: .muted("g", false)).threads.first { $0.id == "g" }
        #expect(unmuted?.muted == false && ChatList.leftSwipe(unmuted!) == .mute)
        #expect(ChatSearchGate.apply(rows, after: .hidden("missing")).threads.count == 3)
    }
}
