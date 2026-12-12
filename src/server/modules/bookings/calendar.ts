import { db } from '../../db'
import { businessNow } from '../../business-clock'
import { SESSION_SELECT, type SessionView } from '../schedule/sessions'
import { bookingUrl } from './links'
import type { Booking } from './engine'

export async function seriesCalendar(booking: Pick<Booking, 'id' | 'offeringId' | 'playerId' | 'status'>): Promise<{ session: SessionView; uid: string; url: string }[]> {
  if (booking.status !== 'confirmed' || !booking.playerId) return []
  const rows = await db.query<{ id: string; sessionId: string }>(
    `SELECT b.id, b.session_id AS "sessionId" FROM bookings b JOIN sessions s ON s.id = b.session_id
     WHERE b.offering_id = $1 AND b.player_id = $2 AND b.status = 'confirmed' AND s.status = 'scheduled' AND s.ends_at > $3::timestamptz ORDER BY s.starts_at, s.created_at, s.id`,
    [booking.offeringId, booking.playerId, businessNow()])
  if (rows.length <= 1) return []
  const sessions = new Map((await db.query<SessionView>(`${SESSION_SELECT} WHERE s.id = ANY($1)`, [rows.map((r) => r.sessionId)])).map((s) => [s.id, s]))
  return rows.map((r) => ({ session: sessions.get(r.sessionId)!, uid: r.id, url: bookingUrl(r.id) }))
}
