import Foundation
import Testing
@testable import VamoKit

struct AdultGroupPresentationTests {
    private func thread(kind: String, last: String? = "Hi", swipeLeft: String? = "delete") -> MessageThread {
        MessageThread(id: "t1", kind: kind, title: "Sat crew", photoUrl: nil, subtitle: nil, muted: false, past: false, lastMessage: last, unread: 0, swipeLeft: swipeLeft)
    }

    @Test func anAdultGroupIsAKnownGroupKindWithGroupPresentationRegardlessOfAdmissions() {
        let row = thread(kind: "adult_group")
        #expect(ChatList.isKnownKind("adult_group") && ChatList.isGroup("adult_group"), "known group kind")
        #expect(ChatList.preview(row) == "Hi", "preview shows the last message")
        #expect(ChatList.preview(thread(kind: "adult_group", last: nil)) == "No messages yet", "empty preview")
        #expect(ChatList.leftSwipe(thread(kind: "adult_group", swipeLeft: "delete")) == .delete, "mute swipe")
        #expect(ChatList.rightSwipe(row) != nil, "read swipe")
        #expect(ChatList.deleteTitle(row) == "Delete Sat crew?", "group delete title")
        #expect(!ChatList.isKnownKind("adult_groups") && !ChatList.isGroup("future_kind"), "unknown kinds still degrade")
    }

    @Test func theNewGroupMenuEntryIsOnByDefaultAndTheExistingItemIsUnchanged() {
        #expect(ChatPlusItem.items(connector: false) == [.newMessage, .newGroup, .invitations], "New message stays the first peer, New group the second, Invitations last")
        #expect(ChatPlusItem.items(newGroup: false, connector: false) == [.newMessage, .invitations], "the flag still gates only the new entry")
        #expect(ChatPlusItem.newGroup.label == "New group" && ChatPlusItem.newMessage.label == "New message", "labels")
        #expect(ChatPlusItem.newMessage.systemImage == "message", "unified with the chat tab per I5")
        #expect(ChatPlusItem.newGroup.systemImage == "person.2", "the New group icon")
    }

    @Test func standaloneGroupsHaveNoRecordsSurfaceButEveryOtherGroupKeepsIt() {
        for kind in ["group", "offering", "event"] {
            let value = Conversation.Thread(id: "t", title: "G", kind: kind)
            #expect(GroupChat.hasRecords(value) && GroupChat.isGroup(value) && !GroupChat.isAdultGroup(value), "legacy kinds keep pins and details records")
        }
        let adult = Conversation.Thread(id: "t", title: "G", kind: "adult_group")
        #expect(GroupChat.isGroup(adult) && GroupChat.isAdultGroup(adult) && !GroupChat.hasRecords(adult), "no groupDetails or pins for an adult group")
        let direct = Conversation.Thread(id: "t", title: "G", kind: "direct")
        #expect(!GroupChat.hasRecords(direct) && !GroupChat.isAdultGroup(direct), "1:1 is unaffected")
    }

    @Test func anAdultGroupThreadShowsTheGroupHeaderAndTheMuteAndShowNameRows() {
        let adult = Conversation.Thread(id: "t", title: "Sat crew", kind: "adult_group", coach: false)
        #expect(GroupChat.header(adult)?.title == "Sat crew", "group header")
        #expect(GroupChat.settingsRows(adult, membership: nil, muted: false) == [.mute(muted: false)], "mute row")
    }
}

struct NewGroupWiringTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("NewGroupScreens.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func count(of needle: String, in text: String) -> Int { text.components(separatedBy: needle).count - 1 }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test func theAppSourceAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        #expect(Self.appSources != nil || !required, "the app sources are reachable")
    }

    @Test(.enabled(if: NewGroupWiringTests.appSources != nil)) func theInboxMountsTheFlowOnlyThroughThePlusMenuAndTheOneDestination() {
        let inbox = Self.source("InboxScreens.swift")
        #expect(Self.count(of: "NewGroupScreen(", in: inbox) == 1, "one construction")
        #expect(Self.count(of: "showNewGroup = true", in: inbox) == 1, "one entry")
        #expect(inbox.contains(".navigationDestination(isPresented: $showNewGroup)"), "pushed like New message")
        #expect(inbox.contains("case .newGroup: showNewGroup = true"), "the menu item opens the flow")
        #expect(inbox.contains("ChatPlusItem.items(connector:"), "the item list is the menu source")
        #expect(inbox.contains("opened: { threadId in open(threadId, closing: $showNewGroup) }"), "opens the one thread and returns to Chat")
        #expect(inbox.contains("cancelled: { showNewGroup = false })"), "cancel returns to Chat")
        #expect(Self.count(of: "GroupContext.live(", in: inbox) == 2, "no new group-context site")
        #expect(inbox.contains("guard let conversation, GroupChat.hasRecords(conversation.thread) else { return }"), "pins load only for kinds that have records")
        #expect(!Self.source("NewGroupScreens.swift").lowercased().contains("navigator"), "Navigator is untouched")
        #expect(inbox.contains("NewGroupScreen(scope: NewGroupScope.live(userId: session.account?.userId, signInGeneration: session.signInGeneration, confirmedGeneration: session.confirmedGeneration),"), "the draft scope is the confirmed live sign-in")
    }

    @Test(.enabled(if: NewGroupWiringTests.appSources != nil)) func theScreenSendsOnlyOnAnExplicitTapAndBindsEverySendToTheScope() {
        let screen = Self.source("NewGroupScreens.swift")
        #expect(Self.count(of: "await send(", in: screen) == 2, "send is reached from Create and Retry only")
        #expect(Self.count(of: "Task { await send(payload) }", in: screen) == 2, "one task per explicit tap")
        #expect(screen.contains("guard let payload = draft.beginCreate(newRequestId: Self.makeRequestId) else { return }"), "create takes the draft's payload")
        #expect(screen.contains("guard let payload = draft.retryUncertain() else { return }"), "retry resends the locked payload")
        #expect(screen.contains("session.api.run(.createChatGroup, payload, stillCurrent: stillCurrent)"), "the create is scope bound")
        #expect(screen.contains("session.api.run(.listChatGroupPeople, NoInput(), stillCurrent: stillCurrent)"), "the list is scope bound")
        #expect(Self.count(of: ".createChatGroup", in: screen) == 1 && Self.count(of: "session.api.run(", in: screen) == Self.count(of: "stillCurrent: stillCurrent)", in: screen), "no unbound create")
        #expect(!screen.contains("Task.sleep") && !screen.contains("Timer"), "no automatic replay")
        #expect(screen.contains("let outcome = draft.finish(result, current: currentScope())"), "the result is bound to the originating account")
        #expect(screen.contains("case .opened(let threadId):\n            session.dataChanged()\n            opened(threadId)"), "a success refreshes and opens the thread")
        #expect(screen.contains("if failure == .signedOut, case .failure(let error) = result { session.handle(error) }"), "only a current signed-out result reaches the session")
        let load = Self.section(of: screen, from: "private func loadPeople()", to: "\n}\n")
        let guardAt = load.range(of: "guard draft.accepts(currentScope()) else { return }")
        let handleAt = load.range(of: "session.handle(error)")
        #expect(guardAt != nil && handleAt != nil && guardAt!.lowerBound < handleAt!.lowerBound, "a stale list error never reaches the session")
        #expect(Self.count(of: "session.handle(", in: screen) == 2, "two guarded handlers only")
    }

    @Test(.enabled(if: NewGroupWiringTests.appSources != nil)) func cancelSendsNothingAndTheLabelsComeFromThePinnedCopy() {
        let screen = Self.source("NewGroupScreens.swift")
        let cancel = Self.section(of: screen, from: "private func cancel()", to: "private func create()")
        #expect(cancel.contains("draft.cancel()") && cancel.contains("cancelled()") && !cancel.contains("send("), "cancel discards and sends nothing")
        for token in ["AdultGroupCopy.continueLabel", "AdultGroupCopy.createLabel", "AdultGroupCopy.cancel", "AdultGroupCopy.retry", "AdultGroupCopy.groupNameLabel", "AdultGroupCopy.empty", "AdultGroupCopy.pickerTitle", "AdultGroupCopy.nameTitle", "AdultGroupCopy.unavailable", "draft.noticeText"] {
            #expect(screen.contains(token), "uses the shared copy")
        }
        for literal in ["\"Continue\"", "\"Create group\"", "\"My connections\"", "\"Name the group\"", "\"Group name\"", "No eligible connections", "Couldn’t"] {
            #expect(!screen.contains(literal), "no duplicated copy literal")
        }
        #expect(screen.contains(".disabled(!draft.canContinue)") && screen.contains(".disabled(!draft.canCreate)"), "gating comes from the draft")
        #expect(screen.contains("Button(AdultGroupCopy.retry) { retry() }"), "Retry is the only unknown-outcome action")
        #expect(screen.contains("                    if draft.isUncertain {\n                        Button(AdultGroupCopy.retry) { retry() }"), "Retry shows only for an unknown outcome")
        #expect(screen.contains("                    } else {\n                        Button(AdultGroupCopy.createLabel) { create() }"), "Create shows otherwise")
        #expect(Self.count(of: ".disabled(draft.isLocked)", in: screen) == 1, "the name field locks with the draft")
        let stale = Self.section(of: screen, from: "private func dropIfStale()", to: "private var picker")
        #expect(stale.contains("guard !draft.accepts(currentScope()) else { return }\n        draft.cancel()\n        cancelled()"), "a changed account leaves the flow")
        #expect(Self.count(of: "dropIfStale()", in: screen) == 4, "user, sign-in and confirmed generation all drop a stale draft")
    }

    @Test(.enabled(if: NewGroupWiringTests.appSources != nil)) func thePickerAndNamePagesFollowTheApprovedFrames() {
        let screen = Self.source("NewGroupScreens.swift")
        for token in ["AdultGroupCopy.stepPeople", "AdultGroupCopy.stepName", "AdultGroupCopy.pickerHelper", "AdultGroupCopy.nameHeader", "AdultGroupCopy.groupNamePrompt", "AdultGroupCopy.newGroup"] {
            #expect(screen.contains(token), "uses the shared copy")
        }
        #expect(screen.contains("PlayerPicker(students: draft.people.map(PickedPlayer.init(person:)), multi: true,"), "21 wires the shared picker")
        #expect(screen.contains("selected: Set(draft.selected.map") && screen.contains("identifier: \"newgroup.picker\""), "the draft selection drives the picker")
        #expect(screen.contains("onToggle: { pick in if let id = pick.userId { draft.toggle(id) } }"), "toggles stay on the draft")
        #expect(!screen.contains("personRow(person)"), "the bespoke rows are gone")
        #expect(!screen.contains("safeAreaInset"), "the actions stay in the scroll flow")
        #expect(screen.contains("Button(AdultGroupCopy.continueLabel) { draft.continueToName() }\n                        .buttonStyle(EPButtonStyle(role: .primary))"), "Continue is a full-width primary action")
        #expect(screen.contains(".onSubmit { create() }"), "Enter in the name field creates")
        #expect(screen.contains("AdultGroupCopy.enterName"), "a blank name says so on the page")
        #expect(AdultGroupCopy.enterName == "Enter a group name.")
    }

    @Test(.enabled(if: NewGroupWiringTests.appSources != nil)) func studentsSelectOpensTheNameStepWithFixedMembersAndTheThreadMenuGainsInvite() {
        let crew = Self.source("CrewScreen.swift")
        #expect(crew.contains(".accessibilityIdentifier(\"students.select\")") && crew.contains(".accessibilityIdentifier(\"students.message\")") && crew.contains("fixedUserIds: eligible") && crew.contains(".navigationDestination(isPresented: $messaging)"), "Select mode names the group with the eligible contacts")
        #expect(crew.contains("NavigationLink(value: AppLink.invite) { Text(\"Invite to Vamoverse\").lineLimit(1).padding(.horizontal, 12) }\n                        .font(.subheadline.weight(.semibold))"), "Invite is a pill matching Select (frames 34/122)")
        #expect(crew.contains(".overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(EP.sage, lineWidth: 1))"), "boxed search field (frames 34/122)")
        #expect(crew.contains("Text(header).font(.subheadline.weight(.bold)).foregroundStyle(EP.ink)"), "family headers #1d2124 (frames 34/122)")
        let screen = Self.source("NewGroupScreens.swift")
        #expect(screen.contains("init(scope: NewGroupScope, fixedUserIds: Set<String>") && screen.contains("if draft.step == .name, !draft.fixed"), "fixed members start on the name step with no picker to return to")
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains("inviteCandidates(_ thread:") && inbox.contains("onSent:") && inbox.contains(".accessibilityIdentifier(\"conversation.invitePlus\")"), "person-peer threads offer Invite behind the plus of the composer")
        #expect(Self.count(of: "canInvite: (session.account?.isProvider ?? false) && !inviteCandidates(", in: inbox) == 2 && Self.count(of: "MessageComposer(threadId: threadId,", in: inbox) == 2, "only for a coach, and only when somebody in the chat can be invited")
        let tray = Self.source("ChatPlusTray.swift")
        #expect(tray.contains("            if canInvite {\n                trayTile(title: \"Invite\", systemImage: \"calendar\") {") && Self.count(of: "chat.tray.invite\"", in: tray) == 1)
    }
}
