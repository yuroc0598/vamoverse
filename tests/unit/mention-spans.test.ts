import { describe, expect, it, vi } from 'vitest'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'fs'
import { activeMention, editBindings, insertMention, mentionPayload, mentionSegments, projectedSpans } from '@/lib/mentions'
import { MentionText } from '@/components/chat/mention-text'
import { PinsProvider } from '@/components/chat/pins-context'
import { PinBar } from '@/components/chat/pin-bar'
import type { PinItem } from '@/lib/group-pins'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }))
const { Conversation } = await import('@/app/(app)/messages/[id]/conversation')

const sam = { ref: 'opaque-a', label: 'Sam Lee', photoUrl: null }
const sameName = { ...sam, ref: 'opaque-b' }
const zoe = { ref: 'opaque-z', label: 'Zoë 🎾 Park', photoUrl: null }

function draftWith(text: string, ...picks: { from: number; member: typeof sam }[]) {
  let state = { text, bindings: [] as ReturnType<typeof insertMention>['bindings'] }
  for (const { from, member } of [...picks].sort((x, y) => y.from - x.from)) {
    const caret = from + /^@[^\s@]*/.exec(text.slice(from))![0].length
    const active = activeMention(state.text, caret, state.bindings)!
    const next = insertMention(state.text, active, member, state.bindings)
    state = { text: next.text, bindings: next.bindings }
  }
  return state
}

const slice = (body: string, s: { start: number; end: number }) => body.slice(s.start, s.end)

describe('mention spans in the send payload', () => {
  it('sends 0-based UTF-16 half-open offsets into the final trimmed body, each covering @member', () => {
    const d = draftWith('  hi @Sa and @Sa  ', { from: 5, member: sam }, { from: 13, member: sameName })
    const payload = mentionPayload(d.text, d.bindings)
    expect(payload.body).toBe('hi @member and @member')
    expect(payload.mentionSpans).toEqual([{ ref: sam.ref, start: 3, end: 10 }, { ref: sameName.ref, start: 15, end: 22 }])
    for (const s of payload.mentionSpans!) expect(slice(payload.body, s)).toBe('@member')
  })

  it('counts surrogate pairs as two units before, between and inside bound names', () => {
    const d = draftWith('🎾🎾 @Zo then 🙂 @Zo', { from: 5, member: zoe }, { from: 17, member: zoe })
    const payload = mentionPayload(d.text, d.bindings)
    expect(payload.body).toBe('🎾🎾 @member then 🙂 @member')
    expect(payload.mentionSpans).toEqual([{ ref: zoe.ref, start: 5, end: 12 }, { ref: zoe.ref, start: 21, end: 28 }])
    expect(payload.mentions).toEqual([zoe.ref])
    for (const s of payload.mentionSpans!) expect(slice(payload.body, s)).toBe('@member')
  })

  it('keeps spans on the selected occurrences after edits before them', () => {
    const d = draftWith('@Sa', { from: 0, member: sam })
    const typed = '🙂 ' + d.text
    const bindings = editBindings(d.bindings, { text: d.text, start: 0, end: 0, kind: 'insertText' }, typed)!
    const payload = mentionPayload(typed, bindings)
    expect(payload.body).toBe('🙂 @member')
    expect(payload.mentionSpans).toEqual([{ ref: sam.ref, start: 3, end: 10 }])
  })

  it('never makes a span for a typed or pasted lookalike, and sends neither field without a binding', () => {
    const typed = mentionPayload('@Sam.Lee @member hello', [])
    expect(typed).toEqual({ body: '@Sam.Lee @member hello' })
    const d = draftWith('@Sam.Lee hi @Sa', { from: 12, member: sam })
    expect(mentionPayload(d.text, d.bindings).mentionSpans).toEqual([{ ref: sam.ref, start: 12, end: 19 }])
    const cut = editBindings(d.bindings, { text: d.text, start: 12, end: d.text.length, kind: 'deleteByCut' }, '@Sam.Lee hi ')
    expect(mentionPayload('@Sam.Lee hi ', cut!)).toEqual({ body: '@Sam.Lee hi' })
  })

  it('omits the whole span array, never a partial one, when a binding is overlapping or out of range', () => {
    const payload = mentionPayload('@Sam hi', [{ ref: 'a', start: 0, end: 4 }, { ref: 'b', start: 2, end: 6 }, { ref: 'c', start: 5, end: 99 }])
    expect(payload).toEqual({ body: '@member hi', mentions: ['a'] })
  })

  it('keeps refs and the neutral body but omits every span when a bound occurrence touches a grapheme cluster', () => {
    const bindings = [{ ref: 'a', start: 0, end: 4 }, { ref: 'b', start: 5, end: 9 }]
    expect(mentionPayload('@Sam @Lee hi', bindings)).toMatchObject({ body: '@member @member hi', mentionSpans: expect.any(Array) })
    for (const joiner of ['\u0301', '\ufe0f', '\u200c', '\u200d👨', '\u{1F3FD}', '\u0903']) {
      const payload = mentionPayload(`@Sam @Lee${joiner} hi`, bindings)
      expect(payload).toEqual({ body: `@member @member${joiner} hi`, mentions: ['a', 'b'] })
    }
    for (const lead of ['\u0600', '\u200d', '\u{110bd}']) {
      expect(mentionPayload(`${lead}@Sam hi`, [{ ref: 'a', start: lead.length, end: lead.length + 4 }])).toEqual({ body: `${lead}@member hi`, mentions: ['a'] })
    }
    expect(mentionPayload('e\u0301@Sam hi', [{ ref: 'a', start: 2, end: 6 }]).mentionSpans).toEqual([{ ref: 'a', start: 2, end: 9 }])
  })
})

describe('displaying projected spans', () => {
  const body = '🎾 hi @member and @member!'
  const at = (n: number) => body.indexOf('@member', n)

  it('replaces each @member with the supplied label, in order, and keeps the rest of the text', () => {
    const spans = [{ start: at(0), end: at(0) + 7, label: 'Me' }, { start: at(10), end: at(10) + 7, label: 'Maya Chen' }]
    expect(mentionSegments(body, spans)).toEqual([
      { text: '🎾 hi ', mention: false }, { text: '@Me', mention: true }, { text: ' and ', mention: false }, { text: '@Maya Chen', mention: true }, { text: '!', mention: false },
    ])
    expect(mentionSegments(body, [spans[1], spans[0]])).toEqual(mentionSegments(body, spans))
  })

  it('shows the same neutral text for missing, denied or empty projections', () => {
    for (const spans of [undefined, null, [], {}, 'x', 7, [null], [[]]]) expect(mentionSegments(body, spans)).toEqual([{ text: body, mention: false }])
  })

  it('leaves only the denied occurrence neutral when the server omits just that span', () => {
    const second = { start: at(10), end: at(10) + 7, label: 'Maya Chen' }
    expect(mentionSegments(body, [second]).map((p) => p.text)).toEqual(['🎾 hi @member and ', '@Maya Chen', '!'])
  })

  it('ignores any malformed span without borrowing text from the body', () => {
    const good = { start: at(0), end: at(0) + 7, label: 'Sam' }
    const bad = [
      { start: at(0) + 1, end: at(0) + 8, label: 'Off' }, { start: 0, end: 3, label: 'Not member' }, { start: -1, end: 6, label: 'Neg' },
      { start: at(10), end: body.length + 1, label: 'Long' }, { start: 1.5, end: 8.5, label: 'Frac' }, { start: at(10), end: at(10), label: 'Empty' },
      { start: at(10), end: at(10) + 7 }, { start: at(10), end: at(10) + 7, label: '' }, { start: at(10), end: at(10) + 7, label: ' Pad ' },
      { start: at(10), end: at(10) + 7, label: 'a\nb' }, { start: at(10), end: at(10) + 7, label: 'x\u202ey' }, { start: at(10), end: at(10) + 7, label: 'x'.repeat(121) },
      { start: at(10), end: at(10) + 7, label: 42 }, { start: '16', end: '23', label: 'Str' }, { start: Number.NaN, end: 3, label: 'NaN' },
    ]
    for (const b of bad) expect(mentionSegments(body, [b])).toEqual([{ text: body, mention: false }])
    expect(mentionSegments(body, [good, ...bad]).filter((p) => p.mention).map((p) => p.text)).toEqual(['@Sam'])
  })

  it('goes fully neutral when spans overlap or repeat, so no label lands on the wrong text', () => {
    const one = { start: at(0), end: at(0) + 7, label: 'Sam' }
    expect(mentionSegments(body, [one, one]).some((p) => p.mention)).toBe(false)
    expect(mentionSegments(body, [one, { ...one, label: 'Maya' }]).some((p) => p.mention)).toBe(false)
  })

  it('does not trust an offset that lands inside a surrogate pair or on a typed lookalike', () => {
    const typed = '@Sam.Lee 🎾'
    expect(mentionSegments(typed, [{ start: 0, end: 8, label: 'Sam Lee' }])).toEqual([{ text: typed, mention: false }])
    expect(mentionSegments('🎾@member', [{ start: 1, end: 8, label: 'Sam' }])).toEqual([{ text: '🎾@member', mention: false }])
    expect(mentionSegments('🎾@member', [{ start: 2, end: 9, label: 'Sam' }])).toEqual([{ text: '🎾', mention: false }, { text: '@Sam', mention: true }])
  })

  it('reads the projection only from the item it was supplied on', () => {
    expect(projectedSpans({ mentionSpans: [1] })).toEqual([1])
    expect(projectedSpans({ body: 'x' })).toBeUndefined()
    expect(projectedSpans(null)).toBeUndefined()
  })
})

describe('rendering', () => {
  const text = 'Hi @member <b>x</b> @member'
  const spans = [{ start: 3, end: 10, label: 'Me' }, { start: 20, end: 27, label: '<img src=x onerror=1>' }]

  it('renders highlights as escaped plain text marks and never exposes identity fields', () => {
    const html = renderToStaticMarkup(React.createElement(MentionText, { text, spans: spans.map((s) => ({ ...s, ref: 'secret-ref', userId: 'u_1', name: 'Real Name' })) }))
    expect(html).toContain('<mark class="rounded-[3px] px-0.5 bg-[#FFFFFF] text-[#61686B]">@Me</mark>')
    expect(html).toContain('&lt;img src=x onerror=1&gt;')
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;')
    expect(html).not.toMatch(/<(img|b)[ >]/)
    expect(html).not.toMatch(/secret-ref|u_1|Real Name/)
    expect(renderToStaticMarkup(React.createElement(MentionText, { text, spans, mine: true }))).toContain('bg-[#E8F6EF] text-[#1D2124]')
  })

  it('shows plain @member without a mark when there is no supplied projection', () => {
    expect(renderToStaticMarkup(React.createElement(MentionText, { text: 'Hi @member', spans: undefined }))).toBe('Hi @member')
  })

  const item = (id: string, body: string, mentionSpans?: unknown) => ({ id, kind: 'text' as const, senderName: 'Alex', senderPhotoUrl: null, body, createdAt: '2026-12-04T07:00:00.000Z', mine: false, fromCoach: true, senderShownAs: 'real', senderProfile: null, mentionSpans })
  const props = { threadId: 'cnv_1', chatBoundary: null, group: true, cantSend: null, replyPrivately: null }

  it('highlights chat bubbles, including the read-only jump window, from each message’s own spans only', () => {
    const initial = [item('m1', 'Hey @member', [{ start: 4, end: 11, label: 'Me' }]), item('m2', 'Hey @member')]
    for (const jump of [null, { anchorId: 'm1' }]) {
      const html = renderToStaticMarkup(React.createElement(Conversation, { ...props, initial, jump }))
      expect(html.match(/<mark /g)).toHaveLength(1)
      expect(html).toContain('>@Me</mark>')
      expect(html.match(/Hey @member/g)).toHaveLength(1)
    }
  })

  const pin = (id: string, text: string, mentionSpans?: PinItem['mentionSpans']): PinItem => ({ id, kind: 'message', label: 'Pinned message', text, sentAt: new Date('2026-12-04T07:00:00.000Z'), author: { label: 'Alex', photoUrl: null, coach: true, shownAs: 'real' }, jump: { messageId: 'm1' }, mentionSpans })
  const bar = (items: PinItem[]) => renderToStaticMarkup(React.createElement(PinsProvider, { initial: { items, next: null }, canPin: true } as React.ComponentProps<typeof PinsProvider>, React.createElement(PinBar, { timeZone: 'America/Los_Angeles' })))

  it('highlights the pin preview from the pin’s own projection and keeps a pin without one neutral', () => {
    const withSpans = bar([pin('p1', 'See @member and @member', [{ start: 4, end: 11, label: 'Sam' }, { start: 16, end: 23, label: 'Sam' }])])
    expect(withSpans.match(/<mark /g)).toHaveLength(2)
    expect(withSpans).toContain('>@Sam</mark>')
    const neutral = bar([pin('p2', 'See @member')])
    expect(neutral).not.toContain('<mark')
    expect(neutral).toContain('See @member')
  })

  it('source: the pin preview and detail both read only the pin’s projection, never the chat messages', () => {
    const src = readFileSync('src/components/chat/pin-bar.tsx', 'utf8')
    expect(src.match(/spans=\{pin\.mentionSpans\}/g)).toHaveLength(2)
    expect(src).not.toMatch(/messages|projectedSpans/)
  })

  it('source: send forwards the whole payload and the thread page maps each message’s own projection', () => {
    const conv = readFileSync('src/app/(app)/messages/[id]/conversation.tsx', 'utf8')
    expect(conv).toContain('send(sendMessage, { path: { threadId }, body: payload,')
    expect(readFileSync('src/app/(app)/messages/[id]/to-item.ts', 'utf8')).toContain('mentionSpans: m.mentionSpans')
    expect(readFileSync('src/app/(app)/messages/[id]/page.tsx', 'utf8')).toContain('initial={messages.map((m) => toItem(m))}')
  })
})
