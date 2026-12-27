import { describe, expect, it } from 'vitest'
import { moneyFocusHref } from '@/lib/money-focus'
import { childrenRow, detailRowFor, rowDetailsPath } from '@/lib/payment-details'

describe('a chat line about money opens the payment it is about', () => {
  it('opens the booking first, then the sign-up', () => {
    expect(moneyFocusHref('/money', 'bkg_1', null)).toBe('/money/payment/booking/bkg_1')
    expect(moneyFocusHref('/money', 'bkg_1', 'reg_1')).toBe('/money/payment/booking/bkg_1')
    expect(moneyFocusHref('/money', null, 'reg_1')).toBe('/money/payment/registration/reg_1')
  })
  it('opens the refund from a line about a refund', () => {
    expect(moneyFocusHref('/money', null, 'reg_1', true)).toBe('/money/payment/registration/reg_1?refund=1')
  })
  it('leaves plain /money without ids, and other paths as they are', () => {
    expect(moneyFocusHref('/money', null, null)).toBe('/money')
    expect(moneyFocusHref('/sessions/s_1', 'bkg_1', null)).toBe('/sessions/s_1')
    expect(moneyFocusHref(null, 'bkg_1', null)).toBeNull()
  })
})

describe('a payment and its refunds are three different pages', () => {
  const paid = { id: 'pay:order:ord_1:pay', kind: 'order', ref: 'ord_1', refund: false, covers: ['reg_noah', 'reg_leo'] }
  const noah = { id: 'refund:order:ord_1:2026-12-01T00:56:49.882Z:pay', kind: 'order', ref: 'ord_1', refund: true, covers: ['reg_noah'] }
  const leo = { id: 'refund:order:ord_1:2026-12-02T00:00:00.000Z:pay', kind: 'order', ref: 'ord_1', refund: true, covers: ['reg_leo'] }
  const rows = [leo, noah, paid]

  it('gives each row an address of its own that leads back to exactly that row', () => {
    expect(new Set(rows.map(rowDetailsPath)).size).toBe(3)
    for (const row of rows) {
      const url = new URL(rowDetailsPath(row), 'http://x')
      const [, , , kind, ref] = url.pathname.split('/')
      expect(detailRowFor(rows, kind, ref, url.searchParams.get('refund'))).toBe(row)
    }
  })
  it('finds the bill of several children from one child’s sign-up, and that child’s refund', () => {
    expect(detailRowFor(rows, 'registration', 'reg_leo', null)).toBe(paid)
    expect(detailRowFor(rows, 'registration', 'reg_noah', '1')).toBe(noah)
    expect(detailRowFor(rows, 'registration', 'reg_max', null)).toBeNull()
  })
  it('never shows a refund as the payment, also from an older server without the new fields', () => {
    const old = [{ id: 'a', kind: 'booking', ref: 'bkg_1' }]
    expect(detailRowFor(old, 'booking', 'bkg_1', null)).toBe(old[0])
    expect(detailRowFor([noah], 'order', 'ord_1', null)).toBeNull()
  })
  it('names only the children the row is about', () => {
    expect(childrenRow('Noah')).toEqual([{ label: 'Player', value: 'Noah' }])
    expect(childrenRow('Noah and Leo')).toEqual([{ label: 'Players', value: 'Noah and Leo' }])
    expect(childrenRow(null)).toEqual([])
  })
})
