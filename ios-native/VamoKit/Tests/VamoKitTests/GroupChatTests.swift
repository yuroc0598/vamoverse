import Foundation
import Testing
@testable import VamoKit

struct GroupChatTests {
    private func read(_ file: String) throws -> Conversation {
        try FixtureTests.decode(try #require(FixtureTests.fixtures.first { $0.file == file }, "missing \(file)").data, as: Conversation.self)
    }

    private func members(_ file: String) throws -> GroupMembership {
        try FixtureTests.decode(try #require(FixtureTests.fixtures.first { $0.file == file }, "missing \(file)").data, as: GroupMembership.self)
    }

    private func thread(kind: String = "event", title: String = "Winter Junior Camp", subtitle: String? = "Dec 21–23", muted: Bool? = nil, coach: Bool? = nil, nextOccurrenceSessionId: String? = nil, sessionId: String? = nil) -> Conversation.Thread {
        Conversation.Thread(id: "cnv_1", title: title, kind: kind, subtitle: subtitle, muted: muted, coach: coach, nextOccurrenceSessionId: nextOccurrenceSessionId, sessionId: sessionId)
    }

    @Test func anOlderThreadWithMissingOrMalformedFieldsDecodesButNothingBecomesAGuess() throws {
        let json = #"{"thread":{"id":"cnv_1","title":"Alex Rivera","kind":"direct"},"messages":[]}"#
        let conversation = try VamoJSON.decoder().decode(Conversation.self, from: Data(json.utf8))
        #expect(conversation.thread.subtitle == nil && conversation.thread.muted == nil && conversation.thread.coach == nil)
        let odd = #"{"thread":{"id":"c","title":"T","kind":"event","subtitle":5,"muted":"yes","coach":null,"future":{"x":1}},"messages":[]}"#
        let tolerant = try VamoJSON.decoder().decode(Conversation.self, from: Data(odd.utf8))
        #expect(tolerant.thread.subtitle == nil && tolerant.thread.muted == nil && tolerant.thread.coach == nil)
        let membership = try VamoJSON.decoder().decode(GroupMembership.self, from: Data(#"{"members":[],"muted":"no","canLeave":1}"#.utf8))
        #expect(membership.muted == nil && membership.showName == nil && membership.canLeave == nil && membership.leaveReason == nil)
    }

    @Test func groupFixturesDecodeTheFieldsTheHeaderAndMenuNeed() throws {
        let host = try read("messages.read.coach.group.json")
        #expect(host.thread.kind == "event" && host.thread.coach == true && host.thread.subtitle == "Dec 28, 2026 – Jan 1, 2027")
        let created = try read("messages.read.player.created-group.json")
        #expect(created.thread.kind == "group" && created.thread.coach == false && created.thread.subtitle == "1 player" && created.thread.muted == false)
        let parent = try read("messages.read.parent.group.json")
        #expect(parent.thread.coach == false && parent.thread.subtitle != nil)
        let past = try read("messages.read.coach.past-group.json")
        #expect(past.thread.kind == "offering" && past.thread.subtitle == "Thu 9 AM · 0 kids")
    }

    @Test func onlyTheCoachOfAGroupWithAKnownModeGetsTheWhoCanSendChoiceAndTheModeDecodesOnlyWhenValid() throws {
        func thread(kind: String = "offering", coach: Bool?, mode: String?) -> Conversation.Thread { Conversation.Thread(id: "c", title: "Clinic", kind: kind, coach: coach, mode: mode) }
        #expect(GroupChat.canSetMode(thread(coach: true, mode: "chat")) && GroupChat.canSetMode(thread(coach: true, mode: "announcement")))
        #expect(!GroupChat.canSetMode(thread(coach: false, mode: "chat")) && !GroupChat.canSetMode(thread(coach: nil, mode: "chat")))
        #expect(!GroupChat.canSetMode(thread(coach: true, mode: nil)) && !GroupChat.canSetMode(thread(kind: "direct", coach: true, mode: "chat")))
        func decoded(_ mode: String) throws -> Conversation.Thread {
            try VamoJSON.decoder().decode(Conversation.self, from: Data(#"{"thread":{"id":"c","title":"T","kind":"offering","coach":true\#(mode)},"messages":[]}"#.utf8)).thread
        }
        #expect(try decoded(#","mode":"announcement""#).mode == "announcement" && decoded(#","mode":"chat""#).mode == "chat")
        #expect(try decoded(#","mode":"open""#).mode == nil && decoded(#","mode":5"#).mode == nil && decoded("").mode == nil)
        #expect(Call<ThreadModeInput, ThreadModeResult>.setThreadMode.operation.name == "setThreadMode")
        let sent = try JSONSerialization.jsonObject(with: JSONEncoder().encode(ThreadModeInput(threadId: "cnv_1", mode: "announcement"))) as? [String: String]
        #expect(sent == ["threadId": "cnv_1", "mode": "announcement"])
        #expect(GroupChatCopy.whoCanPost == "Who can post" && GroupChatCopy.everyone == "Everyone" && GroupChatCopy.onlyMe == "Only you")
        #expect(GroupChatCopy.postingValue("chat") == "Everyone" && GroupChatCopy.postingValue("announcement") == "Only you")
    }

    @Test func theChatDetailsEntryMapsAGroupThreadToItsNextUpcomingOccurrenceForTheCoachOnly() {
        #expect(EventDetailsLink.sessionId(for: thread(kind: "offering", coach: true, nextOccurrenceSessionId: "ses_9", sessionId: "ses_8"), coachSide: true) == "ses_9")
        #expect(EventDetailsLink.sessionId(for: thread(kind: "event", coach: true, nextOccurrenceSessionId: "ses_9", sessionId: "ses_8"), coachSide: true) == "ses_9")
        #expect(EventDetailsLink.sessionId(for: thread(kind: "group", coach: true, nextOccurrenceSessionId: "ses_9", sessionId: "ses_8"), coachSide: true) == "ses_9")
        #expect(EventDetailsLink.sessionId(for: thread(kind: "offering", coach: true, nextOccurrenceSessionId: "ses_9"), coachSide: false) == nil)
        #expect(EventDetailsLink.sessionId(for: thread(kind: "offering", coach: true), coachSide: true) == nil)
        #expect(EventDetailsLink.sessionId(for: thread(kind: "offering", coach: true, nextOccurrenceSessionId: "  "), coachSide: true) == nil)
        #expect(EventDetailsLink.sessionId(for: thread(kind: "direct", coach: false, nextOccurrenceSessionId: "ses_9"), coachSide: true) == nil)
        #expect(EventDetailsLink.sessionId(for: thread(kind: "pair", coach: false, nextOccurrenceSessionId: "ses_9"), coachSide: true) == nil)
        #expect(EventDetailsLink.sessionId(for: thread(kind: "offering", coach: true, nextOccurrenceSessionId: "ses_9"), coachSide: true) == nil)
    }

    @Test func theThreadWireDecodesTheNextUpcomingOccurrenceTolerantly() throws {
        func decode(_ extra: String) throws -> Conversation.Thread {
            try VamoJSON.decoder().decode(Conversation.self, from: Data(#"{"thread":{"id":"c","title":"T","kind":"offering"\#(extra)},"messages":[]}"#.utf8)).thread
        }
        #expect(try decode(#","nextOccurrenceSessionId":"ses_9""#).nextOccurrenceSessionId == "ses_9")
        #expect(try decode("").nextOccurrenceSessionId == nil)
        #expect(try decode(#","nextOccurrenceSessionId":9"#).nextOccurrenceSessionId == nil)
    }

    @Test func eachSettingsWriteIsDispatchedOnlyWhileTheLatestMembershipAndRoleStillAllowIt() throws {
        func membership(showName: Bool? = false, warning: Bool? = false, canLeave: Bool? = true, reason: String? = nil) -> GroupMembership {
            GroupMembership(muted: nil, showName: showName, canLeave: canLeave, leaveReason: reason, showNameParentWarning: warning)
        }
        let member = Conversation.Thread(id: "c", title: "Clinic", kind: "offering", coach: false, mode: "chat")
        let coach = Conversation.Thread(id: "c", title: "Clinic", kind: "offering", coach: true, mode: "chat")
        #expect(GroupChat.canDispatchShowName(true, membership: membership()) && !GroupChat.canDispatchShowName(false, membership: membership()))
        #expect(GroupChat.canDispatchShowName(false, membership: membership(showName: true)) && !GroupChat.canDispatchShowName(true, membership: membership(showName: true)))
        #expect(!GroupChat.canDispatchShowName(true, membership: nil) && !GroupChat.canDispatchShowName(true, membership: membership(showName: nil)) && !GroupChat.canDispatchShowName(true, membership: membership(warning: nil)))
        #expect(GroupChat.canDispatchShowName(true, confirmedWarning: false, membership: membership(warning: false)))
        #expect(!GroupChat.canDispatchShowName(true, confirmedWarning: false, membership: membership(warning: true)))
        #expect(!GroupChat.canDispatchShowName(true, confirmedWarning: true, membership: membership(warning: false)))
        #expect(GroupChat.canDispatchShowName(true, confirmedWarning: true, membership: membership(warning: true)))
        #expect(!GroupChat.canDispatchShowName(true, confirmedWarning: false, membership: membership(showName: true)) && !GroupChat.canDispatchShowName(true, confirmedWarning: false, membership: nil))
        #expect(GroupChat.canDispatchLeave(member, membership: membership()))
        #expect(!GroupChat.canDispatchLeave(member, membership: nil) && !GroupChat.canDispatchLeave(coach, membership: membership()))
        #expect(!GroupChat.canDispatchLeave(member, membership: membership(canLeave: false, reason: GroupChatCopy.serverBookedReason)))
        #expect(!GroupChat.canDispatchLeave(member, membership: membership(canLeave: false, reason: "Something else")) && !GroupChat.canDispatchLeave(member, membership: membership(canLeave: nil)))
        #expect(GroupChat.canDispatchMode(coach, value: "announcement", shown: "chat") && GroupChat.canDispatchMode(coach, value: "chat", shown: nil))
        #expect(!GroupChat.canDispatchMode(coach, value: "chat", shown: "chat") && !GroupChat.canDispatchMode(coach, value: "open", shown: "chat"))
        #expect(!GroupChat.canDispatchMode(member, value: "announcement", shown: "chat"))
        #expect(!GroupChat.canDispatchMode(Conversation.Thread(id: "c", title: "Clinic", kind: "offering", coach: true, mode: nil), value: "chat", shown: nil))
        #expect(GroupChat.isDenial(APIError(code: "forbidden", message: "no", status: 403)) && GroupChat.isDenial(APIError(code: "not_found", message: "no", status: 404)))
        #expect(!GroupChat.isDenial(APIError(code: "network", message: "no", status: 0)) && !GroupChat.isDenial(APIError(code: "server", message: "no", status: 500)))
    }

    @Test func showingYourNameDispatchesDirectlyWithNoConfirmStep() {
        func membership(showName: Bool? = false, warning: Bool? = false) -> GroupMembership {
            GroupMembership(muted: nil, showName: showName, canLeave: nil, leaveReason: nil, showNameParentWarning: warning)
        }
        #expect(GroupChat.canDispatchShowName(true, membership: membership()))
        #expect(GroupChat.canDispatchShowName(true, membership: membership(warning: true)))
        #expect(GroupChat.canDispatchShowName(false, membership: membership(showName: true)))
    }

    @Test func aConfirmationOpenedForOneViewerOrThreadIsRefusedForAnyOtherOrAfterSignInChanges() {
        let opened = GroupContext(userId: "usr_a", threadId: "cnv_1", signInGeneration: 1)
        #expect(opened.accepts(GroupContext(userId: "usr_a", threadId: "cnv_1", signInGeneration: 1)))
        #expect(!opened.accepts(GroupContext(userId: "usr_b", threadId: "cnv_1", signInGeneration: 1)))
        #expect(!opened.accepts(GroupContext(userId: "usr_a", threadId: "cnv_2", signInGeneration: 1)))
        #expect(!opened.accepts(GroupContext(userId: "usr_a", threadId: "cnv_1", signInGeneration: 2)))
        #expect(!opened.accepts(GroupContext(userId: nil, threadId: "cnv_1", signInGeneration: 1)))
        #expect(!GroupContext(userId: nil, threadId: "cnv_1", signInGeneration: 1).accepts(opened))
    }

    @Test func oneToOneThreadsGetNoGroupHeaderMenuOrSettings() throws {
        var oneToOne = 0
        for role in ["coach", "hitter", "player", "parent"] {
            let conversation = try read("messages.read.\(role).json")
            if ChatList.isGroup(conversation.thread.kind) {
                #expect(GroupChat.header(conversation.thread) != nil)
                continue
            }
            oneToOne += 1
            #expect(GroupChat.header(conversation.thread) == nil)
            #expect(GroupChat.menu(conversation.thread, membership: nil, muted: false).isEmpty)
            #expect(GroupChat.settingsRows(conversation.thread, membership: nil, muted: false).isEmpty)
        }
        #expect(oneToOne >= 3)
        for kind in ["direct", "pair"] {
            let t = thread(kind: kind, subtitle: "x", muted: false, coach: false)
            let m = GroupMembership(muted: false, showName: false, canLeave: true)
            #expect(GroupChat.header(t) == nil && GroupChat.menu(t, membership: m, muted: false).isEmpty && GroupChat.settingsRows(t, membership: m, muted: false).isEmpty && !GroupChat.hasMuteRow(t, membership: m, muted: false))
        }
    }

    @Test func theHeaderIsTheGroupTitleAndOneAuthorizedSubtitleLineWithUnitsIntact() {
        #expect(GroupChat.header(thread(kind: "offering", title: "Junior Development", subtitle: "Tue/Thu 4 PM · 8 kids")) == GroupHeader(title: "Junior Development", subtitle: "Tue/Thu 4 PM · 8 kids"))
        #expect(GroupChat.header(thread(kind: "group", title: "Saturday hitters", subtitle: "1 player")) == GroupHeader(title: "Saturday hitters", subtitle: "1 player"))
        #expect(GroupChat.header(thread(subtitle: "  Dec 21–23  "))?.subtitle == "Dec 21–23")
        #expect(GroupChat.header(thread(subtitle: nil))?.subtitle == nil && GroupChat.header(thread(subtitle: "   "))?.subtitle == nil)
        #expect(GroupChat.header(thread(kind: "direct", title: "Alex Rivera", subtitle: nil)) == nil)
        #expect(GroupChat.header(thread(kind: "pair", subtitle: "x")) == nil && GroupChat.header(thread(kind: "mystery")) == nil)
    }

    @Test func aHostKeepsTheMenuWithSettingsOnlyAndNeverSeesLeaveOrDisplayIdentity() {
        let host = thread(coach: true)
        #expect(GroupChat.menu(host, membership: nil, muted: false) == [.settings])
        #expect(GroupChat.menu(host, membership: GroupMembership(showName: true, canLeave: true), muted: false) == [.settings])
        #expect(GroupChat.menu(host, membership: GroupMembership(canLeave: false, leaveReason: GroupChatCopy.serverBookedReason), muted: true) == [.settings])
        #expect(GroupChat.settingsRows(host, membership: GroupMembership(muted: false, showName: true), muted: false) == [.mute(muted: false)])
    }

    @Test func aMemberWhoCanLeaveSeesAnEnabledLeaveRow() {
        let member = thread(kind: "group", coach: false)
        #expect(GroupChat.menu(member, membership: GroupMembership(showName: false, canLeave: true), muted: false) == [.settings, .leave(enabled: true, note: nil)])
    }

    @Test func aBookedMemberSeesADisabledLeaveRowWithTheExactApprovedNote() throws {
        let booked = try members("messages.members.player.group.json")
        #expect(booked.canLeave == false && booked.leaveReason == GroupChatCopy.serverBookedReason)
        let member = thread(coach: false)
        #expect(GroupChat.menu(member, membership: booked, muted: false) == [.settings, .leave(enabled: false, note: "You can leave after your last booking ends.")])
        #expect(GroupChatCopy.leaveDisabledNote == "You can leave after your last booking ends.")
        let parent = try members("messages.members.parent.group.json")
        #expect(GroupChat.menu(member, membership: parent, muted: false) == [.settings, .leave(enabled: false, note: GroupChatCopy.leaveDisabledNote)])
    }

    @Test func theBookedNoteAppearsOnlyForTheServerBookedStateNotForAnyOtherRefusal() {
        let member = thread(coach: false)
        for reason in ["You can’t leave this chat.", "Something else", "", "you can leave once you’re not booked in it."] {
            let items = GroupChat.menu(member, membership: GroupMembership(canLeave: false, leaveReason: reason), muted: false)
            #expect(!items.contains { if case .leave = $0 { true } else { false } })
        }
        #expect(GroupChat.menu(member, membership: GroupMembership(canLeave: false, leaveReason: nil), muted: false) == [.settings])
    }

    @Test func memberControlsNeedAuthoritativeEligibilityAndCurrentState() {
        let unknownRole = thread(coach: nil)
        let known = GroupMembership(showName: false, canLeave: true)
        #expect(GroupChat.menu(unknownRole, membership: known, muted: false) == [.settings])
        #expect(GroupChat.settingsRows(unknownRole, membership: known, muted: false) == [.mute(muted: false)])
        let member = thread(coach: false)
        #expect(GroupChat.menu(member, membership: nil, muted: nil).isEmpty)
        #expect(GroupChat.settingsRows(member, membership: nil, muted: nil).isEmpty)
        #expect(GroupChat.settingsRows(member, membership: GroupMembership(showName: nil), muted: nil).isEmpty)
        #expect(GroupChat.menu(member, membership: GroupMembership(showName: nil, canLeave: nil), muted: true) == [.settings])
        #expect(GroupChat.menu(member, membership: GroupMembership(canLeave: nil, leaveReason: GroupChatCopy.serverBookedReason), muted: true) == [.settings])
        #expect(GroupChat.menu(thread(coach: nil), membership: GroupMembership(), muted: nil).isEmpty)
    }

    @Test func membershipFixturesDecodeForHostBookedAndCreatedGroups() throws {
        let host = try members("messages.members.coach.group.json")
        #expect(host.canLeave == false && host.leaveReason == nil)
        let created = try members("messages.members.player.created-group.json")
        #expect(created.canLeave == true && created.leaveReason == nil && created.showName == false && created.muted == false)
        let shown = try members("messages.members.player.created-group-shown.json")
        #expect(shown.showName == true && shown.muted == false)
        let muted = try members("messages.members.player.created-group-muted.json")
        #expect(muted.muted == true && muted.showName == true)
    }

    @Test func theMutedStateComesFromOneSourceNeverFromTheMembershipRead() {
        let member = thread(kind: "group", muted: true, coach: false)
        let staleMembers = GroupMembership(muted: false, showName: true)
        #expect(GroupChat.settingsRows(member, membership: staleMembers, muted: true) == [.mute(muted: true), .showName(on: true)])
        #expect(GroupChat.settingsRows(member, membership: staleMembers, muted: nil) == [.showName(on: true)])
        #expect(GroupChat.settingsRows(thread(kind: "group", muted: false, coach: false), membership: GroupMembership(showName: true), muted: false) == [.mute(muted: false), .showName(on: true)])
        #expect(GroupChatCopy.muteTitle(muted: false) == "Mute" && GroupChatCopy.muteTitle(muted: true) == "Unmute")
    }

    @Test func theConfirmationAlwaysUsesTheShortSentenceAndAddsTheParentCaveatOnlyWhenTheServerSaysSo() {
        #expect(GroupChatCopy.showName == "Show your name and photo in this group")
        #expect(GroupChatCopy.showNameConfirmTitle == "Show your name and photo?" && GroupChatCopy.showNameConfirmButton == "Show")
        #expect(GroupChatCopy.showNameConfirmText(parentWarning: false) == "Members see your name and photo, not a child’s.")
        #expect(GroupChatCopy.showNameConfirmText(parentWarning: true) == "Members see your name and photo, not a child’s. Other parents may work out which kids are yours.")
        #expect(GroupChatCopy.showNameParentWarning == "Other parents may work out which kids are yours.")
    }

    @Test func theParentWarningIsDecodedOnlyWhenItIsABooleanAndNeverGuessed() throws {
        func membership(_ extra: String) throws -> GroupMembership {
            try VamoJSON.decoder().decode(GroupMembership.self, from: Data(#"{"members":[],"muted":false,"showName":false,"canLeave":true,"leaveReason":null\#(extra)}"#.utf8))
        }
        #expect(try membership(#","showNameParentWarning":true"#).showNameParentWarning == true)
        #expect(try membership(#","showNameParentWarning":false"#).showNameParentWarning == false)
        #expect(try membership("").showNameParentWarning == nil)
        #expect(try membership(#","showNameParentWarning":"true""#).showNameParentWarning == nil)
        #expect(try membership(#","showNameParentWarning":1"#).showNameParentWarning == nil)
        #expect(try membership(#","showNameParentWarning":null"#).showNameParentWarning == nil)
    }

    @Test func turningTheOptInOnNeedsTheAuthoritativeWarningContextAndHidingNeedsOnlyTheKnownState() throws {
        #expect(GroupChat.showNameChange(nil) == .unavailable)
        #expect(GroupChat.showNameChange(GroupMembership()) == .unavailable)
        #expect(GroupChat.showNameChange(GroupMembership(showName: false)) == .unavailable)
        #expect(GroupChat.showNameChange(GroupMembership(showName: false, showNameParentWarning: false)) == .confirmThenShow(parentWarning: false))
        #expect(GroupChat.showNameChange(GroupMembership(showName: false, showNameParentWarning: true)) == .confirmThenShow(parentWarning: true))
        #expect(GroupChat.showNameChange(GroupMembership(showName: true)) == .hideNow)
        #expect(GroupChat.showNameChange(GroupMembership(showName: true, showNameParentWarning: true)) == .hideNow)
        let recorded = try members("messages.members.player.created-group.json")
        #expect(recorded.showName == false && recorded.showNameParentWarning == nil)
        #expect(GroupChat.showNameChange(recorded) == .unavailable)
        let shown = try members("messages.members.player.created-group-shown.json")
        #expect(GroupChat.showNameChange(shown) == .hideNow)
    }

    @Test func theLeaveCopyIsTheApprovedTourWording() {
        #expect(GroupChatCopy.leaveConfirmTitle == "Leave group?" && GroupChatCopy.leaveConfirmMessage == "This removes the group from your Chat list.")
        #expect(GroupChatCopy.leaveConfirmButton == "Leave" && GroupChatCopy.left == "You left the group." && GroupChatCopy.leave == "Leave" && GroupChatCopy.settings == "Settings")
    }

    @Test func actionAnswersAndErrorsDecodeAndInputsEncode() throws {
        let shown = try FixtureTests.decode(try #require(FixtureTests.fixtures.first { $0.file == "messages.setShowName.player.created-group.json" }).data, as: ShowNameResult.self)
        #expect(shown.show)
        let left = try FixtureTests.decode(try #require(FixtureTests.fixtures.first { $0.file == "messages.leave.player.created-group.json" }).data, as: LeaveResult.self)
        #expect(left.left)
        let booked = try #require(FixtureTests.apiError("messages.leave.player.error-booked.json"))
        #expect(!booked.message.isEmpty)
        let host = try #require(FixtureTests.apiError("messages.leave.coach.error-cant-leave.json"))
        #expect(!host.message.isEmpty)
        let oneToOne = try #require(FixtureTests.apiError("messages.setShowName.player.error-one-to-one.json"))
        #expect(!oneToOne.message.isEmpty)
        let body = try JSONSerialization.jsonObject(with: VamoJSON.encoder().encode(ShowNameInput(threadId: "cnv_1", show: true))) as? [String: Any] ?? [:]
        #expect(Set(body.keys) == ["threadId", "show"] && body["show"] as? Bool == true)
    }

    @Test func aLateResponseIsAcceptedOnlyForTheSameViewerThreadSignInAndLiveScreen() {
        let started = GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 4)
        #expect(started.accepts(GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 4)))
        #expect(!started.accepts(GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 4), cancelled: true))
        #expect(!started.accepts(GroupContext(userId: "usr_other", threadId: "cnv_1", signInGeneration: 4)))
        #expect(!started.accepts(GroupContext(userId: nil, threadId: "cnv_1", signInGeneration: 4)))
        #expect(!started.accepts(GroupContext(userId: "usr_maya", threadId: "cnv_2", signInGeneration: 4)))
        #expect(!GroupContext(userId: nil, threadId: "cnv_1", signInGeneration: 4).accepts(GroupContext(userId: nil, threadId: "cnv_1", signInGeneration: 4)))
    }

    private func muteCtx(_ generation: Int, user: String? = "usr_maya", thread: String = "cnv_1") -> GroupContext {
        GroupContext(userId: user, threadId: thread, signInGeneration: generation)
    }

    @Test func aValidSameSessionTapDispatchesTheMuteCallOnceWithTheTapContext() {
        var machine = MuteMachine()
        let tap = machine.tap(true, context: muteCtx(3))
        #expect(tap.call == true && machine.initiating == muteCtx(3))
        let ticket = machine.dispatch(id: 1, current: muteCtx(3), cancelled: false)
        #expect(ticket == MuteMachine.Dispatch(id: 1, wanted: true, context: muteCtx(3)) && machine.phase == .inFlight(id: 1, wanted: true) && machine.initiating == muteCtx(3))
        let done = machine.succeeded(id: 1, muted: true)
        #expect(done.applied == true && done.toast == true && done.refresh)
    }

    @Test func aTapFollowedByASameUserReSignInNeverSendsTheRequestAndShowsNothing() {
        var machine = MuteMachine()
        _ = machine.tap(true, context: muteCtx(3))
        let allowed = machine.dispatch(id: 1, current: muteCtx(4), cancelled: false)
        #expect(allowed == nil && machine.phase == .idle && machine.initiating == nil && machine.activeID == nil)
        let late = machine.succeeded(id: 1, muted: true)
        let failed = machine.failed(id: 1)
        #expect(late == .none && failed == .none)
    }

    @Test func aTapFollowedByAReplacementUserOrSignOutOrAnotherThreadNeverSendsTheRequest() {
        for current in [muteCtx(3, user: "usr_other"), muteCtx(3, user: nil), muteCtx(3, thread: "cnv_2"), muteCtx(2), muteCtx(9)] {
            var machine = MuteMachine()
            _ = machine.tap(false, context: muteCtx(3))
            let allowed = machine.dispatch(id: 1, current: current, cancelled: false)
            #expect(allowed == nil && machine.phase == .idle && machine.initiating == nil, "\(current)")
        }
    }

    @Test func aCancelledTaskNeverDispatchesEvenInTheSameSession() {
        var machine = MuteMachine()
        _ = machine.tap(true, context: muteCtx(3))
        let allowed = machine.dispatch(id: 1, current: muteCtx(3), cancelled: true)
        #expect(allowed == nil && machine.phase == .idle)
    }

    @Test func onlyTheObsoleteTokenIsDiscardedAndTheNextTapStartsFresh() {
        var machine = MuteMachine()
        _ = machine.tap(true, context: muteCtx(3))
        let stale = machine.dispatch(id: 1, current: muteCtx(4), cancelled: false)
        #expect(stale == nil)
        let wrongToken = machine.dispatch(id: 99, current: muteCtx(4), cancelled: false)
        #expect(wrongToken == nil)
        let next = machine.tap(true, context: muteCtx(4))
        #expect(next.call == true && machine.activeID == 2 && machine.initiating == muteCtx(4))
        let oldTokenAgain = machine.dispatch(id: 1, current: muteCtx(4), cancelled: false)
        #expect(oldTokenAgain == nil && machine.phase == .pending(id: 2, wanted: true))
        let fresh = machine.dispatch(id: 2, current: muteCtx(4), cancelled: false)
        #expect(fresh?.id == 2)
    }

    @Test func aDispatchOnlyHappensWhileThePendingTokenIsTheCurrentOne() {
        var machine = MuteMachine()
        let idle = machine.dispatch(id: 1, current: muteCtx(3), cancelled: false)
        #expect(idle == nil)
        _ = machine.tap(true, context: muteCtx(3))
        _ = machine.dispatch(id: 1, current: muteCtx(3), cancelled: false)
        _ = machine.succeeded(id: 1, muted: true)
        let reconciling = machine.dispatch(id: 1, current: muteCtx(3), cancelled: false)
        #expect(reconciling == nil && machine.phase == .reconciling(id: 1))
        _ = machine.refreshed(id: 1)
        #expect(machine.phase == .idle && machine.initiating == nil)
    }

    @Test func aSuccessfulDispatchConsumesTheTokenSoASecondDispatchWithTheSameIdSendsNothing() {
        var machine = MuteMachine()
        _ = machine.tap(true, context: muteCtx(3))
        let first = machine.dispatch(id: 1, current: muteCtx(3), cancelled: false)
        let second = machine.dispatch(id: 1, current: muteCtx(3), cancelled: false)
        let third = machine.dispatch(id: 1, current: muteCtx(3), cancelled: false)
        #expect(first?.id == 1 && second == nil && third == nil)
        #expect(machine.phase == .inFlight(id: 1, wanted: true) && machine.initiating == muteCtx(3))
        _ = machine.succeeded(id: 1, muted: true)
        let duringReconcile = machine.dispatch(id: 1, current: muteCtx(3), cancelled: false)
        #expect(duringReconcile == nil && machine.phase == .reconciling(id: 1))
        _ = machine.refreshed(id: 1)
        let afterIdle = machine.dispatch(id: 1, current: muteCtx(3), cancelled: false)
        #expect(afterIdle == nil && machine.phase == .idle)
    }

    @Test func aFailureAlsoEndsTheTokenSoItCannotBeDispatchedAgain() {
        var machine = MuteMachine()
        _ = machine.tap(true, context: muteCtx(3))
        _ = machine.dispatch(id: 1, current: muteCtx(3), cancelled: false)
        _ = machine.failed(id: 1)
        let again = machine.dispatch(id: 1, current: muteCtx(3), cancelled: false)
        #expect(again == nil && machine.phase == .idle && machine.initiating == nil)
    }

    @Test func anOldCancelledTaskStartingAfterANewerTapNeverClearsOrDispatchesTheNewerToken() {
        var machine = MuteMachine()
        _ = machine.tap(true, context: muteCtx(3))
        let dispatched = machine.dispatch(id: 1, current: muteCtx(3), cancelled: false)
        #expect(dispatched?.id == 1)
        let cancelledFirst = machine.cancelled(id: 1)
        #expect(cancelledFirst == .none && machine.phase == .idle)
        _ = machine.tap(false, context: muteCtx(3))
        #expect(machine.phase == .pending(id: 2, wanted: false) && machine.initiating == muteCtx(3))
        let lateCancelled = machine.dispatch(id: 1, current: muteCtx(3), cancelled: true)
        #expect(lateCancelled == nil && machine.phase == .pending(id: 2, wanted: false) && machine.initiating == muteCtx(3))
        let lateStaleSession = machine.dispatch(id: 1, current: muteCtx(4), cancelled: false)
        #expect(lateStaleSession == nil && machine.phase == .pending(id: 2, wanted: false) && machine.initiating == muteCtx(3))
        let lateCancelAck = machine.cancelled(id: 1)
        let lateSuccess = machine.succeeded(id: 1, muted: true)
        let lateFailure = machine.failed(id: 1)
        #expect(lateCancelAck == .none && lateSuccess == .none && lateFailure == .none)
        #expect(machine.phase == .pending(id: 2, wanted: false) && machine.initiating == muteCtx(3))
        let current = machine.dispatch(id: 2, current: muteCtx(3), cancelled: false)
        #expect(current == MuteMachine.Dispatch(id: 2, wanted: false, context: muteCtx(3)))
    }

    @Test func aLateStartingOldTaskForAnInFlightNewerTokenChangesNothing() {
        var machine = MuteMachine()
        _ = machine.tap(true, context: muteCtx(3))
        _ = machine.dispatch(id: 1, current: muteCtx(3), cancelled: false)
        _ = machine.cancelled(id: 1)
        _ = machine.tap(true, context: muteCtx(3))
        _ = machine.dispatch(id: 2, current: muteCtx(3), cancelled: false)
        let oldSecond = machine.dispatch(id: 1, current: muteCtx(3), cancelled: true)
        let oldCancel = machine.cancelled(id: 1)
        let oldDone = machine.succeeded(id: 1, muted: false)
        #expect(oldSecond == nil && oldCancel == .none && oldDone == .none)
        #expect(machine.phase == .inFlight(id: 2, wanted: true) && machine.initiating == muteCtx(3))
        let newDone = machine.succeeded(id: 2, muted: true)
        #expect(newDone.applied == true && newDone.refresh)
    }

    @Test func theSameDispatchRuleServesTheOneToOneMuteScreen() {
        var machine = MuteMachine()
        _ = machine.tap(true, context: muteCtx(5, thread: "cnv_dm"))
        let stale = machine.dispatch(id: 1, current: muteCtx(6, thread: "cnv_dm"), cancelled: false)
        #expect(stale == nil)
        _ = machine.tap(false, context: muteCtx(6, thread: "cnv_dm"))
        let ok = machine.dispatch(id: 2, current: muteCtx(6, thread: "cnv_dm"), cancelled: false)
        #expect(ok?.id == 2 && ok?.wanted == false)
    }

    @Test func sameUserReSignInIsRejectedBecauseTheSignInGenerationChanged() {
        let started = GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 4)
        let afterReSignIn = GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 5)
        #expect(!started.accepts(afterReSignIn))
        #expect(!started.accepts(GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 3)))
    }

    @Test func aValidSameSessionCompletionAfterLeavingTheScreenOrTabIsStillOnlyAcceptedWhileTheTaskIsLive() {
        let started = GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 2)
        let current = GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 2)
        #expect(started.accepts(current))
        #expect(!started.accepts(current, cancelled: true))
    }

    @Test func theMuteRowIsTheOnlyWiredSettingsRowAndNeedsAKnownMuteState() {
        let member = thread(kind: "group", coach: false)
        #expect(!GroupChat.hasMuteRow(member, membership: GroupMembership(showName: true), muted: nil))
        #expect(GroupChat.hasMuteRow(member, membership: GroupMembership(showName: true), muted: false))
        #expect(GroupChat.hasMuteRow(thread(coach: true), membership: nil, muted: true))
        #expect(SettingsRow.mute(muted: true).isMute && !SettingsRow.showName(on: true).isMute)
    }

    @Test func aReadStartedBeforeALocalSuccessCanNeverOverwriteTheNewerMuteState() {
        var state = MuteState()
        let first = state.begin()
        let appliedFirst = state.read(false, token: first)
        #expect(appliedFirst && state.value == false)
        let slow = state.begin()
        let overlapping = state.begin()
        state.applied(true)
        #expect(state.value == true)
        let appliedSlow = state.read(false, token: slow)
        let appliedOverlapping = state.read(false, token: overlapping)
        #expect(!appliedSlow && !appliedOverlapping && state.value == true)
        let after = state.begin()
        let appliedAfter = state.read(true, token: after)
        #expect(appliedAfter && state.value == true)
        let later = state.begin()
        let appliedLater = state.read(nil, token: later)
        #expect(appliedLater && state.value == nil)
    }

    @Test func onlyTheNewestIssuedReadMayAffectTheMuteStateWhateverOrderTheAnswersArriveIn() {
        var reversed = MuteState()
        let older = reversed.begin(), newer = reversed.begin()
        let newerApplied = reversed.read(true, token: newer)
        let olderApplied = reversed.read(false, token: older)
        #expect(newerApplied && !olderApplied && reversed.value == true)

        var oldArrivesWhileNewerPending = MuteState()
        let firstSeen = oldArrivesWhileNewerPending.read(false, token: oldArrivesWhileNewerPending.begin())
        #expect(firstSeen && oldArrivesWhileNewerPending.value == false)
        let early = oldArrivesWhileNewerPending.begin()
        let pending = oldArrivesWhileNewerPending.begin()
        let earlyApplied = oldArrivesWhileNewerPending.read(true, token: early)
        #expect(!earlyApplied && oldArrivesWhileNewerPending.value == false)
        let pendingApplied = oldArrivesWhileNewerPending.read(true, token: pending)
        #expect(pendingApplied && oldArrivesWhileNewerPending.value == true)

        var three = MuteState()
        let a = three.begin(), b = three.begin(), c = three.begin()
        let bApplied = three.read(true, token: b)
        let aApplied = three.read(true, token: a)
        let cApplied = three.read(false, token: c)
        #expect(!bApplied && !aApplied && cApplied && three.value == false)
    }

    @Test func aReadFromBeforeASuccessIsDroppedEvenIfItIsTheNewestIssuedOfItsEpoch() {
        var state = MuteState()
        let early = state.begin()
        let middle = state.begin()
        let earlyApplied = state.read(false, token: early)
        state.applied(true)
        let middleApplied = state.read(false, token: middle)
        #expect(!earlyApplied && !middleApplied && state.value == true && state.epoch == 1)
        let late = state.begin()
        let lateApplied = state.read(true, token: late)
        #expect(lateApplied && state.value == true)
        let stale = state.allows(middle)
        #expect(!stale)
    }

    @Test func outOfOrderReadsAcrossTwoSuccessesKeepOnlyTheNewestSuccess() {
        var state = MuteState()
        let t0 = state.begin()
        state.applied(true)
        let t1 = state.begin()
        state.applied(false)
        let a0 = state.read(true, token: t0)
        let a1 = state.read(true, token: t1)
        #expect(!a0 && !a1 && state.value == false)
        let t2 = state.begin()
        let a2 = state.read(false, token: t2)
        #expect(a2)
    }

    @Test func anOldErrorOrOldSuccessMayNeitherReportNorApplyOnceANewerReadWasIssued() {
        var gate = LatestReadGate()
        let old = gate.begin()
        #expect(gate.isNewest(old))
        let newer = gate.begin()
        #expect(!gate.isNewest(old) && gate.isNewest(newer))
        let newerAnswered = gate.isNewest(newer)
        let oldErrorMayReport = gate.isNewest(old)
        #expect(newerAnswered && !oldErrorMayReport)
        let third = gate.begin()
        let newerNowStale = gate.isNewest(newer)
        #expect(!newerNowStale && gate.isNewest(third))
    }

    @Test func anOld401ArrivingAfterANewerSuccessIsNeverReportedToSessionHandle() {
        var gate = LatestReadGate()
        var sessionHandled = 0
        func answer(error: Bool, sequence: Int) {
            guard gate.isNewest(sequence) else { return }
            if error { sessionHandled += 1 }
        }
        let old = gate.begin()
        let newer = gate.begin()
        answer(error: false, sequence: newer)
        answer(error: true, sequence: old)
        #expect(sessionHandled == 0)
        answer(error: true, sequence: newer)
        #expect(sessionHandled == 1)
    }

    @Test func anOldSuccessArrivingWhileANewerReadIsPendingChangesNothing() {
        var gate = LatestReadGate()
        var shown: [String] = []
        func answer(_ label: String, sequence: Int) {
            guard gate.isNewest(sequence) else { return }
            shown.append(label)
        }
        let old = gate.begin()
        let pending = gate.begin()
        answer("old", sequence: old)
        #expect(shown.isEmpty)
        answer("pending", sequence: pending)
        #expect(shown == ["pending"])
    }

    @Test func aSuccessfulMuteAppliesLocallyOnceAndAsksForExactlyOneRefresh() {
        var machine = MuteMachine()
        let tap = machine.tap(true, context: GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 1))
        #expect(tap.call == true && machine.activeID == 1)
        let duplicate = machine.tap(false, context: GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 1))
        #expect(duplicate == .none && machine.phase == .pending(id: 1, wanted: true))
        let ticket = machine.dispatch(id: 1, current: GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 1), cancelled: false)
        #expect(ticket?.id == 1 && machine.phase == .inFlight(id: 1, wanted: true))
        let earlyTap = machine.tap(false, context: GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 1))
        #expect(earlyTap == .none && machine.activeID == 1)
        let done = machine.succeeded(id: 1, muted: true)
        #expect(done.applied == true && done.toast == true && done.refresh && !done.failed && machine.phase == .reconciling(id: 1))
        let again = machine.succeeded(id: 1, muted: true)
        #expect(again == .none)
        let tapWhileReconciling = machine.tap(false, context: GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 1))
        #expect(tapWhileReconciling == .none && machine.activeID == 1)
        let finished = machine.refreshed(id: 1)
        #expect(finished == .none && machine.phase == .idle && machine.activeID == nil)
        let next = machine.tap(false, context: GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 1))
        #expect(next.call == false && machine.activeID == 2)
    }

    @Test func aFailureAppliesNothingAndFreesTheToggle() {
        var machine = MuteMachine()
        _ = machine.tap(true, context: GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 1))
        let beforeDispatch = machine.failed(id: 1)
        #expect(beforeDispatch == .none && machine.phase == .pending(id: 1, wanted: true))
        _ = machine.dispatch(id: 1, current: GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 1), cancelled: false)
        let failed = machine.failed(id: 1)
        #expect(failed.failed && failed.applied == nil && failed.toast == nil && !failed.refresh && machine.phase == .idle)
        let late = machine.succeeded(id: 1, muted: true)
        #expect(late == .none && machine.phase == .idle)
    }

    @Test func cancellationWithAnUnknownServerOutcomeAppliesNothingAndLeavesReconciliationToTheParent() {
        var machine = MuteMachine()
        var state = MuteState()
        let token = state.begin()
        _ = state.read(false, token: token)
        _ = machine.tap(true, context: GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 1))
        _ = machine.dispatch(id: 1, current: GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 1), cancelled: false)
        let cancelled = machine.cancelled(id: 1)
        #expect(cancelled == .none && machine.phase == .idle && state.value == false)
        let lateSuccess = machine.succeeded(id: 1, muted: true)
        #expect(lateSuccess == .none)
        let next = state.begin()
        let nextApplied = state.read(true, token: next)
        #expect(nextApplied && state.value == true)
    }

    @Test func staleRequestIdsNeverMoveTheMachine() {
        var machine = MuteMachine()
        _ = machine.tap(true, context: GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 1))
        let beforeDispatchSuccess = machine.succeeded(id: 1, muted: true)
        #expect(beforeDispatchSuccess == .none && machine.phase == .pending(id: 1, wanted: true))
        _ = machine.dispatch(id: 1, current: GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 1), cancelled: false)
        #expect(machine.succeeded(id: 99, muted: true) == .none && machine.failed(id: 99) == .none && machine.cancelled(id: 99) == .none && machine.refreshed(id: 99) == .none)
        #expect(machine.phase == .inFlight(id: 1, wanted: true))
        _ = machine.succeeded(id: 1, muted: true)
        #expect(machine.failed(id: 1) == .none && machine.cancelled(id: 99) == .none && machine.phase == .reconciling(id: 1))
        _ = machine.cancelled(id: 1)
        #expect(machine.phase == .idle && machine.refreshed(id: 1) == .none)
    }


    @Test func leaveNeverShowsAsEnabledWhenTheServerAlsoGaveAReason() {
        let member = thread(kind: "group", coach: false)
        let inconsistent = GroupMembership(showName: false, canLeave: true, leaveReason: GroupChatCopy.serverBookedReason)
        #expect(GroupChat.menu(member, membership: inconsistent, muted: false) == [.settings])
        let anyReason = GroupMembership(showName: false, canLeave: true, leaveReason: "x")
        #expect(GroupChat.menu(member, membership: anyReason, muted: false) == [.settings])
        let clean = GroupMembership(showName: false, canLeave: true, leaveReason: nil)
        #expect(GroupChat.menu(member, membership: clean, muted: false) == [.settings, .leave(enabled: true, note: nil)])
    }

    @Test func everyRecordedMembersFixtureIsConsistentAboutLeaving() throws {
        let files = FixtureTests.fixtures.filter { $0.file.hasPrefix("messages.members.") && !$0.isError }
        #expect(files.count >= 8)
        for fixture in files {
            let membership = try FixtureTests.decode(fixture.data, as: GroupMembership.self)
            #expect(membership.canLeave != nil && membership.muted != nil && membership.showName != nil, "\(fixture.file)")
            if membership.canLeave == true { #expect(membership.leaveReason == nil, "\(fixture.file)") }
            if let reason = membership.leaveReason { #expect(membership.canLeave == false && reason == GroupChatCopy.serverBookedReason, "\(fixture.file)") }
        }
    }

    @Test func theRefusedLeaveFixtureMatchesAnActuallyBookedMembersFixture() throws {
        let refusal = try #require(FixtureTests.apiError("messages.leave.player.error-booked.json"))
        let booked = try members("messages.members.player.group.json")
        #expect(booked.canLeave == false && booked.leaveReason == refusal.message)
        let hostRefusal = try #require(FixtureTests.apiError("messages.leave.coach.error-cant-leave.json"))
        let host = try members("messages.members.coach.group.json")
        #expect(host.canLeave == false && host.leaveReason == nil && !hostRefusal.message.isEmpty)
    }

    private func ctx(_ generation: Int, user: String? = "usr_maya", thread: String = "cnv_1") -> GroupContext {
        GroupContext(userId: user, threadId: thread, signInGeneration: generation)
    }

    @Test func aReconciliationReadIsLaunchedOnlyFromTheInitiatingViewerThreadAndGenerationAndLiveTask() {
        let initiating = ctx(3)
        #expect(GroupReadGate.mayLaunch(initiating: initiating, current: ctx(3), cancelled: false))
        #expect(!GroupReadGate.mayLaunch(initiating: initiating, current: ctx(4), cancelled: false))
        #expect(!GroupReadGate.mayLaunch(initiating: initiating, current: ctx(3, user: "usr_other"), cancelled: false))
        #expect(!GroupReadGate.mayLaunch(initiating: initiating, current: ctx(3, thread: "cnv_2"), cancelled: false))
        #expect(!GroupReadGate.mayLaunch(initiating: initiating, current: ctx(3, user: nil), cancelled: false))
        #expect(!GroupReadGate.mayLaunch(initiating: initiating, current: ctx(3), cancelled: true))
    }

    @Test func theReadErrorPathChecksTheMuteEpochDirectly() {
        var mute = MuteState()
        var gate = LatestReadGate()
        let muteToken = mute.begin()
        let start = GroupReadStart(context: ctx(2), sequence: gate.begin(), muteToken: muteToken)
        #expect(GroupReadGate.mayReportError(start, current: ctx(2), cancelled: false, gate: gate, mute: mute))
        mute.applied(true)
        #expect(!GroupReadGate.mayReportError(start, current: ctx(2), cancelled: false, gate: gate, mute: mute))
        #expect(GroupReadGate.mayApplyData(start, current: ctx(2), cancelled: false, gate: gate))
        let fresh = GroupReadStart(context: ctx(2), sequence: gate.begin(), muteToken: mute.begin())
        #expect(GroupReadGate.mayReportError(fresh, current: ctx(2), cancelled: false, gate: gate, mute: mute))
        #expect(!GroupReadGate.mayReportError(start, current: ctx(2), cancelled: false, gate: gate, mute: mute))
    }

    @Test func anErrorIsNeverReportedFromAnOlderReadAnotherGenerationOrACancelledTask() {
        let mute = MuteState()
        var gate = LatestReadGate()
        let old = GroupReadStart(context: ctx(2), sequence: gate.begin(), muteToken: MuteState.Token(epoch: 0, sequence: 1))
        let newest = GroupReadStart(context: ctx(2), sequence: gate.begin(), muteToken: MuteState.Token(epoch: 0, sequence: 2))
        #expect(!GroupReadGate.mayReportError(old, current: ctx(2), cancelled: false, gate: gate, mute: mute))
        #expect(GroupReadGate.mayReportError(newest, current: ctx(2), cancelled: false, gate: gate, mute: mute))
        #expect(!GroupReadGate.mayReportError(newest, current: ctx(3), cancelled: false, gate: gate, mute: mute))
        #expect(!GroupReadGate.mayReportError(newest, current: ctx(2), cancelled: true, gate: gate, mute: mute))
        #expect(!GroupReadGate.mayApplyData(old, current: ctx(2), cancelled: false, gate: gate))
    }

    @Test func aFirstLoadWhoseReadIsSupersededEndsInExactlyOneVisibleOutcomeContentOrError() {
        var contentWins = ConversationLoad()
        let a = contentWins.issue(), b = contentWins.issue()
        contentWins.failed(a, message: "offline")
        #expect(contentWins.outcome == .loading && contentWins.visibleOutcomes == 0)
        contentWins.succeeded(b)
        contentWins.failed(a, message: "late old error")
        contentWins.succeeded(a)
        #expect(contentWins.outcome == .content && contentWins.visibleOutcomes == 1)

        var errorWins = ConversationLoad()
        let c = errorWins.issue(), d = errorWins.issue()
        errorWins.succeeded(c)
        #expect(errorWins.outcome == .loading && errorWins.visibleOutcomes == 0)
        errorWins.failed(d, message: "Something went wrong.")
        errorWins.succeeded(c)
        #expect(errorWins.outcome == .error("Something went wrong.") && errorWins.visibleOutcomes == 1)

        var bothFail = ConversationLoad()
        let e = bothFail.issue(), f = bothFail.issue()
        bothFail.failed(f, message: "newest")
        bothFail.failed(e, message: "oldest")
        #expect(bothFail.outcome == .error("newest") && bothFail.visibleOutcomes == 1)
    }

    @Test func aLaterContentReadReplacesAFirstLoadErrorButAnErrorNeverReplacesShownContent() {
        var load = ConversationLoad()
        let first = load.issue()
        load.failed(first, message: "offline")
        #expect(load.outcome == .error("offline"))
        let second = load.issue()
        load.succeeded(second)
        #expect(load.outcome == .content)
        let third = load.issue()
        load.failed(third, message: "blip")
        #expect(load.outcome == .content && load.visibleOutcomes == 2)
    }

    private func postingCtx(_ user: String? = "usr_1", thread: String = "cnv_1", generation: Int = 1) -> GroupContext {
        GroupContext(userId: user, threadId: thread, signInGeneration: generation)
    }

    @Test func thePostingScreenIsAllowedOnlyForTheOpeningViewerThreadAndGenerationWithCapabilityAndNoDenial() {
        let opened = postingCtx()
        #expect(PostingGate.allowed(opened: opened, current: postingCtx(), capable: true, denied: false))
        #expect(!PostingGate.allowed(opened: opened, current: postingCtx("usr_2"), capable: true, denied: false))
        #expect(!PostingGate.allowed(opened: opened, current: postingCtx(thread: "cnv_2"), capable: true, denied: false))
        #expect(!PostingGate.allowed(opened: opened, current: postingCtx(generation: 2), capable: true, denied: false))
        #expect(!PostingGate.allowed(opened: opened, current: postingCtx(nil), capable: true, denied: false))
        #expect(!PostingGate.allowed(opened: opened, current: postingCtx(), capable: false, denied: false))
        #expect(!PostingGate.allowed(opened: opened, current: postingCtx(), capable: true, denied: true))
        #expect(!PostingGate.allowed(opened: postingCtx(nil), current: postingCtx(nil), capable: true, denied: false))
    }

    @Test func aQueuedTapIsRefusedOnceTheViewerTheCapabilityOrTheDenialStateChanges() {
        let opened = postingCtx()
        func may(_ value: String, shown: String? = "chat", current: GroupContext? = nil, capable: Bool = true, denied: Bool = false, busy: Bool = false) -> Bool {
            PostingGate.mayDispatch(value: value, shown: shown, opened: opened, current: current ?? postingCtx(), capable: capable, denied: denied, busy: busy)
        }
        #expect(may("announcement"))
        #expect(!may("announcement", current: postingCtx("usr_2")))
        #expect(!may("announcement", current: postingCtx(generation: 2)))
        #expect(!may("announcement", capable: false))
        #expect(!may("announcement", denied: true))
        #expect(!may("announcement", busy: true))
        #expect(!may("chat"))
        #expect(!may("everyone"))
        #expect(!may("announcement", shown: "announcement"))
    }

    @Test func aTransientReadFailureOrALostContextRemovesTheCapabilityEvenThoughTheThreadIsRetained() {
        let loaded = postingCtx()
        #expect(PostingGate.accepted(readSucceeded: true, loaded: loaded, current: postingCtx()))
        #expect(!PostingGate.accepted(readSucceeded: false, loaded: loaded, current: postingCtx()))
        #expect(!PostingGate.accepted(readSucceeded: true, loaded: nil, current: postingCtx()))
        #expect(!PostingGate.accepted(readSucceeded: true, loaded: loaded, current: postingCtx("usr_2")))
        #expect(!PostingGate.accepted(readSucceeded: true, loaded: loaded, current: postingCtx(generation: 2)))
        #expect(!PostingGate.accepted(readSucceeded: true, loaded: loaded, current: postingCtx(thread: "cnv_2")))
        #expect(PostingGate.capable(canSetMode: true, accepted: true))
        #expect(!PostingGate.capable(canSetMode: true, accepted: false))
        #expect(!PostingGate.capable(canSetMode: false, accepted: true))
        let opened = postingCtx()
        let accepted = PostingGate.capable(canSetMode: true, accepted: PostingGate.accepted(readSucceeded: false, loaded: opened, current: opened))
        #expect(!PostingGate.allowed(opened: opened, current: opened, capable: accepted, denied: false))
        #expect(!PostingGate.mayDispatch(value: "announcement", shown: "chat", opened: opened, current: opened, capable: accepted, denied: false, busy: false))
    }

    @Test func aLaterAuthoritativeReadReplacesTheOpeningValueAndAnOverrideOnlyHoldsForItsOwnViewer() {
        let current = postingCtx()
        #expect(PostingGate.shown(authoritative: "chat", override: nil, overrideContext: nil, current: current) == "chat")
        #expect(PostingGate.shown(authoritative: "chat", override: "announcement", overrideContext: current, current: current) == "announcement")
        #expect(PostingGate.shown(authoritative: "announcement", override: nil, overrideContext: nil, current: current) == "announcement")
        #expect(PostingGate.shown(authoritative: "chat", override: "announcement", overrideContext: postingCtx("usr_2"), current: current) == "chat")
        #expect(PostingGate.shown(authoritative: "chat", override: "announcement", overrideContext: postingCtx(generation: 2), current: current) == "chat")
        #expect(PostingGate.shown(authoritative: nil, override: nil, overrideContext: nil, current: current) == nil)
    }

    @Test func theCoachGeneralChatOfAClassOpensTheList() {
        #expect(EventDetailsLink.showsList(thread: thread(kind: "offering", coach: true, nextOccurrenceSessionId: "ses_9"), listedSessionId: nil, coachSide: true) == true)
        #expect(EventDetailsLink.showsList(thread: thread(kind: "offering", coach: true, nextOccurrenceSessionId: "ses_9", sessionId: "ses_8"), listedSessionId: nil, coachSide: true) == false)
        #expect(EventDetailsLink.showsList(thread: thread(kind: "event", coach: true, nextOccurrenceSessionId: "ses_9"), listedSessionId: nil, coachSide: true) == false)
        #expect(EventDetailsLink.showsList(thread: thread(kind: "offering", coach: true, nextOccurrenceSessionId: "ses_9"), listedSessionId: nil, coachSide: false) == false)
    }
}

struct ConversationLoad: Sendable, Equatable {
    enum Outcome: Sendable, Equatable {
        case loading
        case content
        case error(String)
    }

    private(set) var outcome: Outcome = .loading
    private(set) var visibleOutcomes = 0
    private var gate = LatestReadGate()

    init() {}

    mutating func issue() -> Int { gate.begin() }

    mutating func succeeded(_ sequence: Int) {
        guard gate.isNewest(sequence) else { return }
        if outcome != .content { visibleOutcomes += 1 }
        outcome = .content
    }

    mutating func failed(_ sequence: Int, message: String) {
        guard gate.isNewest(sequence), outcome != .content else { return }
        if outcome != .error(message) { visibleOutcomes += 1 }
        outcome = .error(message)
    }
}
