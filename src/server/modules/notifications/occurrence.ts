import type { Db } from '../../db'
import { maybeOne } from '../../db'

const HOUR_MS = 3_600_000

const REFERENCES: Record<string, { prefix: string; window: number }> = {
  'reminder.24h': { prefix: 'reminder24h:', window: 24 * HOUR_MS },
  'reminder.2h': { prefix: 'reminder2h:', window: 2 * HOUR_MS },
  'event.starting': { prefix: 'event.starting:', window: 24 * HOUR_MS },
}

export const isTimedKind = (kind: string): boolean => kind in REFERENCES

interface Timed { userId: string; kind: string; dedupeKey: string | null; createdAt: Date }

export async function currentStart(db: Db, n: Timed): Promise<Date | null> {
  const spec = REFERENCES[n.kind]
  if (!spec || !n.dedupeKey || !n.dedupeKey.startsWith(spec.prefix)) return null
  const id = n.dedupeKey.slice(spec.prefix.length).split(':')[0]
  if (!id) return null
  const row = n.kind === 'event.starting'
    ? await maybeOne<{ startsAt: Date }>(db,
      `SELECT d.starts_at AS "startsAt" FROM event_registrations r JOIN events e ON e.id = r.event_id
       JOIN LATERAL (SELECT starts_at FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled' ORDER BY starts_at LIMIT 1) d ON true
       WHERE r.id = $1 AND r.booked_by_user_id = $2 AND r.status = 'confirmed' AND e.status = 'published'`, [id, n.userId])
    : await maybeOne<{ startsAt: Date }>(db,
      `SELECT s.starts_at AS "startsAt" FROM bookings b JOIN sessions s ON s.id = b.session_id
       WHERE b.id = $1 AND b.booked_by_user_id = $2 AND b.status = 'confirmed' AND s.status = 'scheduled'`, [id, n.userId])
  if (!row) return null
  const start = new Date(row.startsAt).getTime()
  const queued = new Date(n.createdAt).getTime()
  return start > queued && start <= queued + spec.window ? new Date(start) : null
}

export function timely(start: Date | null, sendAt: Date): boolean {
  return start !== null && sendAt.getTime() < start.getTime()
}
