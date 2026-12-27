import Foundation
import Testing
@testable import VamoKit

struct ChatRowsTests {
    private static let la = TimeZone(identifier: "America/Los_Angeles")!
    private let calendar = ChatMessageTime.calendar(ChatRowsTests.la)
    private let loaded = UpdateRuns.Cut(older: false, newer: false)

    private func date(_ iso: String) -> Date { ISO8601DateFormatter().date(from: iso)! }

    private func update(_ id: String, _ at: String, title: String? = "Lesson moved", kind: String? = "booking_moved") -> ChatMessage {
        ChatMessage(id: id, senderName: "", body: "I moved a lesson.", createdAt: date(at), mine: false, kind: "system", updateKind: kind, updateTitle: title)
    }

    private func text(_ id: String, _ at: String, mine: Bool = false) -> ChatMessage {
        ChatMessage(id: id, senderName: "Alex Rivera", body: "Hello", createdAt: date(at), mine: mine, kind: "text")
    }

    private func legacy(_ id: String, _ at: String) -> ChatMessage {
        ChatMessage(id: id, senderName: "", body: "Maya booked.", createdAt: date(at), mine: false, kind: "system")
    }

    private func shape(_ list: [ChatMessage], cut: UpdateRuns.Cut? = nil, calendar custom: Calendar? = nil) -> [String] {
        UpdateRuns.group(list, calendar: custom ?? calendar, cut: cut ?? loaded).map {
            if case .run(let run) = $0 { return "run:\(run.messages.count)" }
            return "row"
        }
    }

    @Test func invitationsNeverCollapseAndBreakRunsAroundThem() {
        let a = update("a", "2026-12-04T18:00:00Z", kind: "invite")
        let b = update("b", "2026-12-04T18:30:00Z", kind: "invite")
        #expect(shape([a, b]) == ["row", "row"])
        let moved = update("m1", "2026-12-04T18:00:00Z"), moved2 = update("m2", "2026-12-04T19:00:00Z")
        #expect(shape([moved, a, moved2]) == ["row", "row", "row"])
    }

    @Test func aMessageWithACardStaysOutsideTheFold() throws {
        let join = try VamoJSON.decoder().decode(JoinCard.self, from: Data("""
        {"requestId":"req_1","requestedAt":"2026-12-04T18:00:00Z","state":"open",
        "player":{"name":"Ken"},"coachName":"Alex Rivera",
        "klass":{"sessionId":"ses_1","title":"Clinic","startsAt":"2026-12-04T18:00:00Z","endsAt":"2026-12-04T19:00:00Z","priceCents":0,"capacity":8,"booked":1}}
        """.utf8))
        var plain: [ChatMessage] = []
        for i in 0..<11 {
            plain.append(update("u\(i)", "2026-12-04T\(10 + i / 6):\(10 + (i * 5) % 50):00Z"))
        }
        let asked = ChatMessage(id: "j", senderName: "", body: "Ken asked to join.", createdAt: date("2026-12-04T20:00:00Z"), mine: false, kind: "system", updateKind: "join_request", updateTitle: "Ken asked to join", joinCard: join)
        #expect(shape(plain + [asked]) == ["run:11", "row"])
        let cohost = ChatMessage(id: "c", senderName: "", body: "Maria invited you.", createdAt: date("2026-12-04T20:30:00Z"), mine: false, kind: "system", updateKind: "cohost_invite", updateTitle: "Maria invited you", cohostInvite: try VamoJSON.decoder().decode(CohostCard.self, from: Data("{}".utf8)))
        #expect(shape(plain + [cohost]) == ["run:11", "row"])
    }

    @Test func twoOrMoreAdjacentTypedUpdatesOnOneLocalDayCollapseAndASingleOneStaysInline() {
        #expect(shape([]) == [])
        #expect(shape([update("a", "2026-12-04T18:00:00Z")]) == ["row"])
        #expect(shape([update("a", "2026-12-04T18:00:00Z"), update("b", "2026-12-04T19:00:00Z")]) == ["run:2"])
        #expect(shape([update("a", "2026-12-04T18:00:00Z"), update("b", "2026-12-04T19:00:00Z"), update("c", "2026-12-04T20:00:00Z")]) == ["run:3"])
    }

    @Test func aHumanMessageALegacyLineOrADayChangeEndsARun() {
        #expect(shape([update("a", "2026-12-04T18:00:00Z"), update("b", "2026-12-04T18:30:00Z"), text("t", "2026-12-04T19:00:00Z"), update("c", "2026-12-04T19:30:00Z"), update("d", "2026-12-04T20:00:00Z")]) == ["run:2", "row", "run:2"])
        #expect(shape([update("a", "2026-12-04T18:00:00Z"), legacy("l", "2026-12-04T18:30:00Z"), update("b", "2026-12-04T19:00:00Z")]) == ["row", "row", "row"])
        #expect(shape([update("a", "2026-12-03T18:00:00Z"), update("b", "2026-12-03T19:00:00Z"), update("c", "2026-12-04T18:00:00Z")]) == ["run:2", "row"])
    }

    @Test func theLocalMidnightNotUTCMidnightAndDSTChangesDecideTheDay() {
        #expect(shape([update("a", "2026-12-05T07:30:00Z"), update("b", "2026-12-05T08:30:00Z")]) == ["row", "row"])
        #expect(shape([update("a", "2026-12-05T08:30:00Z"), update("b", "2026-12-05T20:30:00Z")]) == ["run:2"])
        #expect(shape([update("a", "2026-12-05T07:30:00Z"), update("b", "2026-12-05T08:30:00Z")], calendar: ChatMessageTime.calendar(TimeZone(identifier: "UTC")!)) == ["run:2"])
        #expect(shape([update("a", "2026-03-08T08:30:00Z"), update("b", "2026-03-09T06:30:00Z")]) == ["run:2"])
        #expect(shape([update("a", "2026-03-09T06:30:00Z"), update("b", "2026-03-09T07:30:00Z")]) == ["row", "row"])
        #expect(shape([update("a", "2026-11-01T07:30:00Z"), update("b", "2026-11-02T07:30:00Z")]) == ["run:2"])
        #expect(shape([update("a", "2026-11-02T07:30:00Z"), update("b", "2026-11-02T08:30:00Z")]) == ["row", "row"])
    }

    @Test func aRunTheLoadedWindowCanCutAtEitherEndStaysInline() {
        let list = [update("a", "2026-12-04T18:00:00Z"), update("b", "2026-12-04T19:00:00Z"), text("t", "2026-12-04T20:00:00Z"), update("c", "2026-12-04T21:00:00Z"), update("d", "2026-12-04T21:30:00Z")]
        #expect(shape(list, cut: UpdateRuns.Cut(older: true, newer: false)) == ["row", "row", "row", "run:2"])
        #expect(shape(list, cut: UpdateRuns.Cut(older: false, newer: true)) == ["run:2", "row", "row", "row"])
        #expect(shape(list, cut: UpdateRuns.Cut(older: true, newer: true)) == ["row", "row", "row", "row", "row"])
        #expect(shape(list) == ["run:2", "row", "run:2"])
        #expect(UpdateRuns.windowRows == 200)
    }

    @Test func duplicatesByIdAreCountedOnce() {
        let a = update("same", "2026-12-04T18:00:00Z")
        #expect(shape([a, a, update("b", "2026-12-04T19:00:00Z")]) == ["run:2"])
        #expect(shape([a, a]) == ["row"])
    }

    @Test func anUpdateWithoutAUsableKindOrTitleOrOnATextRowIsAnOrdinaryRow() {
        let onText = ChatMessage(id: "x3", senderName: "A", body: "b", createdAt: date("2026-12-04T19:00:00Z"), mine: false, kind: "text", updateKind: "booking_moved", updateTitle: "Lesson moved")
        #expect(shape([update("x1", "2026-12-04T18:00:00Z", title: "  "), update("x2", "2026-12-04T18:30:00Z", kind: ""), onText, update("x4", "2026-12-04T19:30:00Z")]) == ["row", "row", "row", "row"])
        #expect(shape([update("x1", "2026-12-04T18:00:00Z", title: nil), update("x2", "2026-12-04T18:30:00Z", kind: nil)]) == ["row", "row"])
    }

    @Test func theRunKeyIsTheFirstRecordIdPlusTheCivilDateAndKeepsChronology() throws {
        let rows = UpdateRuns.group([update("first", "2026-12-04T18:00:00Z"), update("second", "2026-12-04T19:00:00Z")], calendar: calendar, cut: loaded)
        #expect(rows.count == 1)
        guard case .run(let run) = rows[0] else { Issue.record("expected a run"); return }
        #expect(run.key == "first:2026-12-04" && run.id == "first:2026-12-04" && rows[0].id == "run:first:2026-12-04")
        #expect(run.messages.map(\.id) == ["first", "second"])
    }

    @Test func datesBelongToTheLocalDayHeadingAndCountsStandAlone() {
        func heading(_ day: String, at instant: String) -> String {
            let today = ChatMessageTime.civilDay(date(instant), calendar: calendar)
            return UpdateRuns.chipLabel(day: day, calendar: calendar, today: today)
        }
        let now = "2026-12-04T22:30:00Z"
        #expect(UpdateRuns.label(count: 1) == "1 update")
        #expect(UpdateRuns.label(count: 3) == "3 updates")
        #expect(heading("2026-12-04", at: now) == "Today")
        #expect(heading("2026-12-03", at: now) == "Yesterday")
        #expect(heading("2026-12-02", at: now) == "Wed, Dec 2")
        #expect(heading("2025-12-31", at: now) == "Wed, Dec 31, 2025")
        #expect(heading("2026-12-04", at: "2026-12-05T07:59:00Z") == "Today")
        #expect(heading("2026-12-04", at: "2026-12-05T08:01:00Z") == "Yesterday")
        #expect(heading("2026-03-08", at: "2026-03-09T07:30:00Z") == "Yesterday")
        #expect(heading("2026-11-01", at: "2026-11-02T08:30:00Z") == "Yesterday")
    }

    @Test func theSummaryListsTheFirstThreeTitlesAndCountsTheRest() {
        #expect(UpdateRuns.summary(["A", "B"]) == "A, B")
        #expect(UpdateRuns.summary(["A", "B", "C"]) == "A, B, C")
        #expect(UpdateRuns.summary(["A", "B", "C", "D", "E"]) == "A, B, C +2")
    }

    @Test func identicalLabelsAreListedPerUpdateWithNoTimesGrouping() {
        #expect(UpdateRuns.summary(Array(repeating: "lesson booked", count: 22)) == "lesson booked, lesson booked, lesson booked +19")
    }

    @Test func messageTimeShowsOnlyTheTimeTodayAndKeepsTheTimeOnOlderRows() {
        let now = date("2026-12-04T22:30:00Z")
        #expect(ChatMessageTime.text(date("2026-12-04T17:40:00Z"), now: now, calendar: calendar) == "9:40 AM")
        #expect(ChatMessageTime.text(date("2026-12-03T17:40:00Z"), now: now, calendar: calendar) == "Dec 3, 9:40 AM")
        #expect(ChatMessageTime.text(date("2026-01-09T20:05:00Z"), now: now, calendar: calendar) == "Jan 9, 12:05 PM")
        #expect(ChatMessageTime.text(date("2025-12-31T23:59:00Z"), now: now, calendar: calendar) == "Dec 31, 2025, 3:59 PM")
        let afterMidnight = date("2026-12-05T08:10:00Z")
        #expect(ChatMessageTime.text(date("2026-12-05T07:50:00Z"), now: afterMidnight, calendar: calendar) == "Dec 4, 11:50 PM")
        #expect(ChatMessageTime.text(date("2026-12-05T08:05:00Z"), now: afterMidnight, calendar: calendar) == "12:05 AM")
        #expect(!ChatMessageTime.text(date("2026-12-04T17:40:00Z"), now: now, calendar: calendar).contains("\u{202F}"))
    }

    @Test func theUpdateObjectDecodesOnlyOnSystemRowsAndNeverFromTheBody() throws {
        func decode(_ json: String) throws -> ChatMessage { try VamoJSON.decoder().decode(ChatMessage.self, from: Data(json.utf8)) }
        let typed = try decode(#"{"id":"m1","senderName":"","body":"I moved it.","createdAt":"2026-12-04T18:00:00Z","mine":false,"kind":"system","update":{"kind":"booking_moved","title":"Lesson moved","action":null}}"#)
        #expect(typed.updateKind == "booking_moved" && typed.updateTitle == "Lesson moved" && UpdateRuns.isTypedUpdate(typed))
        let detailed = try decode(#"{"id":"m5","senderName":"","body":"b","createdAt":"2026-12-04T18:00:00Z","mine":false,"kind":"system","update":{"kind":"lesson_cancelled","title":"Cancelled","detail":"Weather · note"}}"#)
        #expect(detailed.updateDetail == "Weather · note")
        let noDetail = try decode(#"{"id":"m6","senderName":"","body":"b","createdAt":"2026-12-04T18:00:00Z","mine":false,"kind":"text","update":{"kind":"lesson_cancelled","detail":"Weather"}}"#)
        #expect(noDetail.updateDetail == nil)
        let onText = try decode(#"{"id":"m2","senderName":"A","body":"hi","createdAt":"2026-12-04T18:00:00Z","mine":false,"kind":"text","update":{"kind":"booking_moved","title":"Lesson moved"}}"#)
        #expect(onText.updateKind == nil && onText.updateTitle == nil && !UpdateRuns.isTypedUpdate(onText))
        let plain = try decode(#"{"id":"m3","senderName":"","body":"Maya booked a lesson.","createdAt":"2026-12-04T18:00:00Z","mine":false,"kind":"system","update":null}"#)
        #expect(plain.updateKind == nil && !UpdateRuns.isTypedUpdate(plain))
        let wrong = try decode(#"{"id":"m4","senderName":"","body":"b","createdAt":"2026-12-04T18:00:00Z","mine":false,"kind":"system","update":{"kind":5,"title":true}}"#)
        #expect(wrong.updateKind == nil && !UpdateRuns.isTypedUpdate(wrong))
    }

    @Test func ownFaceExistsOnlyForYourOwnTextRowsInAOneToOneAndIsGeneratedWhenThereIsNoPhoto() {
        let mine = ChatMessage(id: "m", senderName: "Maya Chen", body: "b", createdAt: Date(), mine: true, kind: "text", senderPhotoUrl: "/api/photos/pho_a", senderShownAs: .real)
        for kind in ["direct", "pair"] { #expect(ChatProfileTap.ownFace(mine, threadKind: kind) == .photo(name: "Maya Chen", url: "/api/photos/pho_a")) }
        for kind in ["offering", "event", "group", "mystery", ""] { #expect(ChatProfileTap.ownFace(mine, threadKind: kind) == .none) }
        let noPhoto = ChatMessage(id: "m", senderName: "Maya Chen", body: "b", createdAt: Date(), mine: true, kind: "text")
        #expect(ChatProfileTap.ownFace(noPhoto, threadKind: "direct") == .generated(name: "Maya Chen"))
        let theirs = ChatMessage(id: "m", senderName: "Alex", body: "b", createdAt: Date(), mine: false, kind: "text", senderPhotoUrl: "/x", senderShownAs: .real)
        #expect(ChatProfileTap.ownFace(theirs, threadKind: "direct") == .none)
        let system = ChatMessage(id: "m", senderName: "", body: "b", createdAt: Date(), mine: true, kind: "system")
        #expect(ChatProfileTap.ownFace(system, threadKind: "direct") == .none)
        #expect(ChatRowCopy.author(mine) == nil && ChatRowCopy.author(theirs) == "Alex")
    }

    @Test func theSettingsFaceIsTheAuthorizedPeerPortraitOrInitialsAndNeverForGroups() {
        func thread(_ kind: String, _ peer: ChatPeer?) -> Conversation.Thread { Conversation.Thread(id: "c", title: "T", kind: kind, peer: peer) }
        let shown = ChatPeer(label: "Alex Rivera", photoUrl: "/api/photos/pho_a", shownAs: .real)
        #expect(ChatPeerHeader.settingsFace(thread("direct", shown)) == .photo(name: "Alex Rivera", url: "/api/photos/pho_a"))
        #expect(ChatPeerHeader.settingsFace(thread("pair", ChatPeer(label: "Fran Lee", photoUrl: nil, shownAs: .real))) == .generated(name: "Fran Lee"))
        #expect(ChatPeerHeader.settingsFace(thread("direct", ChatPeer(label: "Alex Rivera", photoUrl: "/x", shownAs: .alias))) == .generated(name: "Alex Rivera"))
        #expect(ChatPeerHeader.settingsFace(thread("direct", ChatPeer(label: "  ", photoUrl: "/x", shownAs: .real))) == .none)
        #expect(ChatPeerHeader.settingsFace(thread("direct", nil)) == .none)
        for kind in ["offering", "event", "group", "mystery", ""] { #expect(ChatPeerHeader.settingsFace(thread(kind, shown)) == .none) }
    }

    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("InboxScreens.swift").path) ? candidate : nil
    }()

    private static func inbox() -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent("InboxScreens.swift"), encoding: .utf8)) ?? ""
    }

    private static func chatLook() -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent("ChatLook.swift"), encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test(.enabled(if: ChatRowsTests.appSources != nil)) func theOneToOneRowsAreWiredAndTheGroupBubblePathIsUntouched() {
        let inbox = Self.inbox()
        for token in ["let rows = DirectChat.isOneToOne(conversation.thread) ? directRows(conversation) : groupRows(conversation)",
                      "@State private var openRuns: Set<String> = []", "openRuns = []\n        loadedContext = nil",
                      "UpdateRuns.Cut(older: conversation.messages.count >= UpdateRuns.windowRows, newer: false)",
                      ".accessibilityIdentifier(\"conversation.updates\")", ".accessibilityValue(open ? \"Expanded\" : \"Collapsed\")", ".frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)",
                      "private func toggleRun(_ key: String) {\n        if openRuns.contains(key) { openRuns.remove(key) } else { openRuns.insert(key) }\n    }",
                      "if let author = ChatRowCopy.author(message) { Text(author).chatAuthorLook(mine: message.mine) }", "ChatMessageTime.text(message.createdAt, now: Date(), calendar: ChatMessageTime.calendar())",
                      ".accessibilityHidden(true)"] {
            #expect(inbox.contains(token), "\(token)")
        }
        #expect(!inbox.contains("if message.mine { ownFace(message, threadKind: threadKind) }") && !inbox.contains("private func ownFace("), "direct threads show no own avatar")
        #expect(inbox.contains("font(.caption2).foregroundStyle(EP.ink)"), "bubble timestamps are ink")
        let direct = Self.section(of: inbox, from: "    private func directRows(_ conversation: Conversation) -> [ChatRow] {", to: "    private func moveBubble(_ message: ChatMessage, threadKind: String) -> some View {")
        #expect(!direct.contains("Task {") && !direct.contains("session.api") && !direct.contains("pinMenu") && !direct.contains("contextMenu"))
        let group = Self.section(of: inbox, from: "    private func bubble(_ message: ChatMessage, threadKind: String) -> some View {", to: "    private func directRows(_ conversation: Conversation) -> [ChatRow] {")
        #expect(group.contains("ChatBubbleOrEditingLook(mine: message.mine, announcement: message.isAnnouncement") && group.contains(".contextMenu { pinMenu(message) }") && group.contains("if !message.mine { Text(ClassChats.authorWithParents(name: message.senderName, parents: message.parentOf)).font(.caption).foregroundStyle(EP.ink) }"))
        let lookAt = group.range(of: "ChatBubbleOrEditingLook(mine: message.mine, announcement: message.isAnnouncement"), menuAt = group.range(of: ".contextMenu { pinMenu(message) }")
        #expect(lookAt != nil && menuAt != nil && (lookAt?.lowerBound ?? group.endIndex) < (menuAt?.lowerBound ?? group.startIndex), "the bubble-or-announcement look comes before the pin context menu")
        #expect(!group.contains(".chatBubbleLook(") && group.components(separatedBy: "ChatBubbleOrEditingLook(").count - 1 == 1, "the group bubble uses only the bubble-or-announcement look, once")
        let lookSource = Self.chatLook()
        let modifier = Self.section(of: lookSource, from: "struct ChatBubbleOrAnnouncementLook: ViewModifier {", to: "struct ChatBubbleLook: ViewModifier {")
        #expect(modifier.contains("if announcement { content.modifier(AnnouncementBubbleLook()) } else { content.modifier(ChatBubbleLook(mine: mine)) }"), "an ordinary message keeps ChatBubbleLook and only an announcement takes the announcement look")
        #expect(lookSource.contains("func chatBubbleOrAnnouncementLook(mine: Bool, announcement: Bool) -> some View { modifier(ChatBubbleOrAnnouncementLook(mine: mine, announcement: announcement)) }") && lookSource.contains("func chatBubbleLook(mine: Bool) -> some View { modifier(ChatBubbleLook(mine: mine)) }"))
        let directText = Self.section(of: inbox, from: "    private func directBubble(_ message: ChatMessage, threadKind: String) -> some View {", to: "\n    }\n")
        #expect(!directText.isEmpty && directText.components(separatedBy: "private func ").count - 1 == 1 && directText.contains("ChatRowWidth(kind: .message(mine: message.mine)) {") && !directText.contains(".frame(maxWidth: .infinity, alignment: message.mine ? .trailing : .leading)"), "the slice is exactly the direct bubble function")
        #expect(directText.contains("ChatBubbleOrEditingLook(mine: message.mine, announcement: false") && !directText.contains("pinMenu") && !directText.contains("isAnnouncement"), "direct bubbles still use the plain look with no announcement or pin affordance")
        #expect(inbox.components(separatedBy: "GroupContext.live(").count - 1 == 2)
    }

    @Test(.enabled(if: ChatRowsTests.appSources != nil)) func theSettingsHeaderIsOneRowPortraitThenSettingsOverThePeerAndTheActionsAreUntouched() {
        let inbox = Self.inbox()
        let settings = Self.section(of: inbox, from: "private struct DirectSettingsScreen: View {", to: "private struct GroupTitleView: View {")
        #expect(settings.contains("EPPageHeader(title: GroupChatCopy.settings, back: { dismiss() }, subtitle: confirmName, titleSize: 28, titleWeight: .bold)"), "16 wears the page bar with the peer subtitle")
        #expect(settings.contains("private var confirmName: String { DirectChat.settingsSubtitle(thread) ?? thread.title }"))
        for kept in ["Text(\"Mute\")", "SwitchButton(on: muteFlip.shown", "ForEach(available, id: \\.self) { action in", "backLabel: DirectActionCopy.cancel", ".task(id: actionTaskID) { await runAction(actionTaskID) }"] {
            #expect(settings.contains(kept), "\(kept)")
        }
    }
}

struct GroupOwnFaceTests {
    private let current = GroupContext(userId: "usr_a", threadId: "cnv_1", signInGeneration: 1)
    private let calendar = ChatMessageTime.calendar(TimeZone(identifier: "America/Los_Angeles")!)
    private let loaded = UpdateRuns.Cut(older: false, newer: false)

    private func date(_ iso: String) -> Date { ISO8601DateFormatter().date(from: iso)! }

    private func text(_ id: String, _ at: String, mine: Bool = false) -> ChatMessage {
        ChatMessage(id: id, senderName: "Alex Rivera", body: "Hello", createdAt: date(at), mine: mine, kind: "text")
    }

    private func update(_ id: String, _ at: String, title: String? = "Lesson moved", kind: String? = "booking_moved") -> ChatMessage {
        ChatMessage(id: id, senderName: "", body: "I moved a lesson.", createdAt: date(at), mine: false, kind: "system", updateKind: kind, updateTitle: title)
    }

    private func own(kind: String? = "text", shownAs: ChatShownAs? = .real, photo: String? = "https://cdn.example/me.jpg", name: String = "Alex Rivera", mine: Bool = true) -> ChatMessage {
        ChatMessage(id: "m", senderName: name, body: "Hi", createdAt: Date(timeIntervalSince1970: 1), mine: mine, kind: kind, senderPhotoUrl: photo, senderShownAs: shownAs)
    }

    @Test func theOneToOneOwnFaceStaysOneToOneOnly() {
        #expect(ChatProfileTap.ownFace(own(), threadKind: "group") == .none)
        #expect(ChatProfileTap.ownFace(own(), threadKind: "direct") != .none)
    }

    @Test func theNextPinHasAnAccessibleLabelAndTheCounterAsItsValue() {
        #expect(GroupDetailsCopy.nextPinLabel == "Next pin")
        #expect(GroupDetailsCopy.pinPosition(index: 0, count: 2) == "1 of 2" && GroupDetailsCopy.pinPosition(index: 1, count: 2) == "2 of 2")
        #expect(GroupDetailsCopy.pinCounter(index: 0, count: 2) == "Pin 1 of 2" && GroupDetailsCopy.pinCounter(index: 1, count: 2) == "Pin 2 of 2")
    }

    @Test func threeSameDayUpdatesCollapseToOneRowWhoseExpansionShowsAllThreeLines() {
        let rows = UpdateRuns.group([update("a", "2026-12-04T18:00:00Z"), update("b", "2026-12-04T19:00:00Z"), update("c", "2026-12-04T20:00:00Z")], calendar: calendar, cut: loaded)
        #expect(rows.count == 1)
        guard case .run(let run) = rows[0] else { Issue.record("expected a run"); return }
        #expect(run.messages.count == 3)
        #expect(UpdateRuns.label(count: run.messages.count) == "3 updates")
    }

    @Test func onlyTheFirstInvitePerBookingKeepsTheCard() {
        func invite(_ id: String, booking: String?) -> ChatMessage {
            ChatMessage(id: id, senderName: "", body: "Invite.", createdAt: date("2026-12-04T18:00:00Z"), mine: false, kind: "system", updateKind: "invite", updateBookingId: booking)
        }
        let plain = ChatMessage(id: "m4", senderName: "Alex Rivera", body: "Hello", createdAt: date("2026-12-04T18:00:00Z"), mine: false, kind: "text")
        let first = ChatRowCopy.firstInviteIds(messages: [invite("m1", booking: "b1"), invite("m2", booking: "b1"), invite("m3", booking: "b2"), plain])
        #expect(first == ["m1", "m3"])
        #expect(ChatRowCopy.firstInviteIds(messages: [invite("m1", booking: nil)]) == ["m1"])
    }

    @Test func onlyTheFirstMovePerChangeKeepsTheCard() throws {
        func move(_ id: String, change: String) throws -> ChatMessage {
            let card = try VamoJSON.decoder().decode(MoveCard.self, from: Data("{\"changeId\":\"\(change)\",\"answerBy\":\"2026-12-04T18:00:00Z\"}".utf8))
            return ChatMessage(id: id, senderName: "", body: "Moved.", createdAt: date("2026-12-04T18:00:00Z"), mine: false, kind: "system", updateKind: "change_request", updateTitle: "Moved", moveCard: card)
        }
        #expect(try ChatRowCopy.firstMoveIds(messages: [move("m1", change: "chg_1"), move("m2", change: "chg_1"), move("m3", change: "chg_2")]) == ["m1", "m3"])
    }
}
