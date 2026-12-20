import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

describe('thread session time', () => {
  it('per-date session thread carries the session time; other threads carry nulls', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    const { sessionIds } = await makeSeries(coach, {
      title: 'Junior Development', kind: 'group', capacity: 4, priceCents: 0,
      audience: 'juniors', startTime: '18:00', repeatWeekdays: [3, 4],
    })
    const dave = await makeUser('Dave Kim')
    const leo = (await as(dave)('family.addJunior', { displayName: 'Leo', birthDate: '2016-05-01', guardianConsent: true, level: { tier: 'green_ball' } })) as unknown as { id: string }
    await as(dave)('clients.join', { code: await inviteCode(coach) })
    await as(dave)('bookings.create', { sessionId: (sessionIds as string[])[0], playerIds: [leo.id] })
    const [sess] = await db.query<{ startsAt: Date; endsAt: Date; tz: string }>(
      `SELECT s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone AS tz
       FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1`, [(sessionIds as string[])[0]])
    const threads = await as(dave)('messages.threads', {}) as unknown as {
      id: string; sessionId: string | null; sessionStartsAt: Date | null; sessionEndsAt: Date | null; sessionTimezone: string | null; title: string }[]
    const perDate = threads.filter((t) => t.sessionId)
    expect(perDate.length).toBeGreaterThan(0)
    for (const t of perDate) {
      expect(new Date(t.sessionStartsAt!).getTime()).toBe(new Date(sess.startsAt).getTime())
      expect(new Date(t.sessionEndsAt!).getTime()).toBe(new Date(sess.endsAt).getTime())
      expect(t.sessionTimezone).toBe(sess.tz)
    }
    // The date-only title no longer stands alone: exact session bounds ride along.
    for (const t of threads.filter((t) => !t.sessionId)) {
      expect(t.sessionStartsAt).toBeNull()
      expect(t.sessionEndsAt).toBeNull()
      expect(t.sessionTimezone).toBeNull()
    }
  })
})
