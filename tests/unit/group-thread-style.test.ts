import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(p, 'utf8')
const bar = read('src/components/chat/pin-bar.tsx')
const conversation = read('src/app/(app)/messages/[id]/conversation.tsx')
const details = read('ios-native/Vamoverse/GroupDetailsScreen.swift')
const look = read('ios-native/Vamoverse/ChatLook.swift')
const frozen = read('mocks/spec/index.html')

describe('the approved r7 iOS mock includes the group pin and announcement styles', () => {
  it('uses a Mint Tint pin strip and announcement bubble, with readable text and wrapping in the iOS sheet', () => {
    expect(frozen).toContain('html[data-pb-look=after] #stage .ep-sheet .group-pinbar{margin:0 0 14px;padding:0 9px;border:0;border-radius:11px;background:var(--r7-tint)!important;color:var(--r7-ink);position:relative;top:auto}')
    expect(frozen).toContain('html[data-pb-look=after] #stage .phone .ep-sheet .group-pinbar .pin-open span:last-child{white-space:normal;text-overflow:clip;overflow-wrap:break-word}')
    expect(frozen).toContain('html[data-pb-look=after] #stage .ep-sheet .group-pinbar .pin-open span:first-child{color:var(--r7-primary)!important}')
    expect(frozen).toContain('.announcement-bubble,.announcement-bubble.me{background:var(--r7-tint);color:var(--r7-ink);border:1px solid var(--r7-sage);border-left:4px solid var(--r7-sage)}')
    expect(frozen).toContain('.bub.announcement-bubble .announcement-label{display:flex;gap:5px;align-items:center;color:var(--r7-secondary)!important;font-weight:750;border-bottom:1px solid var(--r7-sage);margin-bottom:5px;padding-bottom:4px}')
  })
})

describe('Web group thread strip and announcement bubble wiring', () => {
  it('shows a full-width cream bar with only its bottom edge under the header divider, one truncated line, a 22px author and a burnt-orange non-wrapping marker', () => {
    expect(bar).toContain('className="mb-3 flex items-center gap-1 rounded-[11px] bg-emerald-pearl-pearl-white px-[9px] text-emerald-pearl-text-on-white" data-pinbar')
    expect(bar).not.toContain('border-y')
    expect(bar).not.toContain('border-t')
    expect(bar).toContain('flex min-h-11 min-w-0 flex-1 items-center gap-[5px] text-left text-sm')
    expect(bar).toContain('size={22}')
    expect(bar).toContain('<span className="min-w-0 flex-1 truncate">')
    expect(bar).toContain('whitespace-nowrap text-sm font-medium tabular-nums text-emerald-pearl-emerald-green')
    expect(bar).not.toContain('rounded-lg border bg-white')
    expect(bar).toContain('data-log="chat.pin.open"')
    expect(bar).toContain('onClick={() => setOpen(false)}')
    expect(bar).toContain('{C.backToChat}')
  })

  it('styles the announced message as the frozen bubble with its label, tied only to the real flag and only in groups', () => {
    expect(conversation).toContain("m.isAnnouncement ? 'border border-l-4 border-[#e2b579] border-l-[#a65013] bg-[#fff3df] text-[#422006]' : m.mine ? 'bg-emerald-pearl-emerald-green text-white' : 'bg-emerald-pearl-pearl-white text-emerald-pearl-text-on-white'")
    expect(conversation).toContain('<small className="mb-[5px] flex items-center gap-[5px] border-b border-[#ebcfa7] pb-1 text-[11px] font-[750] text-[#713f12]" data-announcement>')
    const direct = conversation.slice(conversation.indexOf('!group ? ('), conversation.indexOf(') : (', conversation.indexOf('!group ? (')))
    expect(direct).not.toContain('isAnnouncement')
  })
})

describe('iOS group thread strip and announcement bubble keep the Sage & Mint and fallback paint branches', () => {
  it('uses the Mint Tint strip and preserves fallback light and dark branches and large-text truncation', () => {
    const strip = details.slice(details.indexOf('struct PinBarView'))
    expect(strip).toContain('.background(ep ? AnyShapeStyle(EP.tintMint) : (scheme == .light ? AnyShapeStyle(Color(hex: GroupLookSpec.pinBarFill)) : AnyShapeStyle(Material.bar)), in: RoundedRectangle(cornerRadius: ep ? 11 : 0, style: .continuous))')
    expect(strip).not.toContain('.overlay(alignment: .top)')
    expect(strip).toContain('.padding(.horizontal, ep ? 9 : GroupLookSpec.pinBarHorizontalPadding)')
    expect(strip).toContain('.lineLimit(typeSize.isAccessibilitySize ? 3 : 1).truncationMode(.tail)')
    expect(strip).toContain('.foregroundStyle(ep ? EP.green : (scheme == .light ? Color(hex: GroupLookSpec.pinStep) : Color.accentColor))')
    expect(strip).toContain('.fixedSize()')
  })

  it('draws the Mint Tint announcement with readable Ink and a Deep Sage left bar in the thread (announcement jump opens the live thread)', () => {
    expect(look).toContain('.chatBubbleOrAnnouncementLook(mine: Bool, announcement: Bool)'.replace('.chat', 'func chat'))
    const bubble = look.slice(look.indexOf('struct AnnouncementBubbleLook: ViewModifier'))
    expect(bubble).toContain('.foregroundStyle(EP.ink)\n            .background(EP.tintMint, in: shape)')
    expect(bubble).toContain('.overlay(alignment: .leading) { Rectangle().fill(EP.green).frame(width: GroupLookSpec.announcementBarWidth) }')
    const label = details.slice(details.indexOf('struct AnnouncementLabel'), details.indexOf('private struct GroupAnnounceLabelLook'))
    expect(label).toContain('.font(.caption2.weight(.bold))')
    expect(label).toContain('.foregroundStyle(EP.readable)')
    expect(label).toMatch(/\.overlay\(alignment: \.bottom\) \{ Rectangle\(\)\.fill\((?:EP\.hairline|Color\(hex: GroupLookSpec\.announcementDivider\))\)\.frame\(height: 1\) \}/)
  })
})

describe('chat bubbles split mine/theirs (78-1)', () => {
  it('mine is green with white text, theirs neutral grey with ink and hairline', () => {
    const bubble = look.slice(look.indexOf('struct ChatBubbleLook: ViewModifier'))
    expect(bubble).toContain('if mine { return EP.green }')
    expect(bubble).toContain('Color(hex: 0xF2F4F3)')
    expect(bubble).toContain('.foregroundStyle(mine ? (ep ? EP.white : Color.white)')
    expect(bubble).toContain('!mine && ep ? EP.hairline')
    expect(bubble).toContain('content.tint(EP.white)')
  })
})
