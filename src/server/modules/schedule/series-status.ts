import { COACH_CALENDAR_COPY } from '@/lib/calendar-format'
import { nameList, SERIES_STATUS_COPY } from '@/lib/format'
import type { Db } from '../../db'
import { businessNow } from '../../business-clock'
import { OPEN_SQL } from '../bookings/status'

const fill = (text: string, values: Record<string, string | number>) => Object.entries(values).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), text)

interface StudentCount { offeringId: string; name: string; total: number; confirmed: number }

function studentText(s: StudentCount, repeating: boolean): string {
  if (!s.confirmed) return fill(SERIES_STATUS_COPY.notConfirmed, { name: s.name })
  if (s.confirmed < s.total) return fill(SERIES_STATUS_COPY.someConfirmed, { name: s.name, confirmed: s.confirmed, total: s.total })
  return repeating ? fill(SERIES_STATUS_COPY.allConfirmed, { name: s.name, total: s.total }) : fill(SERIES_STATUS_COPY.booked, { name: s.name })
}

export async function seriesStatuses(db: Db, offeringIds: string[]): Promise<Map<string, string>> {
  if (!offeringIds.length) return new Map()
  const rows = await db.query<StudentCount & { repeating: boolean }>(
    `SELECT s.offering_id AS "offeringId", b.player_name AS name, count(*)::int AS total,
       count(*) FILTER (WHERE b.status IN ('confirmed','attended'))::int AS confirmed, bool_or(o.repeat_weekdays IS NOT NULL) AS repeating
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id
     WHERE s.offering_id = ANY($1) AND o.visibility = 'invite' AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz
       AND b.status IN ('held','invited','confirmed','offered')
     GROUP BY s.offering_id, b.player_name ORDER BY s.offering_id, min(b.created_at), min(b.id)`, [offeringIds, businessNow()])
  const out = new Map<string, string[]>()
  for (const r of rows) out.set(r.offeringId, [...(out.get(r.offeringId) ?? []), studentText(r, r.repeating)])
  return new Map([...out].map(([id, parts]) => [id, parts.join(', ')]))
}

export async function inviteText(db: Db, where: { offeringId?: string; sessionId?: string }): Promise<string | null> {
  const names = (await db.query<{ name: string }>(
    `SELECT u.display_name AS name FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN users u ON u.id = b.booked_by_user_id
     WHERE b.status = 'invited' AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz AND ${where.sessionId ? 's.id = $1' : 's.offering_id = $1'}
     GROUP BY u.id, u.display_name ORDER BY min(b.created_at)`, [where.sessionId ?? where.offeringId, businessNow()])).map((r) => r.name)
  return names.length ? fill(SERIES_STATUS_COPY.invited, { who: nameList(names) }) : null
}

export async function sessionWho(db: Db, sessionIds: string[]): Promise<Map<string, string>> {
  if (!sessionIds.length) return new Map()
  const rows = await db.query<{ sessionId: string; text: string }>(
    `SELECT b.session_id AS "sessionId", string_agg(b.player_name || CASE WHEN b.status = 'invited' THEN ' · ' || $2 ELSE '' END, ', ' ORDER BY b.created_at, b.id) AS text
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id
     WHERE b.session_id = ANY($1) AND o.visibility = 'invite' AND b.status IN ('held','invited','confirmed','offered','attended') GROUP BY b.session_id`, [sessionIds, COACH_CALENDAR_COPY.invitedWho])
  const out = new Map(rows.map((r) => [r.sessionId, r.text]))
  const gone = await db.query<{ sessionId: string; names: string }>(
    `SELECT b.session_id AS "sessionId", string_agg(DISTINCT split_part(b.player_name, ' ', 1), ', ' ORDER BY split_part(b.player_name, ' ', 1)) AS names
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id
     WHERE b.session_id = ANY($1) AND o.visibility = 'invite' AND s.status = 'scheduled' AND b.status IN ('cancelled','late_cancelled','declined') GROUP BY b.session_id`, [sessionIds])
  for (const g of gone) if (!out.has(g.sessionId)) out.set(g.sessionId, COACH_CALENDAR_COPY.cancelledBy.replace('{name}', g.names))
  return out
}

export async function emptyInviteDates(db: Db, offeringId: string): Promise<string[]> {
  return (await db.query<{ id: string }>(
    `SELECT s.id FROM sessions s JOIN offerings o ON o.id = s.offering_id
     WHERE s.offering_id = $1 AND o.visibility = 'invite' AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz
       AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.status IN ${OPEN_SQL})`, [offeringId, businessNow()])).map((r) => r.id)
}
