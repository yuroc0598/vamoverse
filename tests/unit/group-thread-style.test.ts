import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(p, 'utf8')
const bar = read('src/components/chat/pin-bar.tsx')
const conversation = read('src/app/(app)/messages/[id]/conversation.tsx')
const details = read('ios-native/Vamoverse/GroupDetailsScreen.swift')
const inbox = read('ios-native/Vamoverse/InboxScreens.swift')
const look = read('ios-native/Vamoverse/ChatLook.swift')
const spec = read('ios-native/VamoKit/Sources/VamoKit/GroupLookSpec.swift')
const frozen = read('mocks/spec/index.html')

describe('the frozen light After tokens exist in the spec for the strip and the announcement bubble', () => {
  it('has the exact colors, borders and one-line ellipsis the product copies', () => {
    expect(frozen).toContain('.group-pinbar{display:flex;align-items:center;gap:4px;padding:0 12px;border-block:1px solid #eee;background:#fff8f1;flex:none}')
    expect(frozen).toContain('.pin-open span:last-child{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}')
    expect(frozen).toContain('.pin-step{flex:none;color:#9a3412;white-space:nowrap}')
    expect(frozen).toContain('.announcement-bubble,.announcement-bubble.me{background:#fff3df;color:#422006;border:1px solid #e2b579;border-left:4px solid #a65013}')
    expect(frozen).toContain('.bub.announcement-bubble .announcement-label{display:flex;gap:5px;align-items:center;color:#713f12!important;font-weight:750;border-bottom:1px solid #ebcfa7;margin-bottom:5px;padding-bottom:4px}')
  })
})

describe('Web group thread strip and announcement bubble use those tokens', () => {
  it('shows a full-width cream bar with only its bottom edge under the header divider, one truncated line, a 22px author and a burnt-orange non-wrapping marker', () => {
    expect(bar).toContain('className="mb-3 flex items-center gap-1 border-b border-[#eee] bg-[#fff8f1] px-3" data-pinbar')
    expect(bar).not.toContain('border-y')
    expect(bar).not.toContain('border-t')
    expect(bar).toContain('flex min-h-11 min-w-0 flex-1 items-center gap-[5px] text-left text-sm')
    expect(bar).toContain('size={22}')
    expect(bar).toContain('<span className="min-w-0 flex-1 truncate">')
    expect(bar).toContain('whitespace-nowrap text-sm font-medium tabular-nums text-[#9a3412]')
    expect(bar).not.toContain('rounded-lg border bg-white')
    expect(bar).toContain('data-log="chat.pin.open"')
    expect(bar).toContain('onClick={() => setOpen(false)}')
    expect(bar).toContain('{C.backToChat}')
  })

  it('styles the announced message as the frozen bubble with its label, tied only to the real flag and only in groups', () => {
    expect(conversation).toContain("m.isAnnouncement ? 'border border-l-4 border-[#e2b579] border-l-[#a65013] bg-[#fff3df] text-[#422006]' : m.mine ? 'bg-clay-500 text-white' : 'border bg-white'")
    expect(conversation).toContain('<small className="mb-[5px] flex items-center gap-[5px] border-b border-[#ebcfa7] pb-1 text-[11px] font-[750] text-[#713f12]" data-announcement>')
    expect(conversation).toContain('mine={m.mine && !m.isAnnouncement}')
    const direct = conversation.slice(conversation.indexOf('!group ? ('), conversation.indexOf(') : (', conversation.indexOf('!group ? (')))
    expect(direct).not.toContain('isAnnouncement')
  })
})

describe('iOS group thread strip and announcement bubble use the same tokens, in light, with dark and large text kept legible', () => {
  it('keeps the exact values in one spec and applies them in light only for the strip', () => {
    for (const [name, value] of [['pinBarFill', '0xFFF8F1'], ['pinBarBorder', '0xEEEEEE'], ['pinStep', '0x9A3412'], ['announcementFill', '0xFFF3DF'], ['announcementInk', '0x422006'], ['announcementBorder', '0xE2B579'], ['announcementBar', '0xA65013'], ['announcementLabel', '0x713F12'], ['announcementDivider', '0xEBCFA7']]) {
      expect(spec).toContain(`public static let ${name} = ${value}`)
    }
    const strip = details.slice(details.indexOf('struct PinBarView'))
    expect(strip).toContain('.background(scheme == .light ? AnyShapeStyle(Color(hex: GroupLookSpec.pinBarFill)) : AnyShapeStyle(Material.bar))')
    expect(strip).not.toContain('.overlay(alignment: .top)')
    expect(strip).toContain('.overlay(alignment: .bottom) { if scheme == .light { Rectangle().fill(Color(hex: GroupLookSpec.pinBarBorder)).frame(height: 1) } }')
    expect(strip).toContain('.padding(.horizontal, GroupLookSpec.pinBarHorizontalPadding)')
    expect(strip).toContain('RecordAvatar(author: pin.author, size: GroupLookSpec.pinAvatarSize)')
    expect(strip).toContain('.lineLimit(typeSize.isAccessibilitySize ? 3 : 1).truncationMode(.tail)')
    expect(strip).toContain('.foregroundStyle(scheme == .light ? Color(hex: GroupLookSpec.pinStep) : Color.accentColor)')
    expect(strip).toContain('.fixedSize()')
    expect(strip).toContain('.accessibilityLabel("\\(pin.label): \\(pin.displayString)")')
    expect(strip).toContain('.navigationDestination(isPresented: $presented) {')
  })

  it('draws the announced bubble with fixed readable colors and a left bar in the thread and the anchored window, and leaves other bubbles unchanged', () => {
    expect(look).toContain('.chatBubbleOrAnnouncementLook(mine: Bool, announcement: Bool)'.replace('.chat', 'func chat'))
    expect(look).toContain('if announcement { content.modifier(AnnouncementBubbleLook()) } else { content.modifier(ChatBubbleLook(mine: mine)) }')
    expect(look).toContain('.foregroundStyle(Color(hex: GroupLookSpec.announcementInk))')
    expect(look).toContain('.overlay(alignment: .leading) { Rectangle().fill(Color(hex: GroupLookSpec.announcementBar)).frame(width: GroupLookSpec.announcementBarWidth) }')
    expect(inbox).toContain('.chatBubbleOrAnnouncementLook(mine: message.mine, announcement: message.isAnnouncement)')
    expect(details).toContain('.modifier(AnchoredBubbleFill(mine: message.mine, announcement: message.isAnnouncement))')
    expect(details).toContain('content.background(mine ? Color.accentColor.opacity(0.18) : Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 16))')
    const label = details.slice(details.indexOf('struct AnnouncementLabel'), details.indexOf('struct AnchoredBubbleFill'))
    expect(label).toContain('.font(.caption2.weight(.bold))')
    expect(label).toContain('.foregroundStyle(Color(hex: GroupLookSpec.announcementLabel))')
    expect(label).toContain('.overlay(alignment: .bottom) { Rectangle().fill(Color(hex: GroupLookSpec.announcementDivider)).frame(height: 1) }')
    expect(label).toContain('.accessibilityIdentifier("message.announcementLabel")')
  })
})
