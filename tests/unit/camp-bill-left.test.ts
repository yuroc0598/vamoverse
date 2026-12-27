import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }))

import { WholeMoneyView } from '@/app/(app)/r/[id]/camp-day-cancel'
import { CancelMoneyView, cancelQuestionLabel } from '@/app/(public)/b/[id]/cancel-with-quote'
import type { CancelMoney } from '@/lib/moves-api'
import { afterCancelSentence, cancelledNotice } from '@/lib/move-format'
import { campPayCancel, payCancelSentence, sheetMoney } from '@/lib/pay-quote'

const TZ = 'America/Los_Angeles'
const ONLY = { ids: ['r1'] }
const line = (way: string, priceCents: number, method: string | null = null) => ({ way, method, priceCents, cardFeeCents: 0, lessons: 0 })
const money = (over: Record<string, unknown>) => ({
  freeUntil: '2026-12-14T17:00:00.000Z', freeBecause: null, started: false, windowHours: 168, feePercent: 50, prepaidUsed: false, chargeAt: null, chargedCents: null,
  owedCents: 15000, paidCents: 0, reportedCents: null, lateFeeCents: 7500, cardFeeKeptCents: 0, remainingBillCents: 22500,
  back: { totalCents: 7500, lines: [line('off_bill', 7500)] }, ...over,
}) as unknown as CancelMoney
const words = (node: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(node).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
const whole = (over: Record<string, unknown>) => words(createElement(WholeMoneyView, { money: money(over), coachFirst: 'Alex', timeZone: TZ, datesLabel: 'Dec 21 and Dec 23', paidFallback: 'PAID' }))
const oneDay = (over: Record<string, unknown>, kind = 'camp') => words(createElement(CancelMoneyView, { money: money(over), coachFirst: 'Alex', timeZone: TZ, kind, forDay: 'Dec 23' }))

describe('Leo leaves the camp, Noah stays on the bill', () => {
  it('late: the fee, what comes off, and the whole bill that is left', () => {
    expect(whole({})).toBe('Free cancelling ended Mon, Dec 14 at 9 AM. Alex keeps half of the price. For Dec 21 and Dec 23 $150 Late fee $75 Comes off your bill $75 Remaining camp bill $225 before card fee')
  })
  it('in time: never says that nothing is left while the other child still owes', () => {
    const free = { freeBecause: 'rule', lateFeeCents: 0, remainingBillCents: 15000, back: { totalCents: 15000, lines: [line('off_bill', 15000)] } }
    expect(whole(free)).toBe('Free to cancel until Mon, Dec 14 at 9 AM. $150 comes off your bill. $150 is left to pay.')
    expect(whole({ ...free, remainingBillCents: null })).toBe('Free to cancel until Mon, Dec 14 at 9 AM. $150 comes off your bill. Nothing is left to pay.')
  })
  it('one day in time says it as well', () => {
    const free = { freeBecause: 'rule', lateFeeCents: 0, remainingBillCents: 22500, back: { totalCents: 7500, lines: [line('off_bill', 7500)] } }
    expect(oneDay(free)).toContain('$75 comes off your bill. $225 is left to pay.')
  })
  it('a reported bill is waiting, so nothing is asked for again', () => {
    const reported = { reportedCents: 15000, remainingBillCents: null, back: { totalCents: 7500, lines: [line('if_arrived', 7500, 'venmo')] } }
    expect(whole(reported)).toBe('Free cancelling ended Mon, Dec 14 at 9 AM. Alex keeps half of the price. Reported by Venmo $150 · waiting for Alex Late fee $75 Alex sends back, if it arrived $75')
    expect(oneDay(reported)).toBe('Free cancelling ended Mon, Dec 14 at 9 AM. Alex keeps half of this day’s price. Reported by Venmo $150 · waiting for Alex Late fee $75 Alex sends back, if it arrived $75')
  })
  it('names the part that is cancelled when more than that was reported', () => {
    const part = { owedCents: 7500, reportedCents: 15000, lateFeeCents: 3750, remainingBillCents: null, back: { totalCents: 3750, lines: [line('if_arrived', 3750, 'venmo')] } }
    expect(whole(part)).toBe('Free cancelling ended Mon, Dec 14 at 9 AM. Alex keeps half of the price. Reported by Venmo $150 · waiting for Alex For Dec 21 and Dec 23 $75 Late fee $37.50 Alex sends back, if it arrived $37.50')
    expect(oneDay(part)).toBe('Free cancelling ended Mon, Dec 14 at 9 AM. Alex keeps half of this day’s price. Reported by Venmo $150 · waiting for Alex For Dec 23 $75 Late fee $37.50 Alex sends back, if it arrived $37.50')
  })
})

describe('a late tournament place that is not paid', () => {
  const place = { owedCents: 3000, lateFeeCents: 1500, remainingBillCents: 4500, back: { totalCents: 1500, lines: [line('off_bill', 1500)] } }
  it('names the fee and the bill, never that it is free', () => {
    expect(oneDay(place, 'tournament')).toContain('Late fee $15 Comes off your bill $15 Remaining tournament bill $45 before card fee')
    expect(cancelQuestionLabel(money(place), false, 'tournament')).toBe('Cancel with a $15 late fee')
  })
  it('keeps the button when the fee is the whole price', () => {
    const full = { ...place, lateFeeCents: 3000, feePercent: 100, remainingBillCents: 6000, back: { totalCents: 0, lines: [line('nothing', 0)] } }
    expect(oneDay(full, 'tournament')).toBe('Free cancelling ended Mon, Dec 14 at 9 AM. Alex keeps all of this day’s price. For Dec 23 $30 Late fee $30 Comes off your bill $0 Remaining tournament bill $60 before card fee')
    expect(cancelQuestionLabel(money(full), false, 'tournament')).toBe('Cancel with a $30 late fee')
  })
  it('says afterwards what is left on the bill', () => {
    expect(cancelledNotice(money(place), 'Alex')).toBe('Cancelled. $45 is left to pay. Alex is told.')
    expect(afterCancelSentence(money(place), 'Alex', 'tournament', TZ)).toBe('Late fee $15. $15 came off your bill.')
  })
})

describe('what cancelling costs, read before paying from Money', () => {
  const sheet = { timeZone: TZ, firstDayStartsAt: '2026-12-21T17:00:00.000Z', coachFirst: 'Alex', priceCents: 15000, cardFeeCents: 465, now: new Date('2026-12-01T18:00:00.000Z') }
  const ava = { ...money({ freeBecause: 'rule', lateFeeCents: 0 }), back: { totalCents: 15000, lines: [] } }
  const said = (quote: unknown, method: 'card' | 'venmo' | 'zelle' | 'cash', kids?: unknown) =>
    payCancelSentence({ ...campPayCancel({ ...sheet, together: sheetMoney(quote as never, ONLY), kids: kids as never }), method })
  it('is there for a family with one child', () => {
    const one = { together: null, players: [{ registrationId: 'r1', money: ava }] }
    expect(said(one, 'card')).toBe('Your card is charged now. Free to cancel until Mon, Dec 14 at 9 AM. After that, half the price comes back: $75, without the card fee. From Mon, Dec 21 at 9 AM, when the camp starts, nothing comes back.')
    expect(said(one, 'venmo')).toBe('Free to cancel until Mon, Dec 14 at 9 AM. After that, Alex sends half the price back: $75. From Mon, Dec 21 at 9 AM, when the camp starts, nothing comes back.')
    expect(said(one, 'cash')).toBe('Free to cancel until Mon, Dec 14 at 9 AM. After that, you still owe $75. From Mon, Dec 21 at 9 AM, when the camp starts, you owe all of it.')
  })
  it('counts only the children who are being paid now', () => {
    const paid = { ...ava, paidCents: 15000 }
    const family = { together: { ...ava, paidCents: 15000, back: { totalCents: 30000, lines: [] } }, players: [{ registrationId: 'r1', money: ava }, { registrationId: 'r2', money: paid }] }
    expect(sheetMoney(family as never, ONLY)).toEqual(ava)
    expect(said(family, 'card')).toContain('half the price comes back: $75, without the card fee.')
    const both = { ids: ['r1', 'r2'] }
    expect(sheetMoney(family as never, both)?.back.totalCents).toBe(30000)
    expect(sheetMoney({ ...family, together: null } as never, both)).toMatchObject({ paidCents: 15000, feePercent: 50, back: { totalCents: 30000 } })
    expect(sheetMoney({ ...family, players: [...family.players, { registrationId: 'r3', money: { ...ava, lateFeeCents: 7500, freeUntil: '2026-12-10T17:00:00.000Z' } }] } as never, { ids: ['r1', 'r3'] })).toMatchObject({ freeUntil: new Date('2026-12-10T17:00:00.000Z'), lateFeeCents: 7500, paidCents: 0, back: { totalCents: 30000 } })
    expect(sheetMoney(family as never, { ids: ['other'] })).toBeNull()
    expect(sheetMoney(null, ONLY)).toBeNull()
  })
  it('leaves a late fee that never comes back out of the sum', () => {
    const parts = [{ child: 'Noah Kim', amountCents: 7500, lateFeeCents: 0 }, { child: 'Noah Kim', amountCents: 7500, lateFeeCents: 0 }, { child: 'Leo Kim', amountCents: 0, lateFeeCents: 3750 }, { child: 'Leo Kim', amountCents: 0, lateFeeCents: 3750 }]
    const noah = { together: null, players: [{ registrationId: 'r1', money: ava }] }
    expect(payCancelSentence({ ...campPayCancel({ ...sheet, priceCents: 22500, together: sheetMoney(noah as never, ONLY), kids: { players: [{ name: 'Noah Kim', freeUntil: ava.freeUntil, feePercent: 50 }], parts, refundFullDaysBefore: 7 } }), method: 'venmo' })).toContain('Alex sends half the price back: $75.')
  })
})
