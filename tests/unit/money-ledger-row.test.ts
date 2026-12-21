import { readFileSync } from 'fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { MoneyLedgerRowView } from '@/app/(app)/money/money-ledger-row'
import { compactLedgerLabel, ledgerActionIsPrimary, ledgerActionRequest, type MoneyRowData } from '@/app/(app)/money/money-ledger-row-data'

const row: MoneyRowData = {
  id: 'booking:1', kind: 'booking', ref: '1', side: 'pay', amountCents: -3575, amountText: '−$35.75',
  person: 'Alex', what: 'Open doubles', photoUrl: null, title: 'Open doubles · Leo', whenText: 'Fri, Dec 5', dateText: 'Fri, Dec 5', at: '2026-12-05T22:00:00Z',
  state: 'sent', label: 'I paid $35.75 · waiting for Alex', method: 'venmo', remindedText: null, actions: [], destination: null,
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
    expect(html).toContain('Fri, Dec 5 · Venmo · I paid $35.75 · waiting for Alex')
    expect(html).not.toMatch(/<button|<a\s/)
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
    expect(textOf(booking)).toContain('Open doubles')
    expect(booking).toContain('truncate')
  })

  it('renders completed amounts normally and links only a supplied destination', () => {
    const html = render({ label: 'Received', amountText: '+$35.75', destination: { kind: 'lesson', path: '/sessions/abc' } }, false)
    expect(html).toContain('+$35.75')
    expect(html).toContain('href="/sessions/abc"')
    expect(html).not.toMatch(/Pending|border-dashed/)
  })

  it('renders a refund acknowledgment only when supplied and preserves its exact input', () => {
    const descriptor = { key: 'gotIt', command: 'money.refundGotIt', input: { refundId: 'ref_a' } }
    const html = render({ actions: [descriptor], amountText: '+$12', label: 'Alex refunded $12' }, true)
    expect(html).toContain('Got it')
    expect(html).not.toContain('I refunded')
    expect(ledgerActionRequest(descriptor)).toEqual({ command: 'money.refundGotIt', input: { refundId: 'ref_a' } })
    expect(ledgerActionRequest({ ...descriptor, key: 'iRefunded' })).toBeNull()
    expect(ledgerActionRequest(descriptor, 'cash')).toBeNull()
  })

  it('requires an offered method and preserves the server-supplied subject', () => {
    const descriptor = { key: 'iPaid', command: 'orders.markSent', input: { orderId: 'ord_1' }, methods: ['venmo'] }
    expect(ledgerActionRequest(descriptor)).toBeNull()
    expect(ledgerActionRequest(descriptor, 'cash')).toBeNull()
    expect(ledgerActionRequest(descriptor, 'venmo')).toEqual({ command: 'orders.markSent', input: { orderId: 'ord_1', method: 'venmo' } })
    expect(descriptor.input).toEqual({ orderId: 'ord_1' })
  })

  it('keeps a flat hairline row on the white sheet, never a boxed card', () => {
    const html = render({}, true)
    expect(html).toContain('border-b border-emerald-pearl-jade-mint/30')
    expect(html).toContain('hover:bg-emerald-pearl-pearl-white')
    expect(html).not.toMatch(/rounded-(xl|2xl)|shadow/)
  })

  it('draws Got it, Pay and I refunded as the one primary and Remind or I paid as the quiet secondary', () => {
    const action = (key: string, command: string, extra: object = {}) => ({ key, command, input: {}, ...extra })
    expect(ledgerActionIsPrimary(action('gotIt', 'money.refundGotIt'))).toBe(true)
    expect(ledgerActionIsPrimary(action('pay', 'orders.payByCard'))).toBe(true)
    expect(ledgerActionIsPrimary(action('iRefunded', 'bookings.refundSent'))).toBe(true)
    expect(ledgerActionIsPrimary(action('remind', 'money.remind'))).toBe(false)
    expect(ledgerActionIsPrimary(action('iPaid', 'orders.markSent'))).toBe(false)
    expect(ledgerActionIsPrimary(action('gotIt', 'unknown.command'))).toBe(false)
    const both = render({ side: 'receive', amountText: '+$60', actions: [action('gotIt', 'orders.markPaid'), action('remind', 'money.remind')] }, true)
    expect(both.indexOf('Got it')).toBeGreaterThan(-1)
    expect(both).toMatch(/bg-emerald-pearl-emerald-green text-white[^>]*>Got it/)
    expect(both).toMatch(/bg-emerald-pearl-pearl-white text-emerald-pearl-text-on-white[^>]*>Remind/)
    expect(both).not.toContain('bg-clay-500 text-white')
    expect(both.match(/min-h-11/g)?.length).toBeGreaterThanOrEqual(2)
  })

  it('says Waiting instead of Waiting for payment and Refunded instead of a named refund, and leaves every other status alone', () => {
    expect(compactLedgerLabel('Waiting for payment')).toBe('Waiting')
    expect(compactLedgerLabel('Refunded to Dave')).toBe('Refunded')
    expect(compactLedgerLabel('Received')).toBe('Received')
    expect(compactLedgerLabel('I paid $35.75 · waiting for Alex')).toBe('I paid $35.75 · waiting for Alex')
  })

  it('writes the second line as one date, the optional method and the short status on one truncated line', () => {
    const html = render({ label: 'Waiting for payment', dateText: 'Tue, Dec 15', whenText: 'Dec 15–17', method: null }, true)
    expect(html).toContain('>Tue, Dec 15 · Waiting<')
    expect(html).not.toContain('Dec 15–17')
    expect(html).toMatch(/block truncate text-xs[^>]*>Tue, Dec 15 · Waiting</)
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

  it('keeps the true minus visible as text in its own sign span, with no hidden duplicate, no drawn bar and no ASCII hyphen', () => {
    const html = render({ side: 'receive', amountCents: -4000, amountText: '\u2212$40', label: 'Refunded', state: 'refunded' }, false)
    expect(html).toMatch(/<span class="[^"]*inline-block[^"]*min-w-\[0\.66em\][^"]*text-\[1\.25em\][^"]*font-bold[^"]*">\u2212<\/span>\$40/)
    expect(html).not.toContain('sr-only">\u2212')
    expect(html).not.toContain('bg-current')
    expect(html).not.toContain('aria-hidden="true" class="mr-')
    expect([...textOf(html).slice(textOf(html).indexOf('\u2212'), textOf(html).indexOf('\u2212') + 3)].map((c) => c.codePointAt(0))).toEqual([0x2212, 0x24, 0x34])
    expect(textOf(html)).not.toContain('-')
    expect(render({ amountText: '+$40' }, false)).not.toContain('min-w-[0.66em]')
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
})
