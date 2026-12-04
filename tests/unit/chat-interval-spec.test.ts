import { describe, expect, it } from 'vitest'
import {
  BOUNDARY, CLOSE_MATRIX, ModelLedger, RESCHEDULE_MATRIX, SPEC_SCOPE, STATEMENT_MATRIX, STORED_STATE_MATRIX, TOKEN_MATRIX, WRITER_MATRIX,
  drawStamp, intervalFixture, modelDriver, visibleUnder, writerRequest,
} from '../helpers/chat-interval-spec'

describe('model-only spec: scope', () => {
  it('declares what it proves and what only a real database can prove', () => {
    expect(SPEC_SCOPE.kind).toBe('model-only')
    for (const needle of [/SQL trigger/, /multi-row UPDATE/, /savepoints/, /cascade/, /contention/, /ordinary lapse or a combined cancellation/]) {
      expect(SPEC_SCOPE.doesNotProve.join(' ')).toMatch(needle)
    }
  })
})

describe('model-only spec: stored-state check (what the trigger-level rule sees: old end, proposed new end, boundary)', () => {
  it.each(STORED_STATE_MATRIX)('$name', async (row) => {
    expect(await modelDriver.storedCheck(row)).toBe(row.expected)
  })
})

describe('model-only spec: writer request (what the reviewed writer does with a caller request)', () => {
  it.each(WRITER_MATRIX)('$name', async (row) => {
    expect(await modelDriver.writer(row)).toEqual(row.expected)
  })

  it('the writer never produces a stored end the stored-state check would refuse', () => {
    for (const oldEnd of [null, BOUNDARY + 1, BOUNDARY + 5000]) {
      for (const requested of [null, BOUNDARY - 500, BOUNDARY - 1, BOUNDARY, BOUNDARY + 1, BOUNDARY + 9000]) {
        const interval = { endsAt: oldEnd, revokeSeq: null }
        const result = writerRequest(interval, BOUNDARY, requested)
        expect(result.ok).toBe(true)
        if (result.ok && result.end !== null) expect(result.end).toBeGreaterThanOrEqual(BOUNDARY)
      }
    }
  })
})

describe('model-only spec: boundary draw and history window', () => {
  it('draws strictly increasing stamps and fresh clock time in a quiet thread', () => {
    const day = 86_400_000
    expect(drawStamp(BOUNDARY - 30 * day, BOUNDARY)).toBe(BOUNDARY)
    expect(drawStamp(BOUNDARY, BOUNDARY)).toBe(BOUNDARY + 1)
    expect(drawStamp(BOUNDARY + 5, BOUNDARY)).toBe(BOUNDARY + 6)
  })

  it('a clamp to the boundary keeps every earlier message including equal-stamp ties and hides later ones; clamping to the last stamp would hide the tie', () => {
    const messages = [{ seq: 6, stamp: 990_000 }, { seq: 7, stamp: 999_000 }, { seq: 8, stamp: 999_000 }]
    const interval = intervalFixture({ grantSeq: 5, endsAt: BOUNDARY + 8000 })
    const drawn = { boundary: drawStamp(999_000, BOUNDARY), draw: 1 }
    const written = writerRequest(interval, drawn.boundary, 999_000)
    expect(written).toEqual({ ok: true, end: drawn.boundary })
    const after = { ...interval, endsAt: written.ok ? written.end : null }
    expect(messages.map((m) => visibleUnder(after, m))).toEqual([true, true, true])
    expect(visibleUnder(after, { seq: 9, stamp: drawn.boundary + 1 })).toBe(false)
    expect(messages.map((m) => visibleUnder({ ...interval, endsAt: 999_000 }, m))).toEqual([true, false, false])
  })

  it('quiet thread: the last message stamp would call an ended grant unexpired, the drawn boundary does not', () => {
    const day = 86_400_000
    const last = BOUNDARY - 30 * day
    const grantEnd = BOUNDARY - 10 * day
    expect(grantEnd > last).toBe(true)
    expect(writerRequest({ endsAt: grantEnd, revokeSeq: null }, drawStamp(last, BOUNDARY), BOUNDARY + 5000)).toEqual({ ok: false, reason: 'expired' })
  })
})

describe('model-only spec: close is separate from end adjustment', () => {
  it.each(CLOSE_MATRIX)('$name', async (row) => {
    expect(await modelDriver.close(row)).toBe(row.expected)
  })
})

describe('model-only spec: whole-statement rules for close+end and immutable fields', () => {
  it.each(STATEMENT_MATRIX)('$name', async (row) => {
    const out = await modelDriver.statement(row)
    expect(out.decisions).toEqual([row.expected])
    expect(out.unchanged).toBe(true)
  })

  it('a refused row leaves the other rows of the same statement unchanged whichever order the rows are visited in', () => {
    const good = { intervalId: 'int_a', newEnd: BOUNDARY + 9000 }
    const bad = { intervalId: 'int_b', closeSeq: 9, newEnd: BOUNDARY + 9000 }
    for (const rows of [[good, bad], [bad, good]]) {
      const ledger = new ModelLedger(BOUNDARY - 500, BOUNDARY, [intervalFixture({ id: 'int_a', endsAt: BOUNDARY + 5000 }), intervalFixture({ id: 'int_b', endsAt: BOUNDARY + 5000 })])
      const drawn = ledger.draw()
      const decisions = ledger.statement(rows, ledger.issue('int_a', BOUNDARY + 9000, drawn))
      expect(decisions.some((d) => d !== 'ok')).toBe(true)
      expect(ledger.intervals.get('int_a')!.endsAt).toBe(BOUNDARY + 5000)
      expect(ledger.intervals.get('int_b')!.revokeSeq).toBeNull()
      expect(ledger.intervals.get('int_b')!.endsAt).toBe(BOUNDARY + 5000)
    }
  })

  it('close then end adjustment is refused, end adjustment then close is allowed', () => {
    const ledger = new ModelLedger(BOUNDARY - 500, BOUNDARY, [intervalFixture({ endsAt: BOUNDARY + 100 })])
    const first = ledger.draw()
    expect(ledger.statement([{ intervalId: 'int_1', newEnd: BOUNDARY + 50 }], ledger.issue('int_1', BOUNDARY + 50, first))).toEqual(['ok'])
    expect(ledger.statement([{ intervalId: 'int_1', closeSeq: 9 }], null)).toEqual(['ok'])
    const second = ledger.draw()
    expect(ledger.statement([{ intervalId: 'int_1', newEnd: BOUNDARY + 70 }], ledger.issue('int_1', BOUNDARY + 70, second))).toEqual(['closed'])
  })
})

describe('model-only spec: one-use token bound to interval, value, draw and the ledger boundary', () => {
  it.each(TOKEN_MATRIX)('$name', async ({ name, expected }) => {
    const out = await modelDriver.token({ name, expected })
    expect(out.changed).toEqual(expected.changed)
    if (expected.rejected) expect(out.decisions).toContain(expected.reason)
    else expect(out.decisions.every((d) => d === 'ok')).toBe(true)
  })

  it('a token whose draw id matches but whose boundary is lower or higher than the ledger record is refused', () => {
    for (const forged of [BOUNDARY - 1000, BOUNDARY + 1000]) {
      const ledger = new ModelLedger(BOUNDARY - 500, BOUNDARY, [intervalFixture({ endsAt: BOUNDARY + 5000 })])
      const drawn = ledger.draw()
      const token = { ...ledger.issue('int_1', BOUNDARY + 100, drawn), boundary: forged }
      expect(ledger.statement([{ intervalId: 'int_1', newEnd: BOUNDARY + 100 }], token)).toEqual(['token_mismatch'])
      expect(ledger.intervals.get('int_1')!.endsAt).toBe(BOUNDARY + 5000)
    }
  })

  it('after a rollback the consumed state is restored, the rolled-back token is unknown and a fresh writer attempt draws its own', () => {
    const ledger = new ModelLedger(BOUNDARY - 500, BOUNDARY, [intervalFixture({ id: 'int_a', endsAt: BOUNDARY + 5000 })])
    const before = ledger.snapshot()
    const first = ledger.draw()
    const token = ledger.issue('int_a', BOUNDARY + 9000, first)
    expect(ledger.statement([{ intervalId: 'int_a', newEnd: BOUNDARY + 9000 }], token)).toEqual(['ok'])
    expect(ledger.consumedDraws()).toEqual([first.draw])
    ledger.restore(before)
    expect(ledger.consumedDraws()).toEqual([])
    expect(ledger.intervals.get('int_a')!.endsAt).toBe(BOUNDARY + 5000)
    expect(ledger.statement([{ intervalId: 'int_a', newEnd: BOUNDARY + 9000 }], token)).toEqual(['token_mismatch'])
    const fresh = ledger.draw()
    expect(fresh.draw).toBeGreaterThan(first.draw)
    expect(ledger.statement([{ intervalId: 'int_a', newEnd: BOUNDARY + 9000 }], ledger.issue('int_a', BOUNDARY + 9000, fresh))).toEqual(['ok'])
  })

  it('each adjustment draws its own boundary, so a token from an earlier draw is stale', () => {
    const ledger = new ModelLedger(BOUNDARY - 500, BOUNDARY, [intervalFixture({ id: 'int_a', endsAt: BOUNDARY + 5000 })])
    const first = ledger.draw()
    const second = ledger.draw()
    expect(second.boundary).toBeGreaterThan(first.boundary)
    expect(ledger.statement([{ intervalId: 'int_a', newEnd: BOUNDARY + 9000 }], ledger.issue('int_a', BOUNDARY + 9000, first))).toEqual(['token_mismatch'])
  })
})

describe('model-only spec: atomic reschedule with required adjustments', () => {
  it.each(RESCHEDULE_MATRIX)('$scenario.name', async ({ scenario, expected }) => {
    const out = await modelDriver.reschedule(scenario)
    const { final, ...rest } = expected
    expect({ ...out, preState: undefined, state: undefined, consumedPeak: undefined, consumed: undefined }).toEqual({ ...rest, preState: undefined, state: undefined, consumedPeak: undefined, consumed: undefined })
    expect(out.state.sessionStart).toBe(final.sessionStart)
    expect(Object.fromEntries(Object.entries(out.state.intervals).map(([id, i]) => [id, i.endsAt]))).toEqual(final.ends)
    expect(out.state.fences).toEqual(final.fences)
    expect([out.state.chatRows, out.state.outboxRows]).toEqual([final.chatRows, final.outboxRows])
  })

  it('a failed flush restores the whole pre-flush state after staged effects had really been written; the commit control changes state', async () => {
    for (const { scenario } of RESCHEDULE_MATRIX.filter((c) => !c.expected.committed)) {
      const out = await modelDriver.reschedule(scenario)
      expect(out.peak.chatRows).toBe(1)
      expect(out.peak.outboxRows).toBe(1)
      expect(out.peak.sessionStart).toBe(scenario.newStart)
      expect(out.staged).toContain('domain:session_start')
      expect(out.state).toEqual(out.preState)
      const control = await modelDriver.reschedule({ ...scenario, failure: undefined })
      expect(control.committed).toBe(true)
      expect(control.state).not.toEqual(control.preState)
    }
  })

  it('adjustments never move a fence; a deny committed by another transaction does', async () => {
    for (const { scenario } of RESCHEDULE_MATRIX) {
      const out = await modelDriver.reschedule(scenario)
      const denied = (scenario.external?.deny ?? []).length
      expect(out.state.fences).toEqual({ provider: scenario.fences.provider, thread: scenario.fences.thread + denied })
      expect(out.state.fences).toEqual(out.preState.fences)
    }
  })

  it('only denial, closed and expired may skip a legitimately affected interval', async () => {
    const skips = new Set<string>()
    for (const { scenario } of RESCHEDULE_MATRIX) {
      const out = await modelDriver.reschedule(scenario)
      for (const result of Object.values(out.results)) if (result !== 'applied') skips.add(result)
    }
    expect([...skips].sort()).toEqual(['skipped:closed', 'skipped:denied', 'skipped:expired'])
  })

  it('verdicts do not depend on how the fixtures are named or ordered', async () => {
    for (const { scenario, expected } of RESCHEDULE_MATRIX.filter((c) => c.scenario.intervals.length > 1 && !c.scenario.failure)) {
      const rename = (id: string) => id.split('').map((ch) => String.fromCharCode(219 - ch.charCodeAt(0))).join('')
      const swapped = {
        ...scenario,
        intervals: [...scenario.intervals].reverse().map((i) => ({ ...i, id: rename(i.id) })),
        external: scenario.external && { ...scenario.external, add: scenario.external.add?.map((i) => ({ ...i, id: rename(i.id) })), detach: scenario.external.detach?.map(rename) },
      }
      const original = await modelDriver.reschedule(scenario)
      const out = await modelDriver.reschedule(swapped)
      const byUser = (r: typeof original, intervals: { id: string; user: string }[]) => Object.fromEntries(intervals.map((i) => [i.user, r.results[i.id] ?? null]))
      const all = [...scenario.intervals, ...(scenario.external?.add ?? [])]
      const swappedAll = [...swapped.intervals, ...(swapped.external?.add ?? [])]
      const userOfId = (intervals: { id: string; user: string }[]) => Object.fromEntries(intervals.map((i) => [i.id, i.user]))
      const originalOrder = original.resolved.map((id) => userOfId(all)[id])
      const swappedOrder = out.resolved.map((id) => userOfId(swappedAll)[id])
      if (originalOrder.length > 1) expect(swappedOrder).toEqual([...originalOrder].reverse())
      expect(byUser(out, swappedAll)).toEqual(byUser(original, all))
      const endsByUser = (r: typeof original, intervals: { id: string; user: string }[]) => Object.fromEntries(intervals.map((i) => [i.user, r.state.intervals[i.id].endsAt]))
      expect(endsByUser(out, swappedAll)).toEqual(endsByUser(original, all))
      expect([out.committed, out.state.fences, out.state.chatRows, out.state.outboxRows]).toEqual([original.committed, original.state.fences, original.state.chatRows, original.state.outboxRows])
      expect(original.committed).toBe(expected.committed)
    }
  })

  it('a rolled-back flush gives back its consumed tokens, and the injected failure index counts resolved targets including skipped ones', async () => {
    const lockTimeout = RESCHEDULE_MATRIX.find((c) => c.scenario.failure?.kind === 'lock_timeout')!.scenario
    const out = await modelDriver.reschedule(lockTimeout)
    expect(out.consumedPeak.length).toBe(1)
    expect(out.consumed).toEqual([])
    const withSkip = { ...lockTimeout, members: { ua: { entitled: true, denied: true }, ub: { entitled: true, denied: false } }, failure: { atTargetIndex: 1, kind: 'lock_timeout' as const } }
    const skipped = await modelDriver.reschedule(withSkip)
    expect(skipped.committed).toBe(false)
    expect(skipped.staged).toEqual(['domain:session_start', 'chat:notice', 'outbox:notice'])
    expect(skipped.consumedPeak).toEqual([])
  })

  it('boundaries are drawn only for intervals that reach the expiry check and strictly increase', async () => {
    for (const { scenario } of RESCHEDULE_MATRIX) {
      const out = await modelDriver.reschedule(scenario)
      if (!out.committed) continue
      expect(out.boundaries.every((b, i) => i === 0 || b > out.boundaries[i - 1])).toBe(true)
      const drawn = Object.values(out.results).filter((r) => r === 'applied' || r === 'skipped:expired').length
      expect(out.boundaries).toHaveLength(drawn)
    }
  })
})
