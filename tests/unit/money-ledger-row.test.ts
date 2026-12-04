import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { MoneyLedgerRowView } from '@/app/(app)/money/money-ledger-row'
import { ledgerActionIsPrimary, ledgerActionRequest, type MoneyRowData } from '@/app/(app)/money/money-ledger-row-data'

const row: MoneyRowData = {
  id: 'booking:1', kind: 'booking', ref: '1', side: 'pay', amountCents: -3575, amountText: '−$35.75',
  person: 'Alex', what: 'Open doubles', photoUrl: null, title: 'Open doubles · Leo', whenText: 'Dec 5', at: '2026-12-05T22:00:00Z',
  state: 'sent', label: 'I paid $35.75 · waiting for Alex', method: 'venmo', remindedText: null, actions: [], destination: null,
}

function render(overrides: Partial<MoneyRowData>, isPending: boolean) {
  return renderToStaticMarkup(createElement(MoneyLedgerRowView, { row: { ...row, ...overrides }, isPending, reload: vi.fn() }))
}

describe('Money ledger row', () => {
  it('renders the provider amount unmodified and announces a claimed payment as Pending', () => {
    const html = render({}, true)
    expect(html).toContain('border-dashed')
    expect(html).toContain('Pending minus $35.75')
    expect(html).toContain('−$35.75')
    expect(html).toContain('Dec 5 · Venmo · I paid $35.75 · waiting for Alex')
    expect(html).not.toMatch(/<button|<a\s/)
  })

  it('shows the recorded reminder time under the pending status and nowhere else', () => {
    expect(render({ side: 'receive', remindedText: 'Reminded Dec 4, 9:15 AM' }, true)).toContain('Reminded Dec 4, 9:15 AM')
    expect(render({ side: 'receive', remindedText: null }, true)).not.toContain('Reminded')
    expect(render({ remindedText: 'Reminded Dec 4, 9:15 AM' }, false)).not.toContain('Reminded')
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

  it('keeps a flat row with an inset divider aligned to the text column, never a boxed card', () => {
    const html = render({}, true)
    expect(html).toContain('after:left-[38px]')
    expect(html).toContain('after:h-px')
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
    expect(both).toMatch(/border-gray-900 bg-gray-900 text-white[^>]*>Got it/)
    expect(both).toMatch(/border-clay-500 bg-white text-clay-500[^>]*>Remind/)
    expect(both).not.toContain('bg-clay-500 text-white')
    expect(both.match(/min-h-11/g)?.length).toBeGreaterThanOrEqual(2)
  })
})
