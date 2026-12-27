import { describe, expect, it } from 'vitest'

import { reportPresetOf } from '@/app/(app)/money/money-ledger-row-data'
import { mergeSessionItems } from '@/lib/calendar-scope'
import { billBeyondRow, paidNow } from '@/lib/pay-for'

describe('who this payment is for', () => {
  const players = [{ registrationId: 'r1', name: 'Noah' }, { registrationId: 'r2', name: 'Leo' }]
  it('keeps the children who are still open, in a camp and in a class', () => {
    expect(paidNow(players, { ids: ['r2'] })).toEqual([players[1]])
    expect(paidNow([{ bookingId: 'b1' }, { bookingId: 'b2' }], { ids: ['b1'] })).toEqual([{ bookingId: 'b1' }])
    expect(paidNow(null, { ids: ['r1'] })).toEqual([])
  })
  it('knows when a row of one child opens a bill of two', () => {
    expect(billBeyondRow({ ref: 'r1', covers: ['r1'] }, { ids: ['r1', 'r2'] })).toBe(true)
    expect(billBeyondRow({ ref: 'ord_1', covers: ['r1', 'r2'] }, { ids: ['r1', 'r2'] })).toBe(false)
    expect(billBeyondRow({ ref: 'r1', covers: ['r1'] }, { ids: ['r1'] })).toBe(false)
    expect(billBeyondRow({ ref: 'r1' }, { ids: ['r1'] })).toBe(false)
  })
})

describe('I paid asks for a way that can be reported', () => {
  it('starts with the way of the row only when it is offered', () => {
    expect(reportPresetOf('venmo', ['venmo', 'zelle'])).toBe('venmo')
    expect(reportPresetOf('cash', ['venmo'])).toBeNull()
    expect(reportPresetOf('venmo', ['zelle'])).toBeNull()
    expect(reportPresetOf('cash', undefined)).toBe('cash')
    expect(reportPresetOf('card', ['venmo'])).toBeNull()
  })
})

describe('one class for two children in the calendar', () => {
  const child = (kid: string, pay: string | null) => ({ sessionId: 's1', startsAt: '2026-12-10T18:00:00.000Z', whose: { key: kid, label: kid }, who: `${kid} · Alex`, status: { key: 'booked', label: 'Booked' }, pay: pay ? { key: pay, label: pay } : null, bookingId: `b-${kid}` }) as never
  const said = (...pays: (string | null)[]) => mergeSessionItems(pays.map((pay, i) => child(['Noah', 'Leo', 'Mia'][i], pay)))[0].pay?.key ?? null
  it('says paid only when every child is paid', () => {
    expect(said('paid', 'pay_at_court')).toBe('pay_at_court')
    expect(said('pay_at_court', 'paid')).toBe('pay_at_court')
    expect(said('paid', 'sent')).toBe('sent')
    expect(said('paid', 'paid', 'not_paid')).toBe('not_paid')
    expect(said('paid', 'paid')).toBe('paid')
    expect(said(null, null)).toBeNull()
  })
})
