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

const group = page.slice(page.indexOf('{group ? ('), page.indexOf(') : (', page.indexOf('{group ? (')))
const direct = page.slice(page.indexOf(') : (', page.indexOf('{group ? (')), page.indexOf('{group && <PinBar'))
const groupRow = conversation.slice(conversation.indexOf(') : (\n            <li key={m.id} data-msg={m.id} className={cn(\'flex gap-2'), conversation.indexOf('  if (denied) return null'))
const directRow = conversation.slice(conversation.indexOf(') : !group ? ('), conversation.indexOf(') : (\n            <li key={m.id} data-msg={m.id} className={cn(\'flex gap-2'))

describe('Web Group thread header and surface match the accepted 1:1 treatment, Group only', () => {
  it('uses the plain accent menu button and a thin header divider, with the menu items and gates unchanged', () => {
    expect(group).toContain('className="mb-3 flex items-center gap-2 border-b border-[#E3E3E6] pb-2"')
    expect(group).toContain('<ThreadMenu searchHref={`/messages/${thread.id}/search`} detailsHref={`/messages/${thread.id}/info`} settingsHref={`/messages/${thread.id}/settings`} plain />')
    expect(group).toContain('{coachTools && <InviteToButton')
    expect(direct).toContain('plain />')
    expect(menu).toContain("plain ? cn('rounded-lg text-clay-500 hover:bg-gray-50 active:bg-clay-50', open && 'bg-clay-50')")
  })

  it('drops the boxed bordered conversation panel for the same quiet full-width surface as 1:1, keeping the composer and restricted footer', () => {
    expect(conversation).toContain('<ol className="flex-1 space-y-3 overflow-y-auto px-1 py-3" aria-live="polite">')
    expect(conversation).not.toContain('rounded-lg border bg-muted p-4')
    expect(conversation).toContain('{cantSend ? (')
    expect(conversation).toContain("<form className={cn('mt-3 flex gap-2', group ? 'pb-2 md:pb-3' : 'pb-3')}")
  })
})

describe('Web Group rows show the own portrait, Me, and the real time, with announcement styling and fences intact', () => {
  it('puts a trailing inert own portrait from the projected real photo only, and Me inside the bubble above the announcement label, for own text including announcements', () => {
    expect(groupRow).toContain("m.mine ? 'items-start justify-end' : 'items-end justify-start'")
    expect(groupRow).toContain('{m.mine && <span aria-hidden="true" data-own-portrait><Avatar name={m.senderName} photoUrl={tapPhoto(m.senderShownAs, m.senderPhotoUrl)} size={28} /></span>}')
    expect(groupRow.indexOf('</span>\n              {m.mine && <span aria-hidden="true" data-own-portrait>')).toBeGreaterThan(-1)
    expect(groupRow).toContain("{m.mine && <small className={cn('mb-0.5 block text-xs font-semibold', m.isAnnouncement ? 'text-[#713f12]' : 'text-white/85')} data-log=\"chat.author\">{C.me}</small>}")
    expect(groupRow.indexOf('{C.me}')).toBeLessThan(groupRow.indexOf('data-announcement'))
    expect(groupRow.indexOf('data-announcement')).toBeLessThan(groupRow.indexOf('<MentionText'))
    const own = groupRow.slice(groupRow.indexOf('data-own-portrait'), groupRow.indexOf('</li>', groupRow.indexOf('data-own-portrait')))
    expect(own).not.toMatch(/AvatarTap|Link|onClick|resolveTap/)
  })

  it('keeps the peer avatar tap, alias label and announcement styling, and adds the genuine time under every group text message', () => {
    expect(groupRow).toContain('{group && !m.mine && <AvatarTap action={resolveTap({ shownAs: m.senderShownAs, profile: m.senderProfile, mine: m.mine, row: m.kind, name: m.senderName, from: `/messages/${threadId}` })} name={m.senderName} photoUrl={tapPhoto(m.senderShownAs, m.senderPhotoUrl)} size={28} />}')
    expect(groupRow).toContain('{group && !m.mine && <span className="text-xs text-muted-foreground">{m.senderName}</span>}')
    expect(groupRow).toContain("m.isAnnouncement ? 'border border-l-4 border-[#e2b579] border-l-[#a65013] bg-[#fff3df] text-[#422006]'")
    expect(groupRow).toContain('<time dateTime={m.createdAt} className="mt-0.5 text-xs text-muted-foreground" data-log="chat.time">{messageTime(m.createdAt, zone)}</time>')
    expect(groupRow).toContain('mine={m.mine && !m.isAnnouncement}')
    expect(groupRow).toContain('{...(pinnable(pins.canPin, m.kind, group) ? pinHandlers(m.id)')
  })

  it('shows the real stored time on system rows too, with no face, name, Me or new action, and leaves the 1:1 row exactly as it was', () => {
    const system = conversation.slice(conversation.indexOf("m.kind === 'system' ? ("), conversation.indexOf(') : !group ? ('))
    expect(system).toContain('<time dateTime={m.createdAt} className="block text-[11px] text-muted-foreground" data-log="chat.time">{messageTime(m.createdAt, zone)}</time>')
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
    expect(bar).toContain('border-b border-[#eee] bg-[#fff8f1]')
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
  it('shows Me, the real time and a trailing inert own portrait for own group text, announcements included, through a Group-only guarded face', () => {
    const bubble = inbox.slice(inbox.indexOf('private func bubble(_ message: ChatMessage, threadKind: String)'), inbox.indexOf('private func directRows'))
    expect(bubble).toContain('if message.mine { groupOwnFace(message, threadKind: threadKind) }')
    expect(bubble).toContain('.contextMenu { pinMenu(message) }\n                Text(ChatMessageTime.text(message.createdAt, now: Date(), calendar: ChatMessageTime.calendar())).font(.caption2).foregroundStyle(ChatMutedStyle())\n            }\n            if message.mine { groupOwnFace(message, threadKind: threadKind) }')
    expect(bubble).not.toContain('if message.kind == "text" {\n                    Text(ChatMessageTime')
    expect(bubble).toContain('if message.mine && message.kind == "text" {\n            VStack(alignment: .leading, spacing: 2) {\n                Text(ChatRowCopy.me).font(.caption.weight(.semibold)).opacity(0.85)\n                bubbleContent(message)')
    expect(bubble).toContain('} else {\n            bubbleContent(message)\n        }')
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
    expect(details).toContain('Text(GroupDetailsCopy.announcementLabel)')
    expect(records).toContain('public static let nextPinLabel = "Next pin"')
    expect(records).toContain('public static func pinPosition(index: Int, count: Int) -> String { "\\(index + 1) of \\(count)" }')
  })
})

describe('native Group thread gets the one header divider and does not double the strip border', () => {
  it('applies the existing divider for 1:1 and Group above the strip or the messages, once, and the strip keeps only its bottom hairline', () => {
    expect(inbox.match(/ChatHeaderDivider\(\)/g)).toHaveLength(1)
    expect(inbox).toContain('VStack(spacing: 0) {\n                    if DirectChat.isOneToOne(conversation.thread) || GroupChat.isGroup(conversation.thread) { ChatHeaderDivider() }\n                    if GroupChat.isGroup(conversation.thread), let pins, pinsFor?.accepts(currentContext()) == true {\n                        PinBarView(')
    const strip = details.slice(details.indexOf('struct PinBarView'))
    expect(strip).not.toContain('.overlay(alignment: .top)')
    expect(strip).toContain('.overlay(alignment: .bottom) { if scheme == .light { Rectangle().fill(Color(hex: GroupLookSpec.pinBarBorder)).frame(height: 1) } }')
    expect(read('ios-native/Vamoverse/ChatLook.swift')).toContain('.fill(scheme == .light ? CalendarPalette.line : Color(.separator))')
    for (const other of ['GroupDetailsScreen.swift', 'ChatSearchScreen.swift', 'ChatThumb.swift', 'MainTabs.swift']) expect(read(`ios-native/Vamoverse/${other}`)).not.toContain('ChatHeaderDivider')
  })
})
