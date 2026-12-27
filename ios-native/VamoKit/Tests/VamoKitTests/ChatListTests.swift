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

    @Test func swipeRightTogglesReadAndSwipeLeftFollowsTheServer() {
        #expect(ChatList.rightSwipe(thread(unread: 2)) == .read && ChatList.rightSwipe(thread(unread: 2))?.label == "Read")
        #expect(ChatList.rightSwipe(thread(unread: 0)) == .unread && ChatList.rightSwipe(thread(unread: 0))?.label == "Unread")
        #expect(ChatList.leftSwipe(thread(swipeLeft: "delete")) == .delete)
        #expect(ChatList.leftSwipe(thread(kind: "offering", swipeLeft: "mute")) == nil)
        #expect(ChatList.leftSwipe(thread(swipeLeft: "something_new")) == nil)
    }

    @Test func muteRowFollowsTheMutedFlagForEveryKnownKind() {
        #expect(ChatList.muteRow(thread(kind: "direct")) == .mute)
        #expect(ChatList.muteRow(thread(kind: "direct", muted: true)) == .unmute)
        #expect(ChatList.muteRow(thread(kind: "offering")) == .mute)
        #expect(ChatList.muteRow(thread(kind: "offering", muted: true)) == .unmute)
        #expect(ChatList.muteRow(thread(kind: "channel", muted: true)) == nil)
        #expect(ChatList.muteRow(thread(kind: "direct"))?.label == "Mute")
        #expect(ChatList.muteRow(thread(kind: "direct", muted: true))?.label == "Unmute")
    }

    @Test func menuKeepsReadMuteAndServerDelete() {
        #expect(ChatList.menuRows(thread(kind: "direct", unread: 2)) == [.read, .mute, .delete])
        #expect(ChatList.menuRows(thread(kind: "direct", unread: 0, muted: true)) == [.unread, .unmute, .delete])
        #expect(ChatList.menuRows(thread(kind: "offering", unread: 0, swipeLeft: "mute")) == [.unread, .mute])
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
        #expect(ChatList.leftSwipe(thread(kind: "offering", swipeLeft: "mute")) == nil)
        #expect(ChatList.leftSwipe(thread(kind: "direct", swipeLeft: "mute")) == nil)
        #expect(ChatList.leftSwipe(thread(kind: "pair", swipeLeft: "unmute")) == nil)
    }

    @Test func anUnknownKindShowsNeitherSwipeActionNorAPreview() {
        let odd = thread(kind: "channel", title: "New thing", subtitle: "private fact", last: "Another family's words", unread: 3, swipeLeft: "delete")
        #expect(ChatList.rightSwipe(odd) == nil && ChatList.leftSwipe(odd) == nil)
        #expect(ChatList.preview(odd) == "")
        #expect(ChatList.rightSwipe(thread(kind: "pair", unread: 1)) == .read && ChatList.rightSwipe(thread(kind: "event", unread: 0)) == .unread)
        #expect(ChatList.preview(thread(kind: "pair", last: "See you")) == "See you")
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
        let result = try FixtureTests.decode(Data(#"\#(search)"#.utf8), as: ChatSearchResult.self)
        #expect(result.threads.map(\.id) == ["c1"] && result.people.count == 3)
        #expect(result.people[0].start?.providerId == "pr1" && result.people[1].start?.playerId == "ply_1" && result.people[2].start?.userId == "usr_1")
        let requests = #"{"incoming":[{"requestId":"r1","person":{"userId":"u1","name":"Priya Shah","username":"priya","photoUrl":null,"roleLabel":"Player","city":"Fremont"},"note":"Want to hit?","sentAt":"2026-12-02T18:00:00.000Z"}],"outgoing":[{"requestId":"r2","person":{"userId":"u2","name":"Sam Okafor","username":"sam","photoUrl":null,"roleLabel":"Hitting partner","city":null},"sentAt":"2026-12-02T17:00:00.000Z"}]}"#
        let parsed = try FixtureTests.decode(Data(#"\#(requests)"#.utf8), as: ConnectionRequests.self)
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
        #expect(muted?.muted == true && ChatList.muteRow(muted!) == .unmute)
        let unmuted = ChatSearchGate.apply(ChatSearchGate.apply(rows, after: .muted("g", true)), after: .muted("g", false)).threads.first { $0.id == "g" }
        #expect(unmuted?.muted == false && ChatList.muteRow(unmuted!) == .mute)
        #expect(ChatSearchGate.apply(rows, after: .hidden("missing")).threads.count == 3)
    }

    @Test func endedChatsStayInTheOneOrdinaryListInServerOrderUntilDeleteOrLeave() {
        let all = [thread("a"), thread("g1", kind: "offering", title: "Tue Clinic"), thread("g2", kind: "event", title: "Camp", past: true), thread("p", kind: "pair", title: "Sam")]
        let sections = ChatList.sections(all)
        #expect(sections.threads.map(\.id) == ["a", "g1", "g2", "p"] && !sections.isEmpty, "no Past split")
        #expect(ChatList.sections(all.filter { $0.id != "g2" }).threads.map(\.id) == ["a", "g1", "p"], "a deleted or left chat is simply gone")
        #expect(ChatList.sections([]).isEmpty)
    }

    @Test func everyRowShowsItsLastMessageAndAnEmptyOneSaysSo() {
        #expect(ChatList.preview(thread(kind: "offering", subtitle: "Tue/Thu 4 PM · 8 kids", last: "Bring water")) == "Bring water")
        #expect(ChatList.preview(thread(kind: "event", subtitle: "Dec 21–23", last: nil)) == "No messages yet")
        #expect(ChatList.preview(thread(kind: "direct", last: "See you Thursday")) == "See you Thursday")
    }

    @Test func emptyStatesAndTheRequestsTitleFollowTheTour() {
        #expect(ChatList.emptyText(searching: false) == "No chats yet." && ChatList.emptyText(searching: true) == "No matches.")
        #expect(ChatList.requestsTitle(count: 0) == "Requests (0)" && ChatList.requestsTitle(count: 3) == "Requests (3)")
        #expect(ChatList.requestsTitle(count: nil) == "Requests")
        #expect(NewMessage.emptyText == "No connections yet.")
    }

    @Test func outgoingRequestsShowAsRequestedWithAPlainWaiting() throws {
        let sent = try FixtureTests.decode(try #require(FixtureTests.fixtures.first { $0.file == "connections.requests.parent.sent.json" }).data, as: ConnectionRequests.self)
        let rows = ChatList.requested(sent)
        #expect(rows.count == 1 && rows[0].name == "Sam Okafor" && ChatList.requestedHeader == "Requested" && ChatList.waiting == "Waiting")
        #expect(ChatList.requested(nil).isEmpty)
        let empty = try FixtureTests.decode(try #require(FixtureTests.fixtures.first { $0.file == "connections.requests.player.after.json" }).data, as: ConnectionRequests.self)
        #expect(ChatList.requested(empty).isEmpty)
    }

    @Test func unreadBadgeCapsAtNinetyNineAndAMutedChatKeepsItsCount() {
        #expect(ChatList.unreadBadge(thread(unread: 3)) == "3" && ChatList.unreadBadge(thread(unread: 100)) == "99+" && ChatList.unreadBadge(thread(unread: 0)) == nil)
        #expect(ChatList.unreadBadge(thread(unread: 5, muted: true)) == "5" && ChatList.unreadBadge(thread(unread: 0, muted: true)) == nil)
    }

    @Test func thePreviewIsTheLatestMessageWithOneMeMarkerOnlyForTheViewersOwnTextAndNeverTheSubtitle() {
        let other = MessageThread(id: "g", kind: "offering", title: "Clinic", subtitle: "Tue/Thu 4 PM · 6 kids", lastMessage: "Bring water", lastMessageMine: false)
        let mine = MessageThread(id: "g", kind: "offering", title: "Clinic", subtitle: "Tue/Thu 4 PM · 6 kids", lastMessage: "See you there", lastMessageMine: true)
        let none = MessageThread(id: "g", kind: "offering", title: "Clinic", subtitle: "Tue/Thu 4 PM · 6 kids", lastMessage: nil)
        #expect(ChatList.preview(other) == "Bring water")
        #expect(ChatList.preview(mine) == "You: See you there" && ChatList.mePrefix == "You: ")
        #expect(ChatList.preview(none) == "No messages yet")
        #expect(ChatList.preview(MessageThread(id: "d", kind: "direct", title: "Dave", lastMessage: "Hi", lastMessageMine: true)) == "You: Hi")
    }

    @Test func theThreadWireCarriesTheMineMarkerAndTheCappedPhotoTilesAndOlderPayloadsStillDecode() throws {
        let json = """
        [{"id":"g1","kind":"offering","title":"Clinic","muted":true,"past":false,"lastMessage":"Hi","lastMessageMine":true,"unread":2,
          "photoTiles":[{"photoUrl":"/api/photos/pho_00000000000000000000000000000001"},{"photoUrl":null}]},
         {"id":"d1","kind":"direct","title":"Dave","muted":false,"past":false,"unread":0}]
        """
        let threads = try FixtureTests.decode(Data(json.utf8), as: [MessageThread].self)
        #expect(threads[0].lastMessageMine && threads[0].photoTiles == [ThreadPhotoTile(photoUrl: "/api/photos/pho_00000000000000000000000000000001"), ThreadPhotoTile(photoUrl: nil)])
        #expect(!threads[1].lastMessageMine && threads[1].photoTiles.isEmpty)
        #expect(threads[0].with(unread: 0).photoTiles.count == 2 && threads[0].with(muted: false).lastMessageMine)
    }

    @Test func thePlusMenuOffersNewMessage() {
        #expect(ChatPlusItem.items(connector: false) == [.newMessage, .newGroup, .invitations] && ChatPlusItem.newMessage.label == "New message")
    }

    @Test func perDateChatsGroupBySeriesWithCountsAndDateDeleteTitles() {
        func date(_ id: String, _ day: String, unread: Int = 0) -> MessageThread {
            MessageThread(id: id, kind: "offering", title: "3.5 Doubles Clinic · \(day)", lastMessage: "See you", unread: unread, sessionId: "ses_\(id)", offeringId: "off_1")
        }
        let solo = MessageThread(id: "d1", kind: "direct", title: "Dave Kim", lastMessage: "Hi")
        let rows = ChatList.chatThreadRows([date("a", "Wed Dec 16", unread: 2), solo, date("b", "Thu Dec 17", unread: 1), date("c", "Fri Dec 18")])
        #expect(rows.count == 2)
        guard case .series(let group) = rows[0] else { Issue.record("first row groups the series"); return }
        #expect(rows[1] == .thread(solo))
        #expect(group.title == "3.5 Doubles Clinic" && group.dates.count == 3 && group.unread == 3)
        #expect(group.dates.map(\.id) == ["a", "b", "c"] || Set(group.dates.map(\.id)) == ["a", "b", "c"])
        #expect(ChatList.deleteTitle(group.dates[0]) == "Delete Wed Dec 16?")
        #expect(ChatList.chatThreadRows([date("a", "Wed Dec 16")])[0] == .thread(date("a", "Wed Dec 16")))
        #expect(ChatList.chatThreadRows([]).isEmpty)
    }

    @Test func childrenSortBySessionDateNotNewestMessage() throws {
        func date(_ id: String, _ day: String) -> MessageThread {
            MessageThread(id: id, kind: "offering", title: "3.5 Doubles Clinic · \(day)", sessionId: "ses_\(id)", offeringId: "off_1")
        }
        let rows = ChatList.chatThreadRows([date("c", "Thu Dec 24"), date("a", "Thu Dec 17"), date("b", "Sat Dec 19")])
        guard case .series(let group) = rows.first else { Issue.record("dates group into a series"); return }
        #expect(group.dates.map(\.id) == ["a", "b", "c"])
        #expect(ChatList.sessionDateKey("3.5 Doubles Clinic · Thu Dec 24")! > ChatList.sessionDateKey("3.5 Doubles Clinic · Thu Dec 17")!)
        let december = try #require(ISO8601DateFormatter().date(from: "2026-12-16T12:00:00Z"))
        #expect(ChatList.sessionDateKey("3.5 Doubles Clinic · Sat Jan 9", now: december)! > ChatList.sessionDateKey("3.5 Doubles Clinic · Thu Dec 24", now: december)!)
        #expect(ChatList.sessionDateKey("No date here") == nil)
    }

    @Test func returnedDateJoinsItsSeriesWithUnread() {
        func date(_ id: String, _ day: String, unread: Int = 0, muted: Bool = false, message: String = "See you") -> MessageThread {
            MessageThread(id: id, kind: "offering", title: "Junior Development (10–14) · \(day)", muted: muted, lastMessage: message, unread: unread, sessionId: "ses_\(id)", offeringId: "off_jd")
        }
        let returned = date("cnv_5a6a", "Sat Dec 19", unread: 1, message: "See you Saturday!")
        let rows = ChatList.chatThreadRows([date("d12", "Sat Dec 12", muted: true), returned, date("d26", "Sat Dec 26")])
        #expect(rows.count == 1)
        guard case .series(let group) = rows.first else { Issue.record("returned date joins its series"); return }
        #expect(group.dates.count == 3 && group.unread == 1)
        #expect(group.dates.map(\.id).contains("cnv_5a6a"))
        #expect(group.dates.first(where: { $0.id == "d12" })?.muted == true)
    }

    @Test func childDateTitleDropsSeriesRepeatKeepingDateAndRange() {
        #expect(ChatList.childDateTitle("Junior Development (10–14) · Tue Dec 1") == "Tue Dec 1")
        #expect(ChatList.childDateTitle("Junior Development (10–14) · Tue Dec 1 · 4:30–6 PM") == "Tue Dec 1 · 4:30–6 PM")
        #expect(ChatList.childDateTitle("Winter Junior Camp") == "Winter Junior Camp")
    }

    @Test func childRowTitleUsesSessionTimesWithTitleFallback() {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "America/Los_Angeles")!
        let start = cal.date(from: DateComponents(year: 2026, month: 12, day: 1, hour: 16, minute: 30))!
        let end = cal.date(from: DateComponents(year: 2026, month: 12, day: 1, hour: 18, minute: 0))!
        #expect(ChatList.childRowTitle(title: "Junior Development (10–14) · Tue Dec 1", startsAt: start, endsAt: end, timeZone: "America/Los_Angeles") == "Tue, Dec 1 · 4:30–6 PM")
        #expect(ChatList.childRowTitle(title: "Junior Development (10–14) · Tue Dec 1", startsAt: nil, endsAt: nil, timeZone: nil) == "Tue Dec 1")
    }

    @Test func withPreservesSessionTimes() throws {
        let t = try FixtureTests.decode(#"{"id":"c","kind":"offering","title":"JD","sessionStartsAt":"2026-12-01T16:30:00-08:00","sessionEndsAt":"2026-12-01T18:00:00-08:00","sessionTimezone":"America/Los_Angeles"}"#.data(using: .utf8)!, as: MessageThread.self)
        let copy = t.with(unread: 3)
        #expect(copy.unread == 3)
        #expect(copy.sessionStartsAt == t.sessionStartsAt && copy.sessionEndsAt == t.sessionEndsAt && copy.sessionTimezone == "America/Los_Angeles")
    }

    @Test func threadSessionTimesAreOptionalOldPayloadsOmitThem() throws {
        let with = try FixtureTests.decode(#"{"id":"c","kind":"offering","title":"JD","sessionStartsAt":"2026-12-01T16:30:00-08:00","sessionEndsAt":"2026-12-01T18:00:00-08:00","sessionTimezone":"America/Los_Angeles"}"#.data(using: .utf8)!, as: MessageThread.self)
        #expect(with.sessionStartsAt != nil && with.sessionEndsAt != nil && with.sessionTimezone == "America/Los_Angeles")
        let legacy = try FixtureTests.decode(#"{"id":"c","kind":"offering","title":"JD"}"#.data(using: .utf8)!, as: MessageThread.self)
        #expect(legacy.sessionStartsAt == nil && legacy.sessionEndsAt == nil && legacy.sessionTimezone == nil)
    }

    @Test func mutingKeepsAServerDeleteSwipe() {        let before = ChatSearchResult(threads: [MessageThread(id: "t", kind: "offering", title: "3.5 Doubles Clinic · Wed Dec 16", muted: false, swipeLeft: "delete", sessionId: "s1", offeringId: "o1")], people: [])
        let after = ChatSearchGate.apply(before, after: .muted("t", true))
        #expect(after.threads[0].muted && after.threads[0].swipeLeft == "delete")
        let muteRow = ChatSearchResult(threads: [MessageThread(id: "m", kind: "offering", title: "Camp", muted: false, swipeLeft: "mute")], people: [])
        #expect(ChatSearchGate.apply(muteRow, after: .muted("m", true)).threads[0].swipeLeft == "unmute")
    }
}
