import { describe, expect, test } from 'vitest'
import { billedDaysText, campBillRows, classBillRows } from '@/lib/payment-details'

const line = (over: Record<string, unknown>) => ({
  amountCents: 7500,
  backText: null,
  cancelled: false,
  lateFeeCents: 0,
  place: 'Fremont Tennis Center',
  playersText: 'Noah',
  whenText: 'Wed, Dec 23 · 9:00 AM – 3:00 PM',
  ...over,
}) as never

describe('campBillRows', () => {
  test('same days for both children: one Camp days row, no place, no cancelled', () => {
    const out = campBillRows([
      line({ playersText: 'Noah', whenText: 'Mon, Dec 21 · 9:00 AM – 3:00 PM' }),
      line({ playersText: 'Noah', whenText: 'Tue, Dec 22 · 9:00 AM – 3:00 PM', cancelled: true }),
      line({ playersText: 'Noah', whenText: 'Wed, Dec 23 · 9:00 AM – 3:00 PM' }),
      line({ playersText: 'Leo', whenText: 'Mon, Dec 21 · 9:00 AM – 3:00 PM', amountCents: 7500 }),
      line({ playersText: 'Leo', whenText: 'Wed, Dec 23 · 9:00 AM – 3:00 PM', amountCents: 7500 }),
    ])
    expect(out).toEqual([{ label: 'Camp days', value: 'Dec 21 and Dec 23' }])
  })
  test('one day: Camp day singular', () => {
    const out = campBillRows([line({})])
    expect(out).toEqual([{ label: 'Camp day', value: 'Dec 23' }])
  })
  test('different days: one row per child with sums', () => {
    const out = campBillRows([
      line({ playersText: 'Noah', whenText: 'Wed, Dec 23 · 9:00 AM – 3:00 PM', amountCents: 7500 }),
      line({ playersText: 'Leo', whenText: 'Mon, Dec 21 · 9:00 AM – 3:00 PM', amountCents: 7500 }),
      line({ playersText: 'Leo', whenText: 'Wed, Dec 23 · 9:00 AM – 3:00 PM', amountCents: 7500 }),
    ])
    expect(out).toEqual([
      { label: 'Noah · Dec 23', value: '$75' },
      { label: 'Leo · Dec 21 and Dec 23', value: '$150' },
    ])
  })
  test('late fee: own row, children split even with same days', () => {
    const out = campBillRows([
      line({ playersText: 'Noah', amountCents: 7500 }),
      line({ playersText: 'Leo', amountCents: 7500 }),
      line({ playersText: 'Leo', amountCents: 0, lateFeeCents: 3750 }),
    ])
    expect(out).toEqual([
      { label: 'Noah · Dec 23', value: '$75' },
      { label: 'Leo · Dec 23', value: '$75' },
      { label: 'Leo · Dec 23 · late fee', value: '$37.50' },
    ])
  })
  test('two sessions on one day: one row per session', () => {
    const out = campBillRows([
      line({ playersText: '', whenText: 'Wed, Dec 23 · 9:00 AM – 12:00 PM', amountCents: 15000 }),
      line({ playersText: '', whenText: 'Wed, Dec 23 · 3:00 PM – 6:00 PM', amountCents: 15000 }),
    ])
    expect(out).toEqual([
      { label: 'Wed, Dec 23 at 9 AM', value: '$150' },
      { label: 'Wed, Dec 23 at 3 PM', value: '$150' },
    ])
  })
  test('a day cancelled after paying stays, one cancelled before does not', () => {
    const days = (billed: boolean) => campBillRows([
      line({ whenText: 'Mon, Dec 21 · 9:00 AM – 3:00 PM', billed: true }),
      line({ whenText: 'Wed, Dec 23 · 9:00 AM – 3:00 PM', cancelled: true, billed }),
    ])
    expect(days(true)).toEqual([{ label: 'Camp days', value: 'Dec 21 and Dec 23' }])
    expect(days(false)).toEqual([{ label: 'Camp day', value: 'Dec 21' }])
  })
  test('a late fee kept after paying stays off the receipt, one that was on the bill is on it', () => {
    const days = (lateBilled: boolean) => campBillRows([
      line({ whenText: 'Mon, Dec 21 · 9:00 AM – 3:00 PM', billed: true }),
      line({ whenText: 'Wed, Dec 23 · 9:00 AM – 3:00 PM', billed: true, cancelled: true, lateFeeCents: 3750, lateBilled }),
    ])
    expect(days(false)).toEqual([{ label: 'Camp days', value: 'Dec 21 and Dec 23' }])
    expect(days(true).at(-1)).toMatchObject({ label: expect.stringContaining('Dec 23 · late fee'), value: '$37.50' })
  })
})

describe('billedDaysText', () => {
  test('a paid row keeps what it was for, a reported one its days, an open one follows the bookings', () => {
    expect(billedDaysText({ state: 'paid', forText: 'For Dec 21 and Dec 23', whenText: 'Dec 21' })).toBe('Dec 21 and Dec 23')
    expect(billedDaysText({ state: 'paid', forText: 'Dec 21 + Dec 23 late fee' })).toBe('Dec 21 + Dec 23 late fee')
    expect(billedDaysText({ state: 'sent', whenText: 'Dec 21 and Dec 23' })).toBe('Dec 21 and Dec 23')
    expect(billedDaysText({ state: 'due', whenText: 'Dec 21' })).toBeNull()
    expect(billedDaysText(null)).toBeNull()
  })
})

describe('classBillRows', () => {
  test('four dates with twice the same day: one row per session, never Camp days', () => {
    const out = classBillRows([
      line({ whenText: 'Wed, Dec 9 · 6:00 PM – 7:00 PM', amountCents: 4000 }),
      line({ whenText: 'Wed, Dec 9 · 8:00 PM – 9:00 PM', amountCents: 4000 }),
      line({ whenText: 'Wed, Dec 16 · 6:00 PM – 7:00 PM', amountCents: 4000 }),
      line({ whenText: 'Wed, Dec 23 · 6:00 PM – 7:00 PM', amountCents: 4000 }),
    ])
    expect(out).toEqual([
      { label: 'Wed, Dec 9 at 6 PM', value: '$40' },
      { label: 'Wed, Dec 9 at 8 PM', value: '$40' },
      { label: 'Wed, Dec 16 at 6 PM', value: '$40' },
      { label: 'Wed, Dec 23 at 6 PM', value: '$40' },
    ])
  })
  test('two dates: two rows', () => {
    const out = classBillRows([
      line({ whenText: 'Wed, Dec 16 · 6:00 PM – 7:00 PM', amountCents: 4000 }),
      line({ whenText: 'Wed, Dec 23 · 6:00 PM – 7:00 PM', amountCents: 4000 }),
    ])
    expect(out).toEqual([
      { label: 'Wed, Dec 16 at 6 PM', value: '$40' },
      { label: 'Wed, Dec 23 at 6 PM', value: '$40' },
    ])
  })
  test('one date: one Date row', () => {
    const out = classBillRows([line({ whenText: 'Wed, Dec 23 · 6:00 PM – 7:00 PM', amountCents: 4000 })])
    expect(out).toEqual([{ label: 'Date', value: 'Wed, Dec 23 at 6 PM' }])
  })
  test('one session, two children: one Date row', () => {
    const out = classBillRows([
      line({ playersText: 'Noah', whenText: 'Sat, Dec 5 · 2:00 PM – 3:00 PM', amountCents: 5500 }),
      line({ playersText: 'Leo', whenText: 'Sat, Dec 5 · 2:00 PM – 3:00 PM', amountCents: 5500 }),
    ])
    expect(out).toEqual([{ label: 'Date', value: 'Sat, Dec 5 at 2 PM' }])
  })
})
