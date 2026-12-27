import { describe, expect, test } from 'vitest'
import { conflictOutcome } from '@/app/(app)/r/[id]/camp-day-cancel'

const money = (over: Record<string, unknown>) => ({
  freeUntil: null,
  freeBecause: null,
  paidCents: 0,
  lateFeeCents: 0,
  cardFeeKeptCents: 0,
  prepaidUsed: false,
  windowHours: 0,
  feePercent: 50,
  started: false,
  back: { totalCents: 3750, lines: [] },
  chargeAt: null,
  ...over,
})

const player = (playerId: string, name: string, m: Record<string, unknown>) => ({
  playerId,
  name,
  registrationId: `reg-${playerId}`,
  isSelf: false,
  money: money(m),
})

const scoped = (m: Record<string, unknown>) => ({
  version: 'v1',
  players: [player('noah', 'Noah Kim', m), player('leo', 'Leo Kim', m)],
  together: money(m),
}) as never

const fresh = (m: Record<string, unknown>) => ({
  version: 'v2',
  players: [player('noah', 'Noah Kim', m), player('leo', 'Leo Kim', m)],
  together: money(m),
}) as never

const ARGS = { playerIds: ['noah', 'leo'], shownTotal: 3750, dayStartsAt: '2026-12-23T17:00:00.000Z', timeZone: 'America/Los_Angeles' }

describe('conflictOutcome', () => {
  test('a day that began re-asks with $0 instead of closing', () => {
    const outcome = conflictOutcome(
      { reason: 'version_changed', cancelQuote: fresh({ started: true, back: { totalCents: 0, lines: [] } }) },
      { ...ARGS, scoped: scoped({}) },
    )
    expect(outcome.kind).toBe('changed')
    if (outcome.kind !== 'changed') return
    expect(outcome.line).toBe('The event has started. Nothing was cancelled. The refund is now $0.')
    expect(outcome.quote.version).toBe('v2')
  })
  test('a cancelled registration still closes', () => {
    expect(conflictOutcome({ reason: 'registration_cancelled' }, { ...ARGS, scoped: scoped({}) }).kind).toBe('gone')
    expect(conflictOutcome({ reason: 'day_cancelled' }, { ...ARGS, scoped: scoped({}) }).kind).toBe('gone')
  })
  test('an ended free window still re-asks with its line', () => {
    const outcome = conflictOutcome(
      { reason: 'version_changed', cancelQuote: fresh({}) },
      { ...ARGS, scoped: scoped({ freeBecause: 'rule', freeUntil: '2026-12-20T17:00:00.000Z' }) },
    )
    expect(outcome.kind).toBe('changed')
  })
})
