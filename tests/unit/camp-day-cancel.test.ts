import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DayCancelList, bridged, conflictOutcome, moneyOf, narrowedAfterCancel } from '@/app/(app)/r/[id]/camp-day-cancel'
import type { CancelMoney as MoveMoney } from '@/lib/moves-api'

const money = (overrides = {}): MoveMoney => ({
  freeUntil: '2027-01-11T17:00:00.000Z',
  freeBecause: 'rule',
  paidCents: 0,
  lateFeeCents: 0,
  cardFeeKeptCents: 0,
  prepaidUsed: false,
  windowHours: 168,
  feePercent: 50,
  started: false,
  remainingBillCents: null,
  chargeAt: null,
  chargedCents: null,
  receivedCents: 0,
  comesBackCents: 0,
  backByWay: [],
  back: { totalCents: 9000, lines: [] },
  ...overrides,
})

const quoteOf = (players: { playerId: string; name: string; money: MoveMoney }[], together: MoveMoney | null = null) => ({
  version: 'v1',
  players: players.map((p) => ({ ...p, bookingId: 'b1', isSelf: false })),
  together,
})

describe('camp day cancel (281)', () => {
  it('bridges a signup quote to the shared question shape', () => {
    const signup = {
      version: 'v9',
      players: [
        { playerId: 'p1', name: 'Leo Kim', registrationId: 'r1', isSelf: false, money: { ...money(), freeUntil: new Date('2027-01-11T17:00:00.000Z'), back: { totalCents: 7730, lines: [] } } },
        { playerId: 'p2', name: 'Mia Kim', registrationId: 'r2', isSelf: false, money: { ...money(), freeUntil: new Date('2027-01-11T17:00:00.000Z'), back: { totalCents: 9000, lines: [] } } },
      ],
      together: { ...money(), freeUntil: new Date('2027-01-11T17:00:00.000Z'), back: { totalCents: 16730, lines: [] } },
    } as never
    const bridgedQuote = bridged(signup)
    expect(bridgedQuote.version).toBe('v9')
    expect(bridgedQuote.players.map((p) => [p.playerId, p.name, p.money.freeUntil])).toEqual([
      ['p1', 'Leo Kim', '2027-01-11T17:00:00.000Z'],
      ['p2', 'Mia Kim', '2027-01-11T17:00:00.000Z'],
    ])
    expect(bridgedQuote.together?.back.totalCents).toBe(16730)
  })

  it('picks together money for several children and one child’s money for one', () => {
    const quote = quoteOf([
      { playerId: 'p1', name: 'Leo', money: money({ back: { totalCents: 7730, lines: [] } }) },
      { playerId: 'p2', name: 'Mia', money: money({ back: { totalCents: 9000, lines: [] } }) },
    ], money({ back: { totalCents: 16730, lines: [] } }))
    expect(moneyOf(['p1', 'p2'], quote).back.totalCents).toBe(16730)
    expect(moneyOf(['p2'], quote).back.totalCents).toBe(9000)
    expect(moneyOf(['gone'], quote).back.totalCents).toBe(7730)
    expect(moneyOf(['p1', 'p2'], { ...quote, together: null }).back.totalCents).toBe(7730)
  })

  it('maps conflicts to gone, started or a fresh question', () => {
    const scoped = quoteOf([{ playerId: 'p1', name: 'Leo', money: money() }])
    const args = { playerIds: ['p1'], scoped, shownTotal: 9000, dayStartsAt: '2027-01-18T17:00:00.000Z', timeZone: 'America/Los_Angeles' }
    expect(conflictOutcome({ reason: 'registration_cancelled' }, args).kind).toBe('gone')
    expect(conflictOutcome({ reason: 'day_cancelled' }, args).kind).toBe('gone')
    expect(conflictOutcome({}, args)).toMatchObject({ kind: 'changed', picked: ['p1'] })
    const fresh = {
      version: 'v2',
      players: [{ playerId: 'p1', name: 'Leo', registrationId: 'r1', isSelf: false, money: { ...money(), freeBecause: null, freeUntil: null, lateFeeCents: 4500, back: { totalCents: 4500, lines: [] } } }],
      together: null,
    } as never
    const changed = conflictOutcome({ reason: 'version_changed', cancelQuote: fresh }, args)
    expect(changed.kind).toBe('changed')
    if (changed.kind === 'changed') expect(changed.line).toContain('Free cancelling ended')
  })

  it('narrows the quote to the child who is left after a partial cancel', () => {
    const scoped = quoteOf([
      { playerId: 'p1', name: 'Leo', money: money() },
      { playerId: 'p2', name: 'Mia', money: money() },
    ], money())
    const narrowed = narrowedAfterCancel(scoped, ['p1'])
    expect(narrowed?.quote.players.map((p) => p.playerId)).toEqual(['p2'])
    expect(narrowed?.quote.together).toBeNull()
    expect(narrowed?.picked).toEqual(['p2'])
    expect(narrowedAfterCancel(scoped, ['p1', 'p2'])).toBeNull()
  })

  it('strikes a cancelled day with its label and no Cancel button', () => {
    const html = renderToStaticMarkup(createElement(DayCancelList, {
      days: [
        { id: 'd1', startsAt: '2027-01-18T17:00:00.000Z', endsAt: '2027-01-18T20:00:00.000Z', status: 'scheduled', canCancel: true },
        { id: 'd2', startsAt: '2027-01-19T17:00:00.000Z', endsAt: '2027-01-19T20:00:00.000Z', status: 'cancelled', canCancel: false },
      ],
      eventTitle: 'Junior Camp',
      timeZone: 'America/Los_Angeles',
      coachFirst: 'Alex',
      token: null, status: 'confirmed',
    }))
    expect(html).toContain('line-through')
    expect(html).toContain('cancelled')
    expect((html.match(/>Cancel</g) ?? []).length).toBe(1)
  })

  it('lists the days by time, morning before afternoon', () => {
    const html = renderToStaticMarkup(createElement(DayCancelList, {
      days: [
        { id: 'd2', startsAt: '2026-12-23T23:00:00.000Z', endsAt: '2026-12-24T02:00:00.000Z', status: 'scheduled', canCancel: true },
        { id: 'd1', startsAt: '2026-12-23T17:00:00.000Z', endsAt: '2026-12-23T20:00:00.000Z', status: 'scheduled', canCancel: true },
      ],
      eventTitle: 'Winter Junior Camp',
      timeZone: 'America/Los_Angeles',
      coachFirst: 'Alex',
      token: null, status: 'confirmed',
    }))
    expect(html.indexOf('9:00 AM')).toBeLessThan(html.indexOf('3:00 PM'))
  })
})
