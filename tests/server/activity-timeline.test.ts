import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { randomUUID } from 'crypto'
import { db } from '@/server/db'
import { pruneActivity } from '@/server/activity/record'
import { flushActivity } from '@/server/activity/sink'
import { findUserId, formatTimeline, loadTimeline, parseSince } from '@/server/activity/timeline'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'

const PREV_LOG_SINK = process.env.LOG_SINK
beforeAll(() => { process.env.LOG_SINK = 'table' })
afterAll(async () => {
  await flushActivity()
  if (PREV_LOG_SINK === undefined) delete process.env.LOG_SINK; else process.env.LOG_SINK = PREV_LOG_SINK
})
const fresh = async () => {
  await flushActivity()
  await resetDb()
}
beforeEach(fresh)
const clearLog = async () => {
  await flushActivity()
  await db.query('DELETE FROM activity_log')
}

const add = (row: Record<string, unknown>) => db.query(
  `INSERT INTO activity_log (ts, env, source, kind, name, user_id, session_id, request_id, screen, duration_ms, ok, code, props)
   VALUES ($1, 'test', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
  [row.ts ?? new Date(), row.source, row.kind, row.name, row.user ?? null, row.session ?? null, row.req ?? null, row.screen ?? null, row.ms ?? null, row.ok ?? null, row.code ?? null, JSON.stringify(row.props ?? {})])

describe('retention', () => {
  it('deletes rows older than LOG_RETENTION_DAYS (30 by default)', async () => {
    await add({ ts: new Date(Date.now() - 31 * 86_400_000), source: 'web', kind: 'tap', name: 'old.tap' })
    await add({ ts: new Date(Date.now() - 29 * 86_400_000), source: 'web', kind: 'tap', name: 'recent.tap' })
    expect(await pruneActivity(db)).toBe(1)
    process.env.LOG_RETENTION_DAYS = '7'
    try {
      expect(await pruneActivity(db)).toBe(1)
    } finally {
      delete process.env.LOG_RETENTION_DAYS
    }
    expect(await db.query(`SELECT 1 FROM activity_log`)).toEqual([])
  })
})

describe('log:timeline', () => {
  it('finds a person by id, phone or @username and prints taps, calls and events in order, including what they did before signing in', async () => {
    const maya = await makeUser('Maya Chen')
    await clearLog()
    const [phone] = await db.query<{ phone: string; username: string }>(`SELECT phone, username FROM users WHERE id = $1`, [maya.userId])
    expect(await findUserId(db, phone.phone)).toBe(maya.userId)
    expect(await findUserId(db, `@${phone.username}`)).toBe(maya.userId)
    expect(await findUserId(db, maya.userId)).toBe(maya.userId)
    const session = randomUUID()
    const tap = randomUUID()
    const req = randomUUID()
    const t = (s: number) => new Date(Date.UTC(2026, 11, 2, 18, 2, s))
    await add({ ts: t(1), source: 'ios', kind: 'screen', name: 'screen', screen: 'signIn', session })
    await add({ ts: t(3), source: 'ios', kind: 'screen', name: 'screen', screen: 'find', session, user: maya.userId, ms: 1600 })
    await add({ ts: t(7), source: 'ios', kind: 'tap', name: 'booking.payCard', screen: 'booking', session, user: maya.userId, req: tap })
    await add({ ts: t(8), source: 'ios', kind: 'command', name: 'bookings.create', session, user: maya.userId, req, ms: 212, ok: true, props: { action: tap } })
    await add({ ts: t(8), source: 'ios', kind: 'event', name: 'booking.created', session, user: maya.userId, req, ok: true, props: { bookingId: 'bkg_77', method: 'card' } })
    await add({ ts: t(9), source: 'ios', kind: 'command', name: 'bookings.checkout', session, user: maya.userId, ms: 90, ok: false, code: 'payment_required', props: { reason: 'card_declined', status: 402 } })
    await add({ ts: t(10), source: 'web', kind: 'tap', name: 'someone.else', session: randomUUID() })
    const rows = await loadTimeline(db, { userId: maya.userId }, parseSince('3650d'))
    expect(formatTimeline(rows, { timeZone: 'UTC' }).split('\n')).toEqual([
      '18:02:01.000  ios     screen    signIn',
      '18:02:03.000  ios     screen    find  (1.6 s on the screen before)',
      '18:02:07.000  ios     tap       booking.payCard  on booking',
      `18:02:08.000  srv     command   bookings.create         ok  212 ms  from ios  after tap booking.payCard  req ${req.slice(0, 8)}`,
      '18:02:08.000  srv     event     booking.created  bookingId=bkg_77  method=card',
      '18:02:09.000  srv     command   bookings.checkout       failed payment_required (card_declined)  90 ms  from ios',
    ])
    expect(formatTimeline([], {})).toBe('Nothing logged for that person in that time.')
    expect(() => parseSince('soon')).toThrow()
  })
})
