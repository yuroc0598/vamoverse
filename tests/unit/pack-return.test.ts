import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }))
import { resolvePackReturn } from '@/lib/pack-return'

const purchase = { id: 'pp_1', packageId: 'pkg_1', paymentStopped: null }
const stopped = { id: 'pp_1', packageId: 'pkg_1', paymentStopped: { reason: 'changed', lines: ['10 private lessons are now valid for 3 months, not 6. Nothing was charged.'] } }
const ledger = { title: '10 private lessons', lessonsLeft: 16 }

describe('resolvePackReturn', () => {
  it('reopens the sheet with a notice when the payment page was closed', () => {
    expect(resolvePackReturn(true, purchase, null)).toEqual({ state: 'closed' })
  })
  it('shows what changed when the server stopped the payment', () => {
    expect(resolvePackReturn(false, stopped, null)).toEqual({ state: 'changed', stopped: stopped.paymentStopped })
  })
  it('ignores an empty stopped box and keeps checking', () => {
    expect(resolvePackReturn(false, { ...stopped, paymentStopped: { reason: 'changed', lines: [] } }, null)).toEqual({ state: 'checking' })
  })
  it('keeps checking a pending purchase with no word from the server', () => {
    expect(resolvePackReturn(false, purchase, null)).toEqual({ state: 'checking' })
  })
  it('reports a paid pack with the ledger name and lessons left', () => {
    expect(resolvePackReturn(false, null, ledger)).toEqual({ state: 'paid', name: '10 private lessons', left: 16 })
  })
  it('stays quiet without a purchase, a ledger row, or a cancellation', () => {
    expect(resolvePackReturn(true, null, ledger)).toBeNull()
    expect(resolvePackReturn(false, null, null)).toBeNull()
    expect(resolvePackReturn(false, null, { title: '10 private lessons', lessonsLeft: null })).toBeNull()
  })
})

describe('PackReturnSheet', () => {
  it('puts the What changed box above the re-quoted sheet', async () => {
    const { createElement } = await import('react')
    const { renderToStaticMarkup } = await import('react-dom/server')
    const { packSheetProps } = await import('@/lib/pay-quote')
    const { PackReturnSheet } = await import('@/app/(public)/p/[slug]/pack-return')
    const quote = {
      package: { id: 'pkg1', name: '10 private lessons', credits: 10, durationMinutes: 60, kinds: ['private'], priceCents: 80000, validDays: 90 },
      payHow: { methodChoices: [], takesCash: false, venmoHandle: null, venmoQr: null, zelleContact: null, zelleQr: null },
      payOptions: [{ method: 'card', priceCents: 80000, processingFeeCents: 2421, totalCents: 82421, cardTiming: 'at_booking' }],
      suggestedMethod: 'card',
    } as never
    const html = renderToStaticMarkup(createElement(PackReturnSheet, {
      sheet: packSheetProps(quote, { coachFirst: 'Alex' }),
      stopped: { reason: 'changed', lines: ['10 private lessons are now valid for 3 months, not 6. Nothing was charged.'] },
      topNotice: null, hidePay: false, clearHref: '/p/alex-rivera',
    }))
    expect(html).toContain('What changed')
    expect(html).toContain('now valid for 3 months, not 6')
    expect(html).toContain('10 private lessons with Alex')
  })
})
