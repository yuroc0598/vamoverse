import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { MoneyLedgerRowView } from '@/app/(app)/money/money-ledger-row'
import { ledgerActionRequest, type MoneyRowData } from '@/app/(app)/money/money-ledger-row-data'

const row: MoneyRowData = {
  id: 'booking:1', kind: 'booking', ref: '1', side: 'pay', amountCents: -3575, amountText: '−$35.75',
  person: 'Alex', title: 'Leo’s private lesson', whenText: 'Dec 5', at: '2026-12-05T22:00:00Z',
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
})
