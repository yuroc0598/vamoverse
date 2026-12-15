import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(p, 'utf8')
const page = read('src/app/(app)/messages/[id]/page.tsx')
const conversation = read('src/app/(app)/messages/[id]/conversation.tsx')
const bar = read('src/components/chat/pin-bar.tsx')
const menu = read('src/components/chat/thread-menu.tsx')
const inbox = read('ios-native/Vamoverse/InboxScreens.swift')
const details = read('ios-native/Vamoverse/GroupDetailsScreen.swift')
const rows = read('ios-native/VamoKit/Sources/VamoKit/ChatRows.swift')
const records = read('ios-native/VamoKit/Sources/VamoKit/GroupRecords.swift')

const headerAt = page.indexOf('const header = group ? (')
const group = page.slice(headerAt, page.indexOf(') : (', headerAt))
const direct = page.slice(page.indexOf(') : (', headerAt), page.indexOf('  return (', headerAt))
const groupRow = conversation.slice(conversation.indexOf(') : (\n            <li key={m.id} data-msg={m.id} className={cn(\'flex gap-2'), conversation.indexOf('  if (denied) return null'))
const directRow = conversation.slice(conversation.indexOf(') : !group ? ('), conversation.indexOf(') : (\n            <li key={m.id} data-msg={m.id} className={cn(\'flex gap-2'))

describe('Web Group thread header and surface match the accepted 1:1 treatment, Group only', () => {
  it('uses the plain accent menu button and a thin header divider, with the menu items and gates unchanged', () => {
    expect(group).toContain('data-ep-header')
    expect(group).toContain('<EpBack href="/messages" label={ME_TABS_COPY.chat} data-log="thread.back" />')
    expect(group).toContain('<ThreadMenu tone="emerald" searchHref={`/messages/${thread.id}/search`} detailsHref={`/messages/${thread.id}/info`} detailsLabel={threadDetailsLabel(thread.eventId)} settingsHref={`/messages/${thread.id}/settings`} plain />')
    expect(group).toContain('{coachTools && <InviteToButton')
    expect(direct).toContain('plain />')
    expect(menu).toContain("plain ? cn('rounded-lg text-clay-500 hover:bg-gray-50 active:bg-clay-50', open && 'bg-clay-50')")
  })
})

describe('Web Group rows show the own portrait and the real time, no own label, with announcement styling and fences intact', () => {
  it('puts a trailing inert own portrait from the projected real photo only, and no author label inside the bubble, for own text including announcements', () => {
    expect(groupRow).toContain("m.mine ? 'items-start justify-end' : 'items-end justify-start'")
    expect(groupRow).toContain('{m.mine && <span aria-hidden="true" data-own-portrait><Avatar name={m.senderName} photoUrl={tapPhoto(m.senderShownAs, m.senderPhotoUrl)} size={28} /></span>}')
    expect(groupRow.indexOf('</span>\n              {m.mine && <span aria-hidden="true" data-own-portrait>')).toBeGreaterThan(-1)
    expect(groupRow).not.toContain('{C.me}')
    expect(groupRow).not.toContain('data-log="chat.author"')
    expect(groupRow.indexOf('data-announcement')).toBeLessThan(groupRow.indexOf('<MentionText'))
    const own = groupRow.slice(groupRow.indexOf('data-own-portrait'), groupRow.indexOf('</li>', groupRow.indexOf('data-own-portrait')))
    expect(own).not.toMatch(/AvatarTap|Link|onClick|resolveTap/)
  })

  it('keeps the peer avatar tap, alias label and announcement styling, and adds the genuine time under every group text message', () => {
    expect(groupRow).toContain('{group && !m.mine && <AvatarTap action={resolveTap({ shownAs: m.senderShownAs, profile: m.senderProfile, mine: m.mine, row: m.kind, name: m.senderName, from: `/messages/${threadId}` })} name={m.senderName} photoUrl={tapPhoto(m.senderShownAs, m.senderPhotoUrl)} size={28} />}')
    expect(groupRow).toContain('{group && !m.mine && <span className="text-xs text-emerald-pearl-readable">{m.senderName}</span>}')
    expect(groupRow).toContain("m.isAnnouncement ? 'border border-l-4 border-[#e2b579] border-l-[#a65013] bg-[#fff3df] text-[#422006]'")
    expect(groupRow).toContain('<time dateTime={m.createdAt} className="mt-0.5 text-xs text-emerald-pearl-readable" data-log="chat.time">{messageTime(m.createdAt, zone)}</time>')
    expect(groupRow).toContain('mine={m.mine && !m.isAnnouncement}')
    expect(groupRow).toContain('{...(pinnable(pins.canPin, m.kind, group) ? pinHandlers(m.id)')
  })

  it('shows the real stored time on system rows too, with no face, name, Me or new action, and leaves the 1:1 row exactly as it was', () => {
    const system = conversation.slice(conversation.indexOf("m.kind === 'system' ? ("), conversation.indexOf(') : !group ? ('))
    expect(system).toContain('<time dateTime={m.createdAt} className="block text-[11px] text-emerald-pearl-readable" data-log="chat.time">{messageTime(m.createdAt, zone)}</time>')
    expect(system).not.toContain('!group &&')
    expect(system).not.toMatch(/Avatar|C\.me|senderName|isAnnouncement/)
    expect(system).toContain('{m.updateAction && <>')
    expect(conversation).toContain("const entries = group ? messages.map((item): Entry<Item> => ({ type: 'row', item })) : groupUpdates(")
    expect(directRow).toContain('<AvatarTap action={resolveTap({ shownAs: m.senderShownAs, profile: m.senderProfile, mine: m.mine, row: m.kind, name: m.senderName, from: `/messages/${threadId}` })} name={m.senderName} photoUrl={tapPhoto(m.senderShownAs, m.senderPhotoUrl)} size={28} />')
    expect(directRow).toContain("m.mine && 'flex-row-reverse'")
  })
})

describe('the Web pin strip is author face, text and the exact counter, with no standalone pin glyph', () => {
  it('has no pin icon, keeps open, Next pin with the counter and the author face', () => {
    expect(bar).toContain('rounded-[11px] bg-emerald-pearl-pearl-white')
    expect(bar).not.toMatch(/border-(y|t)\b/)
    expect(bar).not.toContain('lucide-react')
    expect(bar).not.toMatch(/<Pin\b/)
    expect(bar).toContain('<Avatar name={pin.author.label} photoUrl={pin.author.photoUrl} size={22} />')
    expect(bar).toContain('pinCounter(C.pinOf, at, items.length)')
    expect(bar).toContain("{items.length > 1 && (")
    expect(bar).toContain('aria-label={C.nextPin}')
    expect(bar).toContain('data-log="chat.pin.open"')
    expect(bar).toContain('data-log="chat.pin.next"')
  })
})

describe('iOS Group thread wires only the Group gaps', () => {
  it('shows no Me label, the real time and a trailing inert own portrait for own group text, announcements included, through a Group-only guarded face', () => {
    const bubble = inbox.slice(inbox.indexOf('private func bubble(_ message: ChatMessage, threadKind: String)'), inbox.indexOf('private func directRows'))
    expect(bubble).toContain('if ChatProfileTap.showsAvatar(message, threadKind: threadKind) { avatar(message, threadKind: threadKind) }')
    expect(bubble).toContain('if !message.mine { Text(message.senderName)')
    expect(bubble).toContain('if message.mine { groupOwnFace(message, threadKind: threadKind) }')
    expect(bubble).toContain('.contextMenu { pinMenu(message) }\n                Text(ChatMessageTime.text(message.createdAt, now: Date(), calendar: ChatMessageTime.calendar())).font(.caption2).foregroundStyle(EP.ink)\n                sentViaLabel(message)\n            }\n            if message.mine { groupOwnFace(message, threadKind: threadKind) }')
    expect(bubble).not.toContain('if message.kind == "text" {\n                    Text(ChatMessageTime')
    expect(bubble).not.toContain('ChatRowCopy.me')
    expect(bubble).toContain('private func groupBubbleBody(_ message: ChatMessage) -> some View {\n        bubbleContent(message)\n    }')
    expect(bubble).toContain('ChatProfileTap.groupOwnFace(message, threadKind: threadKind, loaded: loadedContext, current: currentContext())')
    expect(bubble).toContain('.accessibilityHidden(true)')
    expect(bubble).toContain('.chatBubbleOrAnnouncementLook(mine: message.mine, announcement: message.isAnnouncement)')
    expect(rows).toContain('guard ChatList.isGroup(threadKind), message.mine, message.kind == "text", let loaded, loaded.accepts(current) else { return .none }')
    expect(rows).toContain('guard ChatList.oneToOneKinds.contains(threadKind), message.mine, message.kind == "text" else { return .none }')
  })

  it('removes only the strip pin glyph, keeping the author face, the counter text and an accessible Next pin with its position as the value', () => {
    const strip = details.slice(details.indexOf('struct PinBarView'))
    expect(strip).not.toContain('GroupDetailsCopy.pinIcon')
    expect(strip).toContain('RecordAvatar(author: pin.author, size: GroupLookSpec.pinAvatarSize)')
    expect(strip).toContain('Button(GroupDetailsCopy.nextPin(index: shown, count: count))')
    expect(strip).toContain('.accessibilityLabel(GroupDetailsCopy.nextPinLabel)\n                        .accessibilityValue(GroupDetailsCopy.pinPosition(index: shown, count: count))')
    expect(strip).toContain('.accessibilityIdentifier("pinbar.next")')
    expect(strip).toContain('.accessibilityIdentifier("pinbar.open")')
    expect(records).toContain('public static let nextPinLabel = "Next pin"')
    expect(records).toContain('public static func pinPosition(index: Int, count: Int) -> String { "\\(index + 1) of \\(count)" }')
  })
})

describe('native Group thread uses the r6 sheet without a doubled strip border', () => {
  it('places one Group pin above the messages without a separate header divider and keeps the legacy light strip hairline', () => {
    const thread = inbox.slice(inbox.indexOf('struct ConversationScreen'), inbox.indexOf('struct GroupSettingsScreen'))
    expect(thread).toContain('var body: some View { chatBody.chatScreen() }')
    expect(thread).not.toContain('ChatHeaderDivider()')
    expect(thread.match(/PinBarView\(pins:/g) ?? []).toHaveLength(2)
    expect(thread).toContain('if GroupChat.isGroup(conversation.thread), let pins, pinsFor?.accepts(currentContext()) == true {\n                        PinBarView(')
    const strip = details.slice(details.indexOf('struct PinBarView'))
    expect(strip).not.toContain('.overlay(alignment: .top)')
    expect(strip).toContain('.overlay(alignment: .bottom) { if scheme == .light && !ep { Rectangle().fill(Color(hex: GroupLookSpec.pinBarBorder)).frame(height: 1) } }')
    const look = read('ios-native/Vamoverse/ChatLook.swift')
    expect(look).toContain('func chatScreen() -> some View { EPScreen { self } }')
    const composer = look.slice(look.indexOf('struct ChatComposerBarLook'), look.indexOf('struct ChatSendTint'))
    expect(composer).toContain('.overlay(alignment: .top) { Rectangle().fill(scheme == .light ? (ep ? EP.line : CalendarPalette.line) : Color.clear).frame(height: 1) }')
    for (const other of ['GroupDetailsScreen.swift', 'ChatSearchScreen.swift', 'ChatThumb.swift', 'MainTabs.swift']) expect(read(`ios-native/Vamoverse/${other}`)).not.toContain('ChatHeaderDivider')
  })
})
