import { readFileSync } from 'fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { MoneyLedgerRowView } from '@/app/(app)/money/money-ledger-row'
import type { ActionRequest } from '@/api/types.gen'
import { CARD_FAILED_LINE, compactLedgerLabel, ledgerActionIsPrimary, ledgerActionLabel, ledgerActionRequest, refundGotItDirect, type MoneyRowData } from '@/app/(app)/money/money-ledger-row-data'

const row: MoneyRowData = {
  id: 'booking:1', kind: 'booking', ref: '1', side: 'pay', amountCents: -3575, amountText: '−$35.75',
  person: 'Alex', personFull: 'Alex Rivera', what: 'Open doubles', photoUrl: null, title: 'Open doubles · Leo', whenText: 'Fri, Dec 5', dateText: 'Fri, Dec 5', at: '2026-12-05T22:00:00Z',
  state: 'sent', label: 'I paid $35.75 · waiting for Alex', method: 'venmo', remindedText: null, lessonsLeft: null, useBy: null, chargeAt: null, forText: null, actions: [], destination: null,
}

const textOf = (html: string) => html.replace(/<[^>]*>/g, '')

function render(overrides: Partial<MoneyRowData>, isPending: boolean) {
  return renderToStaticMarkup(createElement(MoneyLedgerRowView, { row: { ...row, ...overrides }, isPending, reload: vi.fn() }))
}

describe('Money ledger row', () => {
  it('renders the provider amount unmodified and announces a claimed payment as Pending', () => {
    const html = render({}, true)
    expect(html).toContain('border-dashed')
    expect(html).toContain('Pending minus $35.75')
    expect(textOf(html)).toContain('\u2212$35.75')
    expect(html).toContain('>Fri, Dec 5<')
    expect(html).toContain('>Venmo<')
    expect(html).toContain('>I paid $35.75 · waiting for Alex<')
    expect(html).toContain('href="/money/payment/booking/1"')
    expect(html).not.toMatch(/<button/)
  })

  it('shows the recorded reminder time under the pending status and nowhere else', () => {
    expect(render({ side: 'receive', remindedText: 'Reminded Dec 4, 9:15 AM' }, true)).toContain('Reminded Dec 4, 9:15 AM')
    expect(render({ side: 'receive', remindedText: null }, true)).not.toContain('Reminded')
    expect(render({ remindedText: 'Reminded Dec 4, 9:15 AM' }, false)).not.toContain('Reminded')
  })

  it('shows the supplied registration title wrapped instead of the bare event', () => {
    const html = render({ kind: 'registration', what: 'Fremont Open', title: 'Fremont Open · Full week · Maya' }, true)
    expect(textOf(html)).toContain('Fremont Open · Full week · Maya')
    expect(html).toContain('break-words')
    const booking = render({}, true)
    expect(textOf(booking)).toContain('Open doubles · Leo')
    expect(booking).toContain('break-words')
    const bare = render({ title: '' }, true)
    expect(textOf(bare)).toContain('Open doubles')
    expect(bare).toContain('truncate')
  })

  it('renders completed amounts normally and links a bill to its payment details', () => {
    const html = render({ label: 'Received', amountText: '+$35.75', destination: { kind: 'lesson', path: '/sessions/abc' } }, false)
    expect(html).toContain('+$35.75')
    expect(html).toContain('href="/money/payment/booking/1"')
    expect(html).not.toMatch(/Pending|border-dashed/)
    expect(render({ kind: 'purchase', ref: 'pkp1', destination: { kind: 'event', path: '/e/abc' } }, false)).toContain('href="/e/abc"')
  })

  it('renders a refund acknowledgment only when supplied and preserves its exact input', () => {
    const request: ActionRequest = { method: 'POST', path: '/v1/money/refunds/ref_a/got-it', body: {} }
    const descriptor = { key: 'gotIt', request }
    const html = render({ actions: [descriptor], amountText: '+$12', label: 'Alex refunded $12' }, true)
    expect(html).toContain('Got it')
    expect(html).not.toContain('I refunded')
    expect(ledgerActionRequest(descriptor)).toEqual(request)
    expect(ledgerActionRequest({ ...descriptor, key: 'unknown' })).toBeNull()
    expect(ledgerActionRequest(descriptor, 'cash')).toBeNull()
  })

  it('requires an offered method and preserves the server-supplied subject', () => {
    const request: ActionRequest = { method: 'POST', path: '/v1/orders/ord_1/mark-sent', body: {} }
    const descriptor = { key: 'iPaid', methods: ['venmo'], request }
    expect(ledgerActionRequest(descriptor)).toBeNull()
    expect(ledgerActionRequest(descriptor, 'cash')).toBeNull()
    expect(ledgerActionRequest(descriptor, 'venmo')).toEqual({ method: 'POST', path: '/v1/orders/ord_1/mark-sent', body: { method: 'venmo' } })
    expect(descriptor.request.body).toEqual({})
  })

  it('keeps a flat hairline row on the white sheet, never a boxed card', () => {
    const html = render({}, true)
    expect(html).toContain('border-b border-emerald-pearl-line')
    expect(html).toContain('hover:bg-emerald-pearl-pearl-white')
    expect(html).not.toMatch(/rounded-(xl|2xl)|shadow/)
  })

  it('draws Got it, Pay and I refunded as the one primary and Remind or I paid as the quiet secondary', () => {
    const request: ActionRequest = { method: 'POST', path: '/v1/x', body: {} }
    const action = (key: string, extra: object = {}) => ({ key, request, ...extra })
    expect(ledgerActionIsPrimary(action('gotIt'))).toBe(true)
    expect(ledgerActionIsPrimary(action('pay'))).toBe(true)
    expect(ledgerActionIsPrimary(action('iRefunded'))).toBe(true)
    expect(ledgerActionIsPrimary(action('remind'))).toBe(false)
    expect(ledgerActionIsPrimary(action('iPaid'))).toBe(false)
    expect(ledgerActionIsPrimary(action('unknown'))).toBe(false)
    const both = render({ side: 'receive', amountText: '+$60', actions: [action('gotIt'), action('remind')] }, true)
    expect(both.indexOf('Got it')).toBeGreaterThan(-1)
    expect(both).toMatch(/bg-emerald-pearl-emerald-green text-white[^>]*>Got it/)
    expect(both).toMatch(/bg-emerald-pearl-pearl-white text-clay-700[^>]*>Remind/)
    expect(both).not.toContain('bg-clay-500 text-white')
    expect(both.match(/min-h-11/g)?.length).toBeGreaterThanOrEqual(2)
  })

  it('says Waiting instead of Waiting for payment and Refunded instead of a named refund, and leaves every other status alone', () => {
    expect(compactLedgerLabel('Waiting for payment')).toBe('Waiting')
    expect(compactLedgerLabel('Refunded to Dave')).toBe('Refunded')
    expect(compactLedgerLabel('Received')).toBe('Paid')
    expect(compactLedgerLabel('I paid $35.75 · waiting for Alex')).toBe('I paid $35.75 · waiting for Alex')
  })

  it('writes the date, the method and the short status each on its own wrapping line', () => {
    const html = render({ label: 'Waiting for payment', dateText: 'Tue, Dec 15', whenText: 'Dec 15–17', method: null }, true)
    expect(html).toContain('>Tue, Dec 15<')
    expect(html).toContain('>Waiting<')
    expect(html).not.toContain('Dec 15–17')
    expect(html).toMatch(/block break-words text-xs[^>]*>Tue, Dec 15</)
  })

  it('renders a debit with the true minus sign U+2212, never a hyphen', () => {
    const html = render({}, true)
    expect(textOf(html)).toContain('\u2212$35.75')
    expect(textOf(html)).not.toContain('-$35.75')
    expect(textOf(html)).not.toContain('-')
    expect(html).toContain('Pending minus $35.75')
  })

  it('keeps the Completed month groups for paging and screen readers but draws no visible month heading', () => {
    const screen = readFileSync('src/app/(app)/money/money-ledger-screen.tsx', 'utf8')
    expect(screen).toContain('<h2 className="sr-only">{month.monthText}</h2>')
    expect(screen).not.toContain('px-4 pt-2 text-sm font-semibold text-muted-foreground')
    expect(screen).toContain('completed.map((month) => (')
  })

  it('keeps the true minus tight against the amount, with no gap, no drawn bar and no ASCII hyphen', () => {
    const html = render({ side: 'receive', amountCents: -4000, amountText: '\u2212$40', label: 'Paid', state: 'paid' }, false)
    expect(html).toContain('>\u2212$40<')
    expect(html).not.toContain('sr-only">\u2212')
    expect(html).not.toContain('bg-current')
    expect(html).not.toContain('min-w-[0.66em]')
    expect([...textOf(html).slice(textOf(html).indexOf('\u2212'), textOf(html).indexOf('\u2212') + 3)].map((c) => c.codePointAt(0))).toEqual([0x2212, 0x24, 0x34])
    expect(textOf(html)).not.toContain('-')
    expect(render({ amountText: '\u2212$40' }, false)).toContain('>\u2212$40<')
  })

  it('marks a sent refund with the money emoji and the true minus, without the pending block', () => {
    const action = { key: 'iRefunded', request: { method: 'POST', path: '/v1/x', body: {} } as ActionRequest }
    const html = render({ side: 'receive', amountCents: -9000, amountText: '\u2212$90', label: 'Refund to Dave', state: 'due', method: 'venmo', whenText: 'Mon, Dec 28', actions: [action] }, true)
    expect(html).toContain('\u{1F4B8}')
    expect(textOf(html)).toContain('\u2212$90')
    expect(textOf(html)).not.toContain('-')
    expect(html).toContain('>Mon, Dec 28<')
    expect(html).toContain('>Venmo<')
    expect(html).toContain('>Refund for the Dec 28 payment<')
    expect(html).toContain('border-dashed')
    const done = render({ side: 'receive', amountCents: -4000, amountText: '\u2212$40', label: 'Refunded', state: 'refunded' }, false)
    expect(done).toContain('\u{1F4B8}')
    expect(textOf(done)).toContain('\u2212$40')
  })

  it('shows initials behind a photo so a photo that is still loading never leaves a blank slot', () => {
    const photo = '/api/photos/pho_0123456789abcdef0123456789abcdef'
    const html = render({ person: 'Maya', photoUrl: photo }, true)
    expect(html).toMatch(/<span aria-hidden="true" class="absolute inset-0 flex items-center justify-center rounded-full bg-emerald-pearl-pearl-white[^"]*">M<\/span><img[^>]*src="\/api\/photos\/pho_0123456789abcdef0123456789abcdef"/)
    expect(render({ person: 'Maya Chen', photoUrl: photo }, false)).toContain('>MC</span><img')
    const none = render({ person: 'Maya', photoUrl: null }, true)
    expect(none).toContain('>M</span>')
    expect(none).not.toContain('<img')
    expect((none.match(/>M<\/span>/g) ?? []).length).toBe(1)
    expect(render({ person: 'Maya', photoUrl: '/uploads/not-a-photo.png' }, true)).not.toContain('<img')
  })

  it('lists a camp refund to send with the server day line', () => {
    const action = { key: 'iRefunded', request: { method: 'POST', path: '/v1/x', body: {} } as ActionRequest }
    const html = render({ kind: 'registration', side: 'receive', amountCents: -7500, amountText: '\u2212$75', label: 'Refund to Dave', state: 'due', method: 'venmo', whenText: 'Mon, Dec 21', forText: 'For Mon, Dec 21', sessionKind: 'camp', actions: [action] }, true)
    expect(html).toContain('>For Mon, Dec 21<')
    expect(html).toContain('>Refund to send<')
    expect(html).not.toContain('Refund for the')
    const lesson = render({ side: 'receive', amountCents: -3500, amountText: '\u2212$35', label: 'Refund to Dave', state: 'due', method: 'venmo', whenText: 'Thu, Dec 3', forText: null, sessionKind: 'lesson', actions: [action] }, true)
    expect(lesson).toContain('>Refund for the Dec 3 payment<')
  })

  it('sends a family refund confirm with no question', () => {
    const request: ActionRequest = { method: 'POST', path: '/v1/x', body: {} }
    expect(refundGotItDirect({ key: 'gotIt', request } as MoneyRowData['actions'][number])).toBe(false)
    expect(refundGotItDirect({ key: 'gotIt', request, command: 'money.refundGotIt' } as unknown as MoneyRowData['actions'][number])).toBe(true)
    expect(refundGotItDirect({ key: 'iPaid', request, command: 'money.refundGotIt' } as unknown as MoneyRowData['actions'][number])).toBe(false)
  })

  it('marks a failed card in red before the date on the pay side only', () => {
    const failed = { ...row, cardFailed: true } as unknown as MoneyRowData
    const html = renderToStaticMarkup(createElement(MoneyLedgerRowView, { row: failed, isPending: true, reload: vi.fn() }))
    const escaped = CARD_FAILED_LINE.replace(/'/g, '&#x27;')
    expect(html).toContain(escaped)
    expect(html).toContain('text-red-700')
    expect(html.indexOf(escaped)).toBeLessThan(html.indexOf('>Fri, Dec 5<'))
    const receive = renderToStaticMarkup(createElement(MoneyLedgerRowView, { row: { ...failed, side: 'receive' }, isPending: true, reload: vi.fn() }))
    expect(receive).not.toContain(escaped)
  })

  it('names Try again primary like Pay', () => {
    const action = { key: 'tryAgain' } as MoneyRowData['actions'][number]
    expect(ledgerActionLabel(action)).toBe('Try again')
    expect(ledgerActionIsPrimary(action)).toBe(true)
  })
})
