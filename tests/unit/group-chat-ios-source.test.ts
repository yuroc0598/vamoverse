import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const details = readFileSync('ios-native/Vamoverse/GroupDetailsScreen.swift', 'utf8')
const records = readFileSync('ios-native/VamoKit/Sources/VamoKit/GroupRecords.swift', 'utf8')

describe('iOS pin strip and full pinned record show the projected author', () => {
  it('puts the author face between the pin icon and the message in the strip, and above the text in the full record, Next pin and Back unchanged', () => {
    const bar = details.slice(details.indexOf('struct PinBarView'))
    expect(bar.indexOf('Text(GroupDetailsCopy.pinIcon).accessibilityHidden(true)')).toBeGreaterThan(-1)
    expect(bar.indexOf('Text(GroupDetailsCopy.pinIcon)')).toBeLessThan(bar.indexOf('RecordAvatar(author: pin.author, size: 28)'))
    expect(bar.indexOf('RecordAvatar(author: pin.author, size: 28)')).toBeLessThan(bar.indexOf('Text(pin.displayText)'))
    expect(bar).toContain('.accessibilityLabel("\\(pin.label): \\(pin.displayString)")')
    expect(bar).toContain('GroupDetailsCopy.nextPin(index: shown, count: count)')
    const full = details.slice(details.indexOf('struct PinnedMessageScreen'), details.indexOf('struct AnchoredMessagesScreen'))
    expect(full).toContain('RecordAvatar(author: record.author, size: 32)')
    expect(full.indexOf('RecordAvatar(author: record.author, size: 32)')).toBeLessThan(full.indexOf('Text(record.author.label)'))
    expect(full).toContain('Button(GroupDetailsCopy.backToChat) { dismiss() }')
    expect(full).toContain('Text(record.displayText)')
  })

  it('draws only the projected author with no tap, no lookup and no photo for an alias or a deleted author', () => {
    const view = details.slice(details.indexOf('struct RecordAvatar'), details.indexOf('struct PinnedMessageScreen'))
    expect(view).toContain('var body: some View { FaceAvatar(face: author.face, size: size) }')
    expect(view).toContain('switch face {')
    expect(view).toContain('case .generated(let name): Avatar(name: name, photoUrl: nil, size: size)')
    expect(view).toContain('case .photo(let name, let url): Avatar(name: name, photoUrl: url, size: size)')
    expect(view).toContain('.accessibilityHidden(true)')
    expect(view).not.toMatch(/Button|NavigationLink|onTapGesture|session\.api|\.run\(/)
    expect(records).toContain('guard shownAs == "real", let url = photoUrl, !url.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return .generated(name: name) }')
    expect(records).toContain('return .photo(name: name, url: url)')
  })
})

describe('the Announcement label sits inside the group bubble on Web and iOS', () => {
  const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')
  const web = readFileSync('src/app/(app)/messages/[id]/conversation.tsx', 'utf8')
  const page = readFileSync('src/app/(app)/messages/[id]/page.tsx', 'utf8')
  const model = readFileSync('ios-native/VamoKit/Sources/VamoKit/PlayerModels.swift', 'utf8')

  it('renders the same label in the thread bubble and the anchored window, above the text and inside the bubble, with mention styling and the pin menu untouched', () => {
    const bubble = inbox.slice(inbox.indexOf('private func bubble(_ message: ChatMessage, threadKind: String)'), inbox.indexOf('private func avatar(_ message: ChatMessage'))
    expect(bubble).toContain('bubbleContent(message)\n                    .padding(.horizontal, 12).padding(.vertical, 8)\n                    .chatBubbleLook(mine: message.mine)\n                    .contextMenu { pinMenu(message) }')
    const content = inbox.slice(inbox.indexOf('private func bubbleContent(_ message: ChatMessage)'), inbox.indexOf('private func avatar(_ message: ChatMessage'))
    expect(content).toContain('if message.isAnnouncement {\n            VStack(alignment: .leading, spacing: 2) {\n                AnnouncementLabel()\n                Text(message.displayText)\n            }\n        } else {\n            Text(message.displayText)\n        }')
    const anchored = details.slice(details.indexOf('private func bubble(_ message: ChatMessage, anchor: Bool)'), details.indexOf('private func load() async', details.indexOf('struct AnchoredMessagesScreen')))
    expect(anchored).toContain('if message.isAnnouncement {')
    expect(anchored.indexOf('AnnouncementLabel()')).toBeLessThan(anchored.indexOf('Text(message.displayText)'))
    expect(anchored).toContain('} else {\n                    Text(message.displayText)\n                }')
    expect(details).toContain('Text(GroupDetailsCopy.announcementLabel)')
    expect(details).toContain('.accessibilityIdentifier("message.announcementLabel")')
  })

  it('decodes the flag only for text messages and defaults it off', () => {
    expect(model).toContain('public let isAnnouncement: Bool')
    expect(model).toContain('mentionSpans: [MentionSpan]? = nil, isAnnouncement: Bool = false) {')
    expect(model).toContain('isAnnouncement = MentionText.isTextKind(kind) && ((try? c.decodeIfPresent(Bool.self, forKey: .isAnnouncement)) ?? nil) == true')
  })

  it('Web carries the flag from the server item through the poll and initial read and shows the label only in groups', () => {
    expect(page).toContain('...(m.isAnnouncement ? { isAnnouncement: true as const } : {})')
    expect(web).toContain('...(m.isAnnouncement ? { isAnnouncement: true as const } : {})')
    expect(web).toContain('{group && m.isAnnouncement && <small className="mb-1 block text-xs font-semibold opacity-80" data-announcement><span aria-hidden="true">📌</span> {PIN_COPY.announcementLabel}</small>}<MentionText text={m.body} spans={m.mentionSpans} mine={m.mine} />')
  })
})

describe('iOS Details lists the projected members', () => {
  it('renders Members from the existing groupDetails projection with its own count, truncation footer and no tap, lookup or Photos', () => {
    const body = details.slice(details.indexOf('private func content('), details.indexOf('private func fact('))
    const members = body.slice(body.indexOf('ForEach(Array(details.members.enumerated())'))
    expect(body.indexOf('details.announce')).toBeLessThan(body.indexOf('ForEach(Array(details.members.enumerated())'))
    expect(members).toContain('FaceAvatar(face: member.face, size: 40)')
    expect(members).toContain('Text(GroupMembers.rowTitle(member))')
    expect(members).toContain('Text(GroupMembers.heading(details)).accessibilityIdentifier("details.members.heading")')
    expect(members).toContain('if let footer = GroupMembers.footer(details) { Text(footer).accessibilityIdentifier("details.members.footer") }')
    expect(members).not.toMatch(/Button|NavigationLink|onTapGesture|session\.api|\.run\(|Photos/)
    expect(records).toContain('public static func members(_ count: Int) -> String { "Members · \\(count)" }')
    expect(records).toContain('if details.membersTruncated && hosts == details.members.count { return nil }')
    expect(records).toContain('return details.memberCount + hosts')
  })
})

describe('the pinned record freezes its opening context and also needs the live pin state', () => {
  const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')

  it('captures the record and its context when opened, requires that context and the strip state to accept the current one, and dismisses otherwise', () => {
    expect(inbox).toContain('PinBarView(pins: pins, index: $pinIndex, pinsContext: pinsFor, current: { currentContext() }, stillShown: { pinsFor?.accepts(currentContext()) == true })')
    const bar = details.slice(details.indexOf('struct PinBarView'))
    expect(bar).toContain('openedPinId = pin.id\n                    openedContext = pinsContext\n                    presented = true')
    expect(bar).toContain('.navigationDestination(isPresented: $presented) {')
    expect(bar).toContain('PinnedMessageScreen(record: GroupRecords.pin(withId: id, in: pins), accepts: { context.accepts(current()) && stillShown() })')
    expect(bar).not.toContain('NavigationLink')
    const full = details.slice(details.indexOf('struct PinnedMessageScreen'), details.indexOf('struct AnchoredMessagesScreen'))
    expect(full).toContain('let record: PinRecord?')
    expect(full).toContain('if let record, accepts() { content(record) } else { Color.clear.onAppear { dismiss() } }')
    expect(full).toContain('Button(GroupDetailsCopy.backToChat) { dismiss() }')
  })

  it('looks the opened pin up by id in the latest accepted page, so a removed pin dismisses and a re-projected author renders as now authorized', () => {
    expect(records).toContain('public static func pin(withId id: String, in page: GroupRecordPage<PinRecord>) -> PinRecord? { page.items.first { $0.id == id } }')
    expect(details).not.toContain('openedRecord')
  })

  it('drops the pins and the gate when a same-viewer groupDetails read is denied or the thread is not found, but keeps them on a transient failure', () => {
    const load = inbox.slice(inbox.indexOf('private func loadPins() async {'), inbox.indexOf('private func pin(_ messageId: String) async {'))
    expect(load).toContain('if error.status == 403 || error.status == 404 {\n                pins = nil\n                pinsFor = nil\n                canPin = false\n            }')
    expect(load.indexOf('session.handle(error)')).toBeLessThan(load.indexOf('error.status == 403'))
  })
})

describe('iOS group Settings wires only the existing member and coach controls to a once-loaded, context-checked membership', () => {
  const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')
  const screen = inbox.slice(inbox.indexOf('private struct GroupSettingsScreen'), inbox.indexOf('private struct NotificationsScreen'))
  const kit = readFileSync('ios-native/VamoKit/Sources/VamoKit/GroupChat.swift', 'utf8')

  it('loads membership once per viewer and thread, drops late or stale answers, and shows loading or an error instead of a guessed state', () => {
    expect(screen).toContain('private var loadedMembership: GroupMembership? { membershipFor?.accepts(context()) == true ? fetched : nil }')
    expect(screen).toContain('@State private var fetched: GroupMembership?')
    expect(screen.match(/(?:let|var) membership: GroupMembership\\?/g)).toHaveLength(1)
    expect(screen).toContain('.task(id: context()) { await loadMembership() }')
    const load = screen.slice(screen.indexOf('private func loadMembership() async {'), screen.indexOf('private func clearMembership()'))
    expect(load).toContain('guard started.userId != nil else { return }')
    expect(load).toContain('try await session.api.run(.messagesMembers, ThreadIdInput(threadId: threadId))')
    expect(load).toContain('if GroupChat.isDenial(error) { clearMembership() }')
    expect(load).toContain('let startedEpoch = epoch')
    expect(load.match(/started\.accepts\(context\(\)\), startedEpoch == epoch else \{ return \}/g)).toHaveLength(3)
    expect(load).toContain('membershipFor = started\n            membershipFailed = false\n            if recovering {')
    const cleared = screen.slice(screen.indexOf('private func clearMembership()'), screen.indexOf('private func dispatch<T>'))
    expect(load).toContain('let recovering = deniedFor != nil')
    expect(load).toContain('if recovering {\n                await reconcile(started)\n                guard !Task.isCancelled, started.accepts(context()), startedEpoch == epoch else { return }\n            }\n            deniedFor = nil')
    expect(screen).toContain('if let loaded = loadedMembership, !denied {')
    expect(cleared).toContain('membershipFailed = true\n        deniedFor = context()\n        epoch += 1\n        mode = nil\n        modeFor = nil\n        clearIntents()')
    expect(load).toContain('if loadedMembership == nil { membershipFailed = true }')
    expect(screen).toContain('ProgressView().frame(maxWidth: .infinity, minHeight: 44).accessibilityIdentifier("group.settings.loading")')
    expect(screen).toContain('.accessibilityIdentifier("group.settings.membershipFailed")')
  })

  it('opens each confirmation with the tapped viewer, thread and generation, and cancels or clears it when the scope, the membership or the capability changes', () => {
    expect(screen).toContain('@State private var showIntent: ShowIntent?')
    expect(screen).toContain('@State private var leaveIntent: GroupContext?')
    expect(screen).toContain('let tapped = context()\n        guard tapped.userId != nil, !writesBusy, GroupChat.canDispatchShowName(wanted, membership: loaded) else { return }')
    expect(screen).toContain('showIntent = ShowIntent(context: tapped, warning: warning)')
    expect(screen).toContain('Button(role: .destructive) { leaveIntent = context() } label: {')
    expect(screen).toContain('titleVisibility: .visible, presenting: showIntent) { intent in')
    expect(screen).toContain('titleVisibility: .visible, presenting: leaveIntent) { intended in')
    expect(screen).toContain('Button(GroupChatCopy.leaveConfirmButton, role: .destructive) { Task { await leave(intended: intended) } }')
    expect(screen.match(/Button\("Cancel", role: \.cancel\) \{\}/g)).toHaveLength(2)
    expect(screen).toContain('.onChange(of: context()) { _, _ in clearIntents(); mode = nil; modeFor = nil }')
    expect(screen).toContain('.onChange(of: loadedMembership) { _, _ in clearIntents() }')
    expect(screen).toContain('showIntent = nil\n        leaveIntent = nil')
  })

  it('rechecks the intended scope and the latest eligibility immediately before every write, never overlaps the Mute machine, and ignores a stale completion', () => {
    expect(screen).toContain('private var writesBusy: Bool { working || machine.activeID != nil }')
    expect(screen).toContain('.disabled(machine.activeID != nil || working)')
    expect(screen).toContain('guard intended.userId != nil, intended.accepts(context()), !denied, !writesBusy, GroupChat.canDispatchShowName(show, confirmedWarning: warning, membership: loadedMembership) else { return }')
    expect(screen).toContain('Button(GroupChatCopy.showNameConfirmButton) { Task { await setShowName(true, intended: intent.context, warning: intent.warning) } }')
    expect(screen).toContain('guard intended.userId != nil, intended.accepts(context()), !denied, !writesBusy, GroupChat.canDispatchLeave(thread, membership: loadedMembership) else { return }')
    expect(screen).toContain('guard intended.userId != nil, intended.accepts(context()), !denied, !writesBusy, GroupChat.canDispatchMode(thread, value: value, shown: shownMode) else { return }')
    const send = screen.slice(screen.indexOf('private func dispatch<T>'), screen.indexOf('private func setShowName'))
    expect(send).toContain('let result = try await action()\n            guard !Task.isCancelled, intended.accepts(context()) else { return nil }\n            session.dataChanged()\n            return result')
    expect(send).toContain('} catch {\n            guard !Task.isCancelled, intended.accepts(context()) else { return nil }\n            session.handle(error)')
    expect(send.indexOf('guard !Task.isCancelled, intended.accepts(context())')).toBeLessThan(send.indexOf('session.dataChanged()'))
    for (const effect of ['toasts.success(GroupChatCopy.saved)\n        await loadMembership()', 'toasts.success(GroupChatCopy.left)', 'mode = result.mode']) {
      const at = screen.indexOf(effect)
      expect(at).toBeGreaterThan(-1)
      expect(screen.slice(Math.max(0, at - 90), at)).toContain('guard !Task.isCancelled, intended.accepts(context()) else { return }')
    }
    expect(send).toContain('if GroupChat.isDenial(error) { clearMembership() } else { toasts.error(error) }')
    expect(screen).toContain('try await session.api.run(.messagesSetShowName, ShowNameInput(threadId: threadId, show: show))')
    expect(screen).toContain('try await session.api.run(.messagesLeave, ThreadIdInput(threadId: threadId))')
    expect(screen).toContain('navigator.open(.messages, isProvider: session.account?.isProvider ?? false)')
    expect(screen).toContain('try await session.api.run(.messagesSetMode, ThreadModeInput(threadId: threadId, mode: value))')
    expect(screen).toContain('if thread.coach == false { memberRows }')
    expect(kit).toContain('public static func isDenial(_ error: APIError) -> Bool { error.status == 403 || error.status == 404 }')
  })

  it('binds the mode override to its scope and offers Who can send messages only to a coach, leaving Mute, Notifications and the menu alone', () => {
    expect(screen).toContain('private var shownMode: String? { modeFor?.accepts(context()) == true ? (mode ?? thread.mode) : thread.mode }')
    expect(screen).toContain('mode = result.mode\n        modeFor = intended')
    expect(screen).toContain('if GroupChat.canSetMode(thread), !denied { modeSection }')
    expect(screen).toContain('private var denied: Bool { deniedFor?.accepts(context()) == true }')
    expect(screen).toContain('ForEach([("chat", GroupChatCopy.everyone), ("announcement", GroupChatCopy.onlyMe)], id: \\.0) { value, title in')
    expect(screen).toContain('Button { let tapped = context(); Task { await setMode(value, intended: tapped) } } label: {')
    expect(screen).toContain('Text(GroupChatCopy.whoCanSend)')
    expect(screen).toContain('.accessibilityIdentifier("group.settings.notifications")')
    expect(screen).toContain('.accessibilityIdentifier("group.settings.mute")')
    const menu = inbox.slice(inbox.indexOf('.accessibilityLabel("Chat menu")'), inbox.indexOf('Color.clear.frame(width: 44, height: 44).accessibilityHidden(true)'))
    expect(menu).not.toContain('Leave')
    expect(menu).toContain('group.menu.search')
    expect(menu).toContain('group.menu.details')
    expect(menu).toContain('group.menu.settings')
  })
})
