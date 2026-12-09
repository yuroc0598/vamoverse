import type { Db } from '../../db'
import { fixtureBusinessNow } from '../../business-clock'

const GONE = `('cancelled','late_cancelled','expired','declined')`

export async function releaseEmptyVirtual(t: Db, providerId: string, sessionId?: string): Promise<number> {
  const released = await t.query<{ offeringId: string }>(
    `UPDATE sessions s SET status = 'cancelled', cancel_reason = 'Open time released', updated_at = now()
     FROM offerings o
     WHERE o.id = s.offering_id AND o.provider_id = $1 AND o.booked_from_availability AND s.status = 'scheduled' AND s.starts_at > COALESCE($3::timestamptz, now())
       AND ($2::text IS NULL OR s.id = $2)
       AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.status NOT IN ${GONE})
     RETURNING s.offering_id AS "offeringId"`, [providerId, sessionId ?? null, fixtureBusinessNow()])
  if (released.length) {
    await t.query(
      `UPDATE offerings o SET status = 'archived'
       WHERE o.id = ANY($1::text[]) AND o.booked_from_availability AND o.status = 'active'
         AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.offering_id = o.id AND s.status = 'scheduled')`, [released.map((r) => r.offeringId)])
  }
  return released.length
}
