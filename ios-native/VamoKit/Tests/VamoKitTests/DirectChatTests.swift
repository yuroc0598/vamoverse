import Foundation
import Testing
@testable import VamoKit

struct DirectChatTests {
    private func read(_ file: String) throws -> Conversation {
        try FixtureTests.decode(try #require(FixtureTests.fixtures.first { $0.file == file }, "missing \(file)").data, as: Conversation.self)
    }

    private func thread(kind: String, title: String = "Alex Rivera", muted: Bool? = nil, coach: Bool? = nil) -> Conversation.Thread {
        Conversation.Thread(id: "cnv_1", title: title, kind: kind, subtitle: nil, muted: muted, coach: coach)
    }

    @Test func aOneToOneThreadOffersSettingsWithOnlyTheBinaryMuteRowWhenTheMuteStateIsKnown() {
        for kind in ["direct", "pair"] {
            let t = thread(kind: kind)
            #expect(DirectChat.menu(t, muted: false) == [.settings] && DirectChat.menu(t, muted: true) == [.settings])
            #expect(DirectChat.settingsRows(t, muted: false) == [.mute(muted: false)] && DirectChat.settingsRows(t, muted: true) == [.mute(muted: true)])
            #expect(DirectChat.hasMuteRow(t, muted: true))
        }
    }

    @Test func withoutAnAuthoritativeMuteStateThereIsNoMuteRowButMoreStillOffersSettingsForTheReportRow() {
        let t = thread(kind: "direct", coach: false)
        #expect(DirectChat.settingsRows(t, muted: nil).isEmpty && !DirectChat.hasMuteRow(t, muted: nil))
        #expect(DirectChat.actions(t) == [.report] && DirectChat.menu(t, muted: nil) == [.settings])
    }

    @Test func groupAndUnknownKindsNeverGetTheOneToOneMenuAndOneToOneNeverGetsTheGroupMenu() {
        for kind in ["offering", "event", "group", "mystery", ""] {
            let t = thread(kind: kind)
            #expect(DirectChat.menu(t, muted: false).isEmpty && DirectChat.settingsRows(t, muted: false).isEmpty && DirectChat.settingsSubtitle(t) == nil)
        }
        for kind in ["direct", "pair"] {
            let t = thread(kind: kind, muted: false, coach: false)
            #expect(GroupChat.header(t) == nil && GroupChat.menu(t, membership: GroupMembership(showName: false, canLeave: true), muted: false).isEmpty)
            #expect(GroupChat.settingsRows(t, membership: GroupMembership(showName: false), muted: false).isEmpty)
        }
    }

    @Test func theOneToOneMenuHasNoDetailsLeaveOrIdentityRowAndItsOnlySettingsRowsAreMuteThenTheSafetyActions() {
        let t = thread(kind: "direct", muted: false, coach: true)
        #expect(DirectChat.menu(t, muted: false) == [DirectMenuItem.settings])
        let rows = DirectChat.settingsRows(t, muted: false)
        #expect(rows == [.mute(muted: false)] && !rows.contains { if case .showName = $0 { true } else { false } })
    }

    @Test func theSettingsSubtitleIsTheAuthorizedThreadTitleOfTheOtherPerson() {
        #expect(DirectChat.settingsSubtitle(thread(kind: "direct", title: "  Alex Rivera ")) == "Alex Rivera")
        #expect(DirectChat.settingsSubtitle(thread(kind: "pair", title: "Maya Chen")) == "Maya Chen")
        #expect(DirectChat.settingsSubtitle(thread(kind: "direct", title: "   ")) == nil)
    }

    @Test func theGroupSwipeToastCopyIsNeverUsedForOneToOneFeedback() {
        #expect(ChatList.muteToast(muted: true).contains("group"))
        #expect(DirectChat.muteFeedback(muted: true) == nil && DirectChat.muteFeedback(muted: false) == nil)
    }

    @Test func recordedOneToOneFixturesDecodeWithAKnownMuteStateAndGetTheSingleSettingsItem() throws {
        var checked = 0
        for role in ["coach", "player", "parent"] {
            let conversation = try read("messages.read.\(role).json")
            #expect(ChatList.oneToOneKinds.contains(conversation.thread.kind))
            #expect(conversation.thread.muted != nil)
            #expect(DirectChat.menu(conversation.thread, muted: conversation.thread.muted) == [.settings])
            #expect(DirectChat.settingsRows(conversation.thread, muted: conversation.thread.muted) == [.mute(muted: conversation.thread.muted ?? true)])
            checked += 1
        }
        #expect(checked == 3)
    }

    @Test func theSameMuteMachineStateAndGatesServeTheOneToOneScreen() {
        var state = MuteState()
        let first = state.begin()
        let applied = state.read(false, token: first)
        #expect(applied && state.value == false)
        #expect(DirectChat.settingsRows(thread(kind: "direct"), muted: state.value) == [.mute(muted: false)])
        var machine = MuteMachine()
        let tap = machine.tap(true, context: GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 1))
        #expect(tap.call == true)
        let ticket = machine.dispatch(id: 1, current: GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 1), cancelled: false)
        #expect(ticket?.wanted == true)
        let done = machine.succeeded(id: 1, muted: true)
        #expect(done.applied == true && done.refresh)
        if let muted = done.applied { state.applied(muted) }
        #expect(DirectChat.settingsRows(thread(kind: "direct"), muted: state.value) == [.mute(muted: true)])
        let sameUser = GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 2)
        #expect(!sameUser.accepts(GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 3)))
        #expect(!sameUser.accepts(GroupContext(userId: "usr_maya", threadId: "cnv_2", signInGeneration: 2)))
    }

    @Test func cantSendDecodesOnlyAsAStringAndAnythingElseIsNil() throws {
        func thread(_ extra: String) throws -> Conversation.Thread {
            try VamoJSON.decoder().decode(Conversation.self, from: Data(#"{"thread":{"id":"c","title":"T","kind":"direct"\#(extra)},"messages":[]}"#.utf8)).thread
        }
        #expect(try thread(#","cantSend":"You blocked Alex Rivera.""#).cantSend == "You blocked Alex Rivera.")
        #expect(try thread("").cantSend == nil && (try thread(#","cantSend":null"#).cantSend == nil))
        #expect(try thread(#","cantSend":5"#).cantSend == nil && (try thread(#","cantSend":true"#).cantSend == nil))
    }

    @Test func aRestrictedOneToOneKeepsReadableHistoryAndShowsTheServersOwnCopyInsteadOfTheComposer() throws {
        let cases: [(file: String, copy: String)] = [
            ("messages.read.player.restricted-you-blocked.json", "You blocked "),
            ("messages.read.player.restricted-coach-blocked.json", "You can’t message "),
            ("messages.read.coach.restricted-you-blocked.json", "You blocked "),
            ("messages.read.coach.restricted-cant-message.json", "You can’t message "),
        ]
        for item in cases {
            let conversation = try read(item.file)
            #expect(!conversation.messages.isEmpty, "\(item.file) history stays readable")
            let footer = DirectChat.footer(conversation.thread)
            guard case .restricted(let text) = footer else { Issue.record("\(item.file) should be restricted"); continue }
            #expect(text == conversation.thread.cantSend && text.contains(item.copy), "\(item.file)")
            #expect(DirectChat.menu(conversation.thread, muted: conversation.thread.muted) == [.settings], "mute stays reachable on \(item.file)")
        }
    }

    @Test func aPairBlockedReporterSeesTheReporterLineInsteadOfTheServerCopy() throws {
        let conversation = try read("messages.read.player.restricted-pair-reported.json")
        #expect(!conversation.messages.isEmpty, "history stays readable")
        #expect(conversation.thread.pairBlocked == true)
        #expect(DirectChat.restriction(conversation.thread) == "You reported Dave Kim. You can't message, book or invite each other.")
        #expect(DirectChat.footer(conversation.thread) == .restricted("You reported Dave Kim. You can't message, book or invite each other."))
    }

    @Test func theComposerReturnsWhenTheServerReportsNoRestriction() throws {
        let free = try read("messages.read.player.direct.json")
        #expect(free.thread.cantSend == nil && DirectChat.footer(free.thread) == .composer)
        for role in ["coach", "player", "parent"] {
            let conversation = try read("messages.read.\(role).json")
            #expect(DirectChat.footer(conversation.thread) == .composer)
        }
        #expect(DirectChat.footer(thread(kind: "direct")) == .composer)
        #expect(DirectChat.footer(Conversation.Thread(id: "c", title: "T", kind: "direct", cantSend: "   ")) == .composer)
    }

    @Test func theRestrictionTextNeverNamesWhoBlockedWhomBeyondTheServersOwnWordsAndAddsNoActions() throws {
        let a = try read("messages.read.player.restricted-you-blocked.json")
        let b = try read("messages.read.coach.restricted-cant-message.json")
        guard case .restricted(let youBlocked) = DirectChat.footer(a.thread), case .restricted(let cant) = DirectChat.footer(b.thread) else { Issue.record("expected restricted"); return }
        #expect(youBlocked != cant)
        #expect(DirectChat.menu(a.thread, muted: a.thread.muted) == [.settings] && DirectChat.settingsRows(a.thread, muted: a.thread.muted) == [.mute(muted: a.thread.muted ?? true)])
    }

    @Test func groupThreadsWithAServerRestrictionShowTheNoticeInsteadOfTheComposerAndOthersKeepTheirComposer() throws {
        let announcement = try read("messages.read.player.created-group-announcement.json")
        #expect(announcement.thread.cantSend != nil && ChatList.isGroup(announcement.thread.kind))
        #expect(DirectChat.restriction(announcement.thread) == GroupChatCopy.coachPostsHere && DirectChat.footer(announcement.thread) == .restricted(GroupChatCopy.coachPostsHere))
    }

    @Test func theRestrictionIsReturnedVerbatimAndTrimmingOnlyDecidesWhetherItIsEmpty() {
        let padded = "  You blocked Alex Rivera. You can’t message, book or invite each other.\n"
        let thread = Conversation.Thread(id: "c", title: "Alex Rivera", kind: "direct", cantSend: padded)
        #expect(DirectChat.restriction(thread) == padded)
        #expect(DirectChat.footer(thread) == .restricted(padded))
        let unicode = "Alex Rivera isn’t taking bookings or messages from you."
        #expect(DirectChat.restriction(Conversation.Thread(id: "c", title: "T", kind: "pair", cantSend: unicode)) == unicode)
        for blank in ["", " ", "\n\t  "] {
            #expect(DirectChat.restriction(Conversation.Thread(id: "c", title: "T", kind: "direct", cantSend: blank)) == nil)
        }
        #expect(DirectChat.restriction(Conversation.Thread(id: "c", title: "T", kind: "event", cantSend: padded)) == padded, "a group shows another server reason verbatim")
        #expect(DirectChat.restriction(Conversation.Thread(id: "c", title: "T", kind: "mystery", cantSend: padded)) == nil, "an unsupported kind stays untouched")
    }
}
