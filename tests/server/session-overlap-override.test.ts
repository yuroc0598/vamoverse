import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday, weekdayOf } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { forceBooking, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

// 227 'Move anyway': the booked-clash 409 must open on the coach's explicit
// allowOverlap override (the key the client already retries with), and stay
// shut for everyone else.
const DEC1 = '2026-12-01T00:25:00Z'

function clock(now: string) {
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('PUSH_MODE', 'off')
  vi.stubEnv('LOG_SINK', 'off')
  vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
  vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', new URL(process.env.DATABASE_URL!).host)
  vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
  vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', now)
}

beforeEach(resetDb)
afterEach(() => { vi.unstubAllEnvs() })

async function world() {
  clock(DEC1)
  const coach = await makeProvider('Alex Rivera', { coaching: true })
  await verifySafety(coach)
  const maya = await makeUser('Maya Chen')
  const zoe = await makeUser('Zoe Patel')
  const mk = async (title: string, start: string, end: string) => {
    const r = await makeSeries(coach, { title, kind: 'private', capacity: 1, audience: 'all', methods: ['cash'], priceCents: 9000, startTime: '09:00' })
    const id = (r.sessionIds as string[])[0]
    await db.query(`UPDATE sessions SET starts_at = $2, ends_at = $3 WHERE id = $1`, [id, start, end])
    return id
  }
  const a = await mk('Private A', '2026-12-04 11:00:00-08', '2026-12-04 12:00:00-08')
  const b = await mk('Private B', '2026-12-04 09:30:00-08', '2026-12-04 10:30:00-08')
  const booked = await as(maya)('bookings.create', { sessionId: a, method: 'cash' }) as unknown as { booking: { id: string } }
  await as(zoe)('bookings.create', { sessionId: b, method: 'cash' })
  return { coach, maya, a, b, bookingId: booked.booking.id }
}

describe('session move overlap override', () => {
  it('without the override a booked clash is 409 overlap_booked with the clash detail', async () => {
    const { coach, a, b } = await world()
    const err = await as(coach)('sessions.move', { sessionId: a, startTime: '09:15' }).catch((e) => e)
    expect(err).toMatchObject({ code: 'conflict' })
    expect((err as { details?: { reason?: string; sessionId?: string } }).details?.reason).toBe('overlap_booked')
    expect((err as { details?: { reason?: string; sessionId?: string } }).details?.sessionId).toBe(b)
    expect(String((err as Error).message)).toMatch(/Zoe Patel/)
  })

  it('with the coach override the move saves and the update line posts', async () => {
    const { coach, maya, a, b } = await world()
    await as(coach)('sessions.move', { sessionId: a, startTime: '09:15', allowOverlap: true })
    const [row] = await db.query<{ startsAt: Date }>(`SELECT starts_at AS "startsAt" FROM sessions WHERE id = $1`, [a])
    expect(row.startsAt.toISOString()).toBe('2026-12-04T17:15:00.000Z')
    const [other] = await db.query<{ status: string }>(`SELECT status FROM sessions WHERE id = $1`, [b])
    expect(other.status).toBe('scheduled')
    const threadId = (await db.query<{ id: string }>(`SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'`, [coach.providerId, maya.userId]))[0].id
    const kinds = await db.query<{ kind: string }>(`SELECT DISTINCT update_kind AS kind FROM messages WHERE conversation_id = $1 AND kind = 'update'`, [threadId])
    expect(kinds.map((r) => r.kind)).toContain('booking_moved')
  })

  it('the override as non-coach is refused', async () => {
    const { maya, a } = await world()
    await expect(as(maya)('sessions.move', { sessionId: a, startTime: '09:15', allowOverlap: true })).rejects.toThrow()
  })

  it('the update variant honors the same override on empty clashes (booked sessions must go through move)', async () => {
    const { coach, a } = await world()
    // A booked session refuses update with move_needed no matter the overlap — the move flow owns booked moves.
    await expect(as(coach)('sessions.update', { sessionId: a, startTime: '09:15' })).rejects.toMatchObject({ code: 'conflict' })
    const mk = async (title: string, start: string, end: string) => {
      const r = await makeSeries(coach, { title, kind: 'private', capacity: 1, audience: 'all', methods: ['cash'], priceCents: 9000, startTime: '09:00' })
      const id = (r.sessionIds as string[])[0]
      await db.query(`UPDATE sessions SET starts_at = $2, ends_at = $3 WHERE id = $1`, [id, start, end])
      return id
    }
    const c = await mk('Private C', '2026-12-04 11:00:00-08', '2026-12-04 12:00:00-08')
    await mk('Private D', '2026-12-04 09:30:00-08', '2026-12-04 10:30:00-08')
    await expect(as(coach)('sessions.update', { sessionId: c, startTime: '09:15' })).rejects.toMatchObject({ code: 'conflict' })
    await as(coach)('sessions.update', { sessionId: c, startTime: '09:15', allowOverlap: true })
    const [row] = await db.query<{ startsAt: Date }>(`SELECT starts_at AS "startsAt" FROM sessions WHERE id = $1`, [c])
    expect(row.startsAt.toISOString()).toBe('2026-12-04T17:15:00.000Z')
  })

  it('a paid hitting session previews the clash then moves with the override', async () => {
    clock(DEC1)
    const sam = await makeProvider('Sam Rivera', { coaching: true, hitting: true })
    await verifySafety(sam)
    const maya = await makeUser('Maya Chen')
    const zoe = await makeUser('Zoe Patel')
    const mk = async (kind: string, title: string, start: string, end: string) => {
      const r = await makeSeries(sam, { kind, title, capacity: 1, audience: 'all', methods: ['cash'], priceCents: 9000, startTime: '09:00' })
      const id = (r.sessionIds as string[])[0]
      await db.query(`UPDATE sessions SET starts_at = $2, ends_at = $3 WHERE id = $1`, [id, start, end])
      return id
    }
    const h = await mk('hitting', 'Hitting', '2026-12-04 11:00:00-08', '2026-12-04 12:00:00-08')
    const p = await mk('private', 'Private P', '2026-12-04 09:30:00-08', '2026-12-04 10:30:00-08')
    const hb = await as(maya)('bookings.create', { sessionId: h, method: 'cash' }) as unknown as { booking: { id: string } }
    await as(sam)('bookings.markPaid', { bookingId: hb.booking.id })
    await as(zoe)('bookings.create', { sessionId: p, method: 'cash' })
    // Preview first (the booked-mover path), without the override: the clash.
    await expect(as(sam)('sessions.movePreview', { sessionId: h, startTime: '09:15' })).rejects.toMatchObject({ code: 'conflict' })
    const preview = await as(sam)('sessions.movePreview', { sessionId: h, startTime: '09:15', allowOverlap: true }) as unknown as { moved: boolean }
    expect(preview).toBeTruthy()
    await as(sam)('sessions.move', { sessionId: h, startTime: '09:15', allowOverlap: true })
    const [row] = await db.query<{ startsAt: Date }>(`SELECT starts_at AS "startsAt" FROM sessions WHERE id = $1`, [h])
    expect(row.startsAt.toISOString()).toBe('2026-12-04T17:15:00.000Z')
    const threadId = (await db.query<{ id: string }>(`SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'`, [sam.providerId, maya.userId]))[0].id
    const kinds = await db.query<{ kind: string }>(`SELECT DISTINCT update_kind AS kind FROM messages WHERE conversation_id = $1 AND kind = 'update'`, [threadId])
    expect(kinds.map((r) => r.kind)).toContain('booking_moved')
  })

})

describe('series move overlap override', () => {
  // Series day-changes detach booked sessions; the "move anyway" path is the
  // time-only move on an invite-visibility series (moveBooked branch): booked
  // sessions move in place. Same wall-clock day for both sides.
  const setup = async () => {
    clock(DEC1)
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    const [maya, dave, zoe] = await Promise.all([makeUser('Maya Chen'), makeUser('Dave Kim'), makeUser('Zoe Patel')])
    const day = daysFromToday(4)
    const g = await makeSeries(coach, { kind: 'group', title: 'Saturday Clinic', capacity: 4, audience: 'all', visibility: 'invite', methods: ['cash'], priceCents: 9000, startTime: '18:00', startDate: day })
    const g1 = g.sessionIds[0]
    await db.query(`UPDATE sessions SET starts_at = $2, ends_at = $3 WHERE id = $1`, [g1, `${day} 18:00:00-08`, `${day} 19:00:00-08`])
    await forceBooking(g1, maya as never)
    await forceBooking(g1, dave as never)
    const bk = await makeSeries(coach, { kind: 'private', title: 'Booked private', capacity: 1, audience: 'all', methods: ['cash'], priceCents: 9000, startTime: '09:30', startDate: day })
    const b1 = bk.sessionIds[0]
    await db.query(`UPDATE sessions SET starts_at = $2, ends_at = $3 WHERE id = $1`, [b1, `${day} 09:30:00-08`, `${day} 10:30:00-08`])
    await as(zoe)('bookings.create', { sessionId: b1, method: 'cash' })
    const move = { offeringId: g.offering.id, startTime: '09:30' }
    return { coach, maya, dave, g, g1, day, move }
  }

  it('no override → 409 overlap_booked naming the lesson and time', async () => {
    const { coach, move } = await setup()
    await expect(as(coach)('offerings.movePreview', { ...move })).rejects.toMatchObject({ code: 'conflict' })
    const err = await as(coach)('offerings.move', { ...move }).catch((e) => e)
    expect(err).toMatchObject({ code: 'conflict' })
    expect((err as { details?: { reason?: string } }).details?.reason).toBe('overlap_booked')
    expect(String((err as Error).message)).toMatch(/Booked private with Zoe Patel/)
  })

  it('coach override → moved with the group line and both families told', async () => {
    const { coach, maya, dave, g, g1, day, move } = await setup()
    const flagged = { ...move, allowOverlap: true }
    const preview = await as(coach)('offerings.movePreview', { ...flagged }) as unknown as { moved?: boolean } | unknown
    expect(preview).toBeTruthy()
    await as(coach)('offerings.move', { ...flagged })
    const [row] = await db.query<{ startsAt: Date }>(`SELECT starts_at AS "startsAt" FROM sessions WHERE id = $1`, [g1])
    expect(row.startsAt.toISOString()).toBe(new Date(`${day}T09:30:00-08:00`).toISOString())
    const [thread] = await db.query<{ id: string }>(`SELECT id FROM conversations WHERE kind = 'offering' AND offering_id = $1`, [g.offering.id])
    expect(thread?.id).toBeTruthy()
    const [line] = await db.query<{ title: string; body: string }>(
      `SELECT title, body FROM messages WHERE conversation_id = $1 AND kind = 'update' AND update_kind = 'lesson_moved' ORDER BY created_at DESC LIMIT 1`, [thread.id])
    expect(line.title).toBe('Lesson moved')
    expect(line.body).toMatch(/moved/)
    expect(line.body).toMatch(/Saturday Clinic/)
    const told = await db.query<{ userId: string }>(`SELECT DISTINCT user_id AS "userId" FROM notifications WHERE user_id IN ($1, $2) AND kind = 'session.moved'`, [maya.userId, dave.userId])
    expect(told.map((r) => r.userId).sort()).toEqual([dave.userId, maya.userId].sort())
  })

  it('series override as non-coach is refused at the access layer', async () => {
    clock(DEC1)
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    const maya = await makeUser('Maya Chen')
    const g = await makeSeries(coach, { kind: 'group', title: 'Saturday Clinic', capacity: 4, audience: 'all', methods: ['cash'], priceCents: 9000, startTime: '18:00', startDate: daysFromToday(4) })
    await expect(as(maya)('offerings.move', { offeringId: g.offering.id, repeatWeekdays: [5], startDate: daysFromToday(4), allowOverlap: true })).rejects.toThrow()
  })
})

describe('overlap 409s carry structured clash details', () => {
  it('overlap_booked details carry clash { title, startsAt, endsAt, timezone }', async () => {
    clock(DEC1)
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    const [maya, zoe] = await Promise.all([makeUser('Maya Chen'), makeUser('Zoe Patel')])
    const mk = async (title: string, start: string, end: string) => {
      const r = await makeSeries(coach, { kind: 'private', capacity: 1, audience: 'all', methods: ['cash'], priceCents: 9000, startTime: '09:00', title })
      const id = (r.sessionIds as string[])[0]
      await db.query(`UPDATE sessions SET starts_at = $2, ends_at = $3 WHERE id = $1`, [id, start, end])
      return id
    }
    const a = await mk('Private A', '2026-12-04 11:00:00-08', '2026-12-04 12:00:00-08')
    const b = await mk('Booked private', '2026-12-04 09:30:00-08', '2026-12-04 10:30:00-08')
    await as(maya)('bookings.create', { sessionId: a, method: 'cash' })
    await as(zoe)('bookings.create', { sessionId: b, method: 'cash' })
    const err = await as(coach)('sessions.move', { sessionId: a, startTime: '09:15' }).catch((e) => e)
    const clash = (err as { details?: { clash?: { title: string; startsAt: Date; endsAt: Date; timezone: string } } }).details?.clash
    expect(clash?.title).toBe('Booked private')
    expect(new Date(clash!.startsAt).toISOString()).toBe('2026-12-04T17:30:00.000Z')
    expect(new Date(clash!.endsAt).toISOString()).toBe('2026-12-04T18:30:00.000Z')
    expect(clash?.timezone).toBeTruthy()
  })

  it('overlap_empty details carry the first clash', async () => {
    clock(DEC1)
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    const mk = async (title: string, start: string, end: string) => {
      const r = await makeSeries(coach, { kind: 'private', capacity: 1, audience: 'all', methods: ['cash'], priceCents: 9000, startTime: '09:00', title })
      const id = (r.sessionIds as string[])[0]
      await db.query(`UPDATE sessions SET starts_at = $2, ends_at = $3 WHERE id = $1`, [id, start, end])
      return id
    }
    const a = await mk('Private A', '2026-12-04 11:00:00-08', '2026-12-04 12:00:00-08')
    await mk('Empty private', '2026-12-04 09:30:00-08', '2026-12-04 10:30:00-08')
    const err = await as(coach)('sessions.move', { sessionId: a, startTime: '09:15' }).catch((e) => e)
    expect((err as { details?: { reason?: string } }).details?.reason).toBe('overlap_empty')
    const clash = (err as { details?: { clash?: { title: string } | null } }).details?.clash
    expect(clash?.title).toBe('Empty private')
  })
})
