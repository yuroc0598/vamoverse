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

  it('loads membership once per viewer and thread, drops late or stale answers, and shows loading or an error instead of a guessed state', () => {
    expect(screen).toContain('private var loadedMembership: GroupMembership? { membershipFor?.accepts(context()) == true ? fetched : nil }')
    expect(screen).toContain('@State private var fetched: GroupMembership?')
    expect(screen.match(/(?:let|var) membership: GroupMembership\\?/g)).toHaveLength(1)
    expect(screen).toContain('.task(id: context()) { await loadMembership() }')
    const load = screen.slice(screen.indexOf('private func loadMembership() async {'), screen.indexOf('private func setShowName'))
    expect(load).toContain('guard started.userId != nil else { return }')
    expect(load).toContain('try await session.api.run(.messagesMembers, ThreadIdInput(threadId: threadId))')
    expect(load.match(/guard !Task\.isCancelled, started\.accepts\(context\(\)\) else \{ return \}/g)).toHaveLength(2)
    expect(load).toContain('if loadedMembership == nil { membershipFailed = true }')
    expect(screen).toContain('ProgressView().frame(maxWidth: .infinity, minHeight: 44).accessibilityIdentifier("group.settings.loading")')
    expect(screen).toContain('.accessibilityIdentifier("group.settings.membershipFailed")')
  })

  it('shows Show my name and photo from the server state with the existing confirmation, and Leave through the existing menu rule with its confirmation and booked note', () => {
    expect(screen).toContain('Toggle(GroupChatCopy.showName, isOn: Binding(get: { shown }, set: { tapShowName($0, loaded) }))')
    expect(screen).toContain('.confirmationDialog(GroupChatCopy.showNameConfirmTitle, isPresented: $confirmShow, titleVisibility: .visible)')
    expect(screen).toContain('Text(GroupChatCopy.showNameConfirmText(parentWarning: showNameWarning))')
    expect(screen).toContain('switch GroupChat.showNameChange(loaded) {')
    expect(screen).toContain('ForEach(Array(GroupChat.menu(thread, membership: loaded, muted: nil).enumerated()), id: \\.offset) { _, item in')
    expect(screen).toContain('if case .leave(let enabled, let note) = item {')
    expect(screen).toContain('.disabled(!enabled || working)')
    expect(screen).toContain('.confirmationDialog(GroupChatCopy.leaveConfirmTitle, isPresented: $confirmLeave, titleVisibility: .visible)')
    expect(screen).toContain('try await session.api.run(.messagesLeave, ThreadIdInput(threadId: threadId))')
    expect(screen).toContain('navigator.open(.messages, isProvider: session.account?.isProvider ?? false)')
    expect(screen).toContain('if thread.coach == false { memberRows }')
    expect(screen).toContain('try await session.api.run(.messagesSetShowName, ShowNameInput(threadId: threadId, show: show))')
  })

  it('offers Who can send messages only to the coach of a group with a known mode, as Everyone and Only me on the existing setMode, and leaves Mute and Notifications and the menu alone', () => {
    expect(screen).toContain('if GroupChat.canSetMode(thread) { modeSection }')
    expect(screen).toContain('ForEach([("chat", GroupChatCopy.everyone), ("announcement", GroupChatCopy.onlyMe)], id: \\.0) { value, title in')
    expect(screen).toContain('Text(GroupChatCopy.whoCanSend)')
    expect(screen).toContain('try await session.api.run(.messagesSetMode, ThreadModeInput(threadId: threadId, mode: value))')
    expect(screen).toContain('.accessibilityIdentifier("group.settings.notifications")')
    expect(screen).toContain('.accessibilityIdentifier("group.settings.mute")')
    const menu = inbox.slice(inbox.indexOf('.accessibilityLabel("Chat menu")'), inbox.indexOf('Color.clear.frame(width: 44, height: 44).accessibilityHidden(true)'))
    expect(menu).not.toContain('Leave')
    expect(menu).toContain('group.menu.search')
    expect(menu).toContain('group.menu.details')
    expect(menu).toContain('group.menu.settings')
  })
})
