import { beforeEach, describe, expect, it } from 'vitest'
import { db, tx } from '@/server/db'
import { AppError } from '@/server/errors'
import { consume } from '@/server/ratelimit'
import { ensureActor, findUserIdByContact, normalizePhone } from '@/server/modules/users/accounts'
import { addDays, formatSessionRange, weekdayOf, zonedParts, zonedToUtc } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { makeProvider, makeUser } from '../helpers/factories'
import { commands } from '@/server/commands/registry'

beforeEach(resetDb)

describe('accounts', () => {
  it('creates the user and their own player profile on first sight, once', async () => {
    const first = await ensureActor(db, { id: 'usr_a', email: 'Maya@Example.com', name: 'Maya' })
    const again = await ensureActor(db, { id: 'usr_a', email: 'maya@example.com' })
    expect(first).toMatchObject({ userId: 'usr_a', email: 'maya@example.com', displayName: 'Maya', providerId: null, onboarded: false })
    expect(again.playerId).toBe(first.playerId)
    expect(await db.query('SELECT 1 FROM players')).toHaveLength(1)
  })

  it('handles concurrent first sign-ins and repairs a half-created account', async () => {
    const identity = { id: 'usr_race', email: 'race@example.com', name: 'Racer' }
    const [a, b, c] = await Promise.all([ensureActor(db, identity), ensureActor(db, identity), ensureActor(db, identity)])
    expect(new Set([a.playerId, b.playerId, c.playerId]).size).toBe(1)
    await db.query(`DELETE FROM players WHERE user_id = 'usr_race'`)
    expect((await ensureActor(db, identity)).userId).toBe('usr_race')
    await expect(ensureActor(db, { id: 'usr_other', email: 'race@example.com' })).rejects.toMatchObject({ code: 'conflict' })
  })

  it('matches phones in any format when looking up an account', async () => {
    const created = await ensureActor(db, { id: 'usr_sam', phone: '(415) 555-0100', name: 'Sam' })
    expect(created.phone).toBe('+14155550100')
    expect(await findUserIdByContact(db, { phone: '+1 415 555 0100' })).toBe(created.userId)
  })

  it('rejects malformed phone numbers', () => {
    expect(() => normalizePhone('12345')).toThrow(AppError)
  })
})

describe('command runner', () => {
  it('rejects unknown commands and unauthenticated access', async () => {
    await expect(as(null)('nope' as never, {} as never)).rejects.toMatchObject({ code: 'not_found' })
    expect(await as(null)('account.me', {})).toBeNull()
  })
})

describe('transactions', () => {
  it('roll back every statement when the callback throws', async () => {
    await expect(tx(async (t) => {
      await t.query(`INSERT INTO users (id, email, display_name) VALUES ('usr_x', 'x@example.com', 'X')`)
      throw new Error('boom')
    })).rejects.toThrow('boom')
    expect(await db.query(`SELECT 1 FROM users WHERE id = 'usr_x'`)).toHaveLength(0)
  })
})

describe('rate limits', () => {
  it('allows up to the limit within a window', async () => {
    const results = []
    for (let i = 0; i < 4; i++) results.push(await consume(db, 'k', 3, 60))
    expect(results).toEqual([true, true, true, false])
  })
})

describe('time', () => {
  it('converts wall time across daylight-saving changes', () => {
    expect(zonedToUtc('2026-12-01', '18:00', 'America/Los_Angeles').toISOString()).toBe('2026-12-02T02:00:00.000Z')
    expect(zonedToUtc('2026-07-01', '18:00', 'America/Los_Angeles').toISOString()).toBe('2026-07-02T01:00:00.000Z')
    expect(zonedParts(new Date('2026-07-02T01:00:00Z'), 'America/Los_Angeles')).toMatchObject({ date: '2026-07-01', time: '18:00', weekday: 3 })
  })

  it('does calendar math on date strings', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02')
    expect(weekdayOf('2026-11-23')).toBe(1)
    expect(formatSessionRange('2026-12-02T02:00:00Z', '2026-12-02T03:30:00Z', 'America/Los_Angeles')).toBe('Tue, Dec 1 · 6:00 PM – 7:30 PM')
  })
})

describe('ratings typed into forms', () => {
  it('parses text, clears on empty, and explains anything else (same message for web and native)', async () => {
    const maya = await makeUser('Maya')
    const update = (fields: Record<string, unknown>) => as(maya)('players.update', { playerId: maya.playerId, ...fields } as never)
    expect(await update({ ntrp: '3.5', utrSingles: ' 7,25 ', utrDoubles: 6 })).toMatchObject({ ntrp: 3.5, utrSingles: 7.25, utrDoubles: 6 })
    expect(await update({ ntrp: '', utrSingles: null })).toMatchObject({ ntrp: null, utrSingles: null, utrDoubles: 6 })
    await expect(update({ ntrp: 'abc' })).rejects.toMatchObject({ code: 'bad_request', message: 'Ratings must be numbers, like 3.5.', details: { field: 'ntrp' } })
    await expect(update({ utrSingles: '20' })).rejects.toMatchObject({ message: 'UTR is between 1 and 16.5.', details: { field: 'utrSingles' } })
    await expect(update({ ntrp: '3.7' })).rejects.toMatchObject({ message: 'NTRP goes in steps of 0.5.', details: { field: 'ntrp' } })
  })
})

describe('validation messages', () => {
  it('never show a field path or the schema’s own text, for any command', async () => {
    const coach = await makeProvider('Alex Rivera')
    const bad: string[] = []
    for (const name of Object.keys(commands)) {
      for (const input of [42, { playerId: 7, sessionId: [], offeringId: {}, threadId: false }]) {
        const error = await as(coach)(name as never, input as never).then(() => null, (e: { code?: string; message?: string }) => e)
        if (error?.code === 'bad_request' && (/^[\w.]+: /.test(error.message ?? '') || /expected .* received|Invalid input/i.test(error.message ?? ''))) bad.push(`${name}: ${error.message}`)
      }
    }
    expect(bad).toEqual([])
    await expect(as(coach)('players.update', {} as never)).rejects.toMatchObject({ code: 'bad_request', message: 'Check this field.', details: { field: 'playerId' } })
  })
})
