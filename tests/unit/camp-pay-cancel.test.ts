import { readFileSync } from 'fs'
import { describe, expect, test } from 'vitest'
import { formatMoney } from '@/lib/format'
import { campBillStart, campKidSentence, campPayCancel, campStartFor, payCancelSentence } from '@/lib/pay-quote'

const TOGETHER = {
  back: { lines: [], totalCents: 0 },
  cardFeeKeptCents: 0,
  chargeAt: null,
  feePercent: 50,
  freeBecause: 'rule',
  freeUntil: new Date('2026-12-14T17:00:00.000Z'),
  lateFeeCents: 0,
  paidCents: 0,
  prepaidUsed: false,
  remainingBillCents: null,
  started: false,
  windowHours: 0,
} as const

const BASE = {
  together: TOGETHER as never,
  timeZone: 'America/Los_Angeles',
  firstDayStartsAt: '2026-12-21T17:00:00.000Z',
  coachFirst: 'Alex',
  priceCents: 30000,
  cardFeeCents: 0,
}

describe('campPayCancel', () => {
  test('card sentence for a $300 camp', () => {
    expect(payCancelSentence({ ...campPayCancel(BASE), method: 'card' })).toBe(
      'Your card is charged now. Free to cancel until Mon, Dec 14 at 9 AM. After that, half the price comes back: $150, without the card fee. From Mon, Dec 21 at 9 AM, when the camp starts, nothing comes back.',
    )
  })
  test('venmo sentence for a $300 camp', () => {
    expect(payCancelSentence({ ...campPayCancel(BASE), method: 'venmo' })).toBe(
      'Free to cancel until Mon, Dec 14 at 9 AM. After that, Alex sends half the price back: $150. From Mon, Dec 21 at 9 AM, when the camp starts, nothing comes back.',
    )
  })
  test('cash sentence for a $300 camp', () => {
    expect(payCancelSentence({ ...campPayCancel(BASE), method: 'cash' })).toBe(
      'Free to cancel until Mon, Dec 14 at 9 AM. After that, you still owe $150. From Mon, Dec 21 at 9 AM, when the camp starts, you owe all of it.',
    )
  })
  test('a tournament is called a tournament, in time and late, with every way to pay', () => {
    for (const now of ['2026-12-10T18:00:00.000Z', '2026-12-16T18:00:00.000Z']) {
      for (const method of ['card', 'venmo', 'zelle', 'cash'] as const) {
        const text = payCancelSentence({ ...campPayCancel({ ...BASE, eventKind: 'match', now: new Date(now) }), method }) ?? ''
        expect(text).toContain('when the tournament starts')
        expect(text).not.toContain('camp')
      }
    }
    const kid = { kid: 'Noah', freeText: 'Mon, Dec 14 at 9 AM', ended: false, startText: 'Mon, Dec 21 at 9 AM', startMs: 1, campStartMs: 1, priceCents: 15000, feePercent: 50 }
    expect(campKidSentence([kid], 'Alex', 'venmo', 'tournament')).toContain('when the tournament starts')
    expect(campKidSentence([kid], 'Alex', 'venmo')).toContain('when the camp starts')
  })
  test('full fee keeps nothing', () => {
    const cancel = campPayCancel({ ...BASE, together: { ...TOGETHER, feePercent: 100 } as never })
    expect(payCancelSentence({ ...cancel, method: 'venmo' })).toBe(
      'Free to cancel until Mon, Dec 14 at 9 AM. If you cancel later, nothing comes back.',
    )
  })
  test('says once that the card is charged now, whatever the late fee, and never for another way', () => {
    const kids = [0, 2].map((later) => ({ kid: later ? 'Leo' : 'Noah', freeText: 'Mon, Dec 14 at 9 AM', ended: false, startText: 'Mon, Dec 21 at 9 AM', startMs: 1 + later, campStartMs: 1, priceCents: 7500 }))
    for (const feePercent of [0, 25, 50, 100]) {
      for (const now of ['2026-12-10T18:00:00.000Z', '2026-12-16T18:00:00.000Z']) {
        const cancel = campPayCancel({ ...BASE, now: new Date(now), together: { ...TOGETHER, feePercent } as never })
        for (const method of ['card', 'venmo', 'zelle', 'cash'] as const) {
          const said = [payCancelSentence({ ...cancel, method }) ?? '', campKidSentence(kids.map((k) => ({ ...k, feePercent, ended: now > '2026-12-14' })), 'Alex', method)]
          for (const text of said) expect(text.split('Your card is charged now.').length - 1, `${feePercent} ${now} ${method}: ${text}`).toBe(method === 'card' ? 1 : 0)
        }
      }
    }
  })
  test('full fee in cash is still owed, for the family and for each child', () => {
    const cancel = campPayCancel({ ...BASE, together: { ...TOGETHER, feePercent: 100 } as never })
    expect(payCancelSentence({ ...cancel, method: 'cash' })).toBe(
      `Free to cancel until Mon, Dec 14 at 9 AM. If you cancel later, you still owe ${formatMoney(cancel.priceCents)}, the full price.`,
    )
    const kid = { kid: 'Noah', freeText: 'Mon, Dec 14 at 9 AM', ended: false, startText: 'Mon, Dec 21 at 9 AM', startMs: 1, campStartMs: 1, priceCents: 7500, feePercent: 100 }
    expect(campKidSentence([kid], 'Alex', 'cash')).toBe('Noah: free to cancel until Mon, Dec 14 at 9 AM. If you cancel later, you still owe $75, the full price.')
    expect(campKidSentence([kid], 'Alex', 'venmo')).toBe('Noah: free to cancel until Mon, Dec 14 at 9 AM. If you cancel later, nothing comes back.')
    expect(campKidSentence([{ ...kid, ended: true }], 'Alex', 'cash')).toContain('you still owe $75. From then on, you owe all of it.')
  })
  test('no free window means no sentence', () => {
    const cancel = campPayCancel({ ...BASE, together: { ...TOGETHER, freeUntil: null } as never })
    expect(payCancelSentence({ ...cancel, method: 'venmo' })).toBeNull()
  })
})

describe('pack use-by', () => {
  const TZ = 'America/Los_Angeles'
  test('names the year once it is not this year', async () => {
    const { packUseBy } = await import('@/lib/pay-quote')
    expect(packUseBy(365, '2026-01-02T17:00:00.000Z', TZ)).toBe('Jan 2, 2027')
    expect(packUseBy(90, '2026-07-01T17:00:00.000Z', TZ)).toBe('Sep 29')
    expect(packUseBy(90, '2026-11-30T17:00:00.000Z', TZ)).toBe('Feb 28, 2027')
    expect(packUseBy(null, '2026-11-30T17:00:00.000Z', TZ)).toBeNull()
    expect(packUseBy(90, '2026-11-30T03:00:00.000Z', TZ)).toBe('Feb 27, 2027')
  })
})
describe('the start of the camp for everybody on the bill', () => {
  const day = (date: string, status = 'scheduled') => ({ startsAt: `2026-12-${date}T17:00:00.000Z`, status })
  const child = (days: ReturnType<typeof day>[], freeUntil: string | null, over: object = {}) => ({
    days, money: { freeUntil: freeUntil ? new Date(`2026-12-${freeUntil}T17:00:00.000Z`) : null, freeBecause: 'rule' as const, feePercent: 50, windowHours: 168, ...over },
  })
  test('is the first day of any child, whoever stands first', () => {
    const [noah, leo] = [child([day('23')], '16'), child([day('21')], '14')]
    expect(campBillStart([noah, leo])).toBe('2026-12-21T17:00:00.000Z')
    expect(campBillStart([leo, noah])).toBe('2026-12-21T17:00:00.000Z')
    expect([noah, leo].map(campStartFor)).toEqual(['2026-12-23T17:00:00.000Z', '2026-12-21T17:00:00.000Z'])
    expect(campBillStart([])).toBeNull()
  })
  test('stays with the day the late fee counts from after a family gave up that day', () => {
    expect(campStartFor(child([day('23')], '14'))).toBe('2026-12-21T17:00:00.000Z')
  })
  test('follows a day the coach moved, earlier and later, and leaves out one he called off', () => {
    expect(campStartFor(child([day('20'), day('23')], '14'))).toBe('2026-12-20T17:00:00.000Z')
    expect(campStartFor(child([day('24'), day('23')], '16'))).toBe('2026-12-23T17:00:00.000Z')
    expect(campStartFor(child([day('21', 'cancelled'), day('23')], '16'))).toBe('2026-12-23T17:00:00.000Z')
  })
  test('takes the days alone when nothing is kept, and for a day that is free because of a move', () => {
    expect(campStartFor(child([day('23')], '23', { feePercent: 0, freeBecause: 'no_fee' }))).toBe('2026-12-23T17:00:00.000Z')
    expect(campStartFor(child([day('24')], '24', { freeBecause: 'coach_moved' }))).toBe('2026-12-24T17:00:00.000Z')
    expect(campStartFor(child([day('23')], null))).toBe('2026-12-23T17:00:00.000Z')
  })
  test('each child’s line names that child’s own start', () => {
    const kids = [child([day('23')], '16'), child([day('20')], '14')]
    const said = campKidSentence(campPayCancel({
      ...BASE, firstDayStartsAt: campBillStart(kids),
      kids: { players: kids.map((k, n) => ({ name: ['Noah Kim', 'Leo Kim'][n], freeUntil: k.money.freeUntil, feePercent: 50, startsAt: campStartFor(k) })), parts: [{ child: 'Noah Kim', amountCents: 7500, lateFeeCents: 0 }, { child: 'Leo Kim', amountCents: 7500, lateFeeCents: 0 }], refundFullDaysBefore: 7 },
      now: new Date('2026-12-01T00:00:00.000Z'),
    }).kidCancels!, 'Alex', 'venmo')
    expect(said).toBe('Leo: free to cancel until Mon, Dec 14 at 9 AM. After that, Alex sends half the price back: $37.50. From Sun, Dec 20 at 9 AM, when the camp starts, nothing comes back.\nNoah: free to cancel until Wed, Dec 16 at 9 AM. After that, Alex sends half the price back: $37.50. From Wed, Dec 23 at 9 AM, when Noah’s first day starts, nothing comes back.')
  })
  test('Money and To do both ask for the whole bill', () => {
    for (const file of ['src/app/(app)/money/money-ledger-row.tsx', 'src/components/todo/todo-actions.tsx']) {
      expect(readFileSync(file, 'utf8')).toContain('campBillStart(paying) ?? earliestScheduledStart(detail.days)')
    }
  })
})
describe('camp sheet first day', () => {
  test('starts when the earliest day that is still on starts', async () => {
    const { earliestScheduledStart } = await import('@/lib/pay-quote')
    expect(earliestScheduledStart([
      { startsAt: '2026-12-21T17:00:00.000Z', status: 'scheduled' },
      { startsAt: '2026-12-22T17:00:00.000Z', status: 'cancelled' },
      { startsAt: '2026-12-23T17:00:00.000Z', status: 'scheduled' },
    ])).toBe('2026-12-21T17:00:00.000Z')
    expect(earliestScheduledStart([
      { startsAt: '2026-12-21T17:00:00.000Z', status: 'cancelled' },
      { startsAt: '2026-12-23T17:00:00.000Z', status: 'scheduled' },
    ])).toBe('2026-12-23T17:00:00.000Z')
    expect(earliestScheduledStart([
      { startsAt: '2026-12-23T17:00:00.000Z', status: 'scheduled' },
      { startsAt: '2026-12-20T17:00:00.000Z', status: 'scheduled' },
    ])).toBe('2026-12-20T17:00:00.000Z')
    expect(earliestScheduledStart([{ startsAt: '2026-12-21T17:00:00.000Z', status: 'cancelled' }])).toBeNull()
    expect(earliestScheduledStart([])).toBeNull()

  })
})
