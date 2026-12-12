import { ATTENDANCE_COPY } from '@/lib/format'
import { tx, type Db } from '../../db'
import { fail } from '../../errors'
import { businessNow } from '../../business-clock'
import type { EventRow } from '../events/events'
import { addEffects, lockSession, markAttendance, noEffects, type Effects } from './engine'
import { regDaysSql } from '../events/coverage'

export async function everyoneCameToSession(db: Db, providerId: string, sessionId: string): Promise<{ marked: number; effects: Effects }> {
  return tx(async (t) => {
    const session = await lockSession(t, sessionId)
    if (session.providerId !== providerId) throw fail.notFound('Session')
    if (new Date(session.startsAt).getTime() > businessNow().getTime()) throw fail.conflict(ATTENDANCE_COPY.notStarted, { reason: 'not_started' })
    const effects = noEffects()
    const confirmed = await t.query<{ id: string }>(`SELECT id FROM bookings WHERE session_id = $1 AND status = 'confirmed' ORDER BY created_at, id`, [sessionId])
    for (const b of confirmed) addEffects(effects, (await markAttendance(t, providerId, b.id, 'attended')).effects)
    return { marked: confirmed.length, effects }
  })
}

export async function everyoneCameToDay(db: Db, event: EventRow, dayId: string, userId: string): Promise<number> {
  return tx(async (t) => {
    const day = (await t.query<{ startsAt: Date }>(`SELECT starts_at AS "startsAt" FROM event_days WHERE id = $1 AND event_id = $2 AND status = 'scheduled'`, [dayId, event.id]))[0]
    if (!day) throw fail.notFound('Day')
    if (new Date(day.startsAt).getTime() > businessNow().getTime()) throw fail.conflict(ATTENDANCE_COPY.notStarted, { reason: 'not_started' })
    const rows = await t.query<{ id: string }>(
      `INSERT INTO event_attendance (registration_id, event_day_id, status, marked_by_user_id)
       SELECT r.id, $2, 'present', $3 FROM event_registrations r JOIN event_options o ON o.id = r.option_id
       WHERE r.event_id = $1 AND $2 = ANY(${regDaysSql('r', 'o')}) AND r.status = 'confirmed'
       ON CONFLICT (registration_id, event_day_id) DO NOTHING RETURNING registration_id AS id`, [event.id, dayId, userId])
    return rows.length
  })
}
