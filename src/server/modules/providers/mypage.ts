import { maybeOne, updateRow, type Db } from '../../db'
import { fail } from '../../errors'
import { businessNow } from '../../business-clock'
import { SESSION_SELECT, type SessionView } from '../schedule/sessions'

export interface MyPageVisibility {
  showCredentials: boolean
  showUpcoming: boolean
}

export interface MyPageUpcomingSession extends SessionView {
  hidden: boolean
}

export async function getMyPageVisibility(db: Db, providerId: string): Promise<MyPageVisibility & { hiddenSessionIds: string[]; hiddenEventIds: string[]; hiddenOfferingIds: string[] }> {
  const row = await maybeOne<MyPageVisibility>(db,
    `SELECT show_credentials AS "showCredentials", show_upcoming AS "showUpcoming" FROM providers WHERE id = $1`, [providerId])
  if (!row) throw fail.notFound('Coach')
  const hidden = await db.query<{ sessionId: string }>(
    `SELECT session_id AS "sessionId" FROM my_page_hidden_sessions WHERE provider_id = $1 ORDER BY hidden_at`, [providerId])
  const hiddenEvents = await db.query<{ eventId: string }>(
    `SELECT event_id AS "eventId" FROM my_page_hidden_events WHERE provider_id = $1 ORDER BY hidden_at`, [providerId])
  const hiddenOfferings = await db.query<{ offeringId: string }>(
    `SELECT offering_id AS "offeringId" FROM my_page_hidden_offerings WHERE provider_id = $1 ORDER BY hidden_at`, [providerId])
  return { ...row, hiddenSessionIds: hidden.map((h) => h.sessionId), hiddenEventIds: hiddenEvents.map((h) => h.eventId), hiddenOfferingIds: hiddenOfferings.map((h) => h.offeringId) }
}

export async function updateMyPageVisibility(db: Db, providerId: string, input: Partial<MyPageVisibility>): Promise<MyPageVisibility> {
  const exists = await maybeOne<{ id: string }>(db, `SELECT id FROM providers WHERE id = $1`, [providerId])
  if (!exists) throw fail.notFound('Coach')
  await updateRow(db, 'providers', providerId, {
    show_credentials: input.showCredentials,
    show_upcoming: input.showUpcoming,
  })
  const row = (await maybeOne<MyPageVisibility>(db,
    `SELECT show_credentials AS "showCredentials", show_upcoming AS "showUpcoming" FROM providers WHERE id = $1`, [providerId]))!
  return row
}

async function requireOwnSession(db: Db, providerId: string, sessionId: string): Promise<void> {
  const row = await maybeOne<{ id: string }>(db, `SELECT id FROM sessions WHERE id = $1 AND provider_id = $2`, [sessionId, providerId])
  if (!row) throw fail.notFound('Session')
}

export async function hideMyPageSession(db: Db, providerId: string, sessionId: string): Promise<{ hidden: true }> {
  await requireOwnSession(db, providerId, sessionId)
  await db.query(
    `INSERT INTO my_page_hidden_sessions (provider_id, session_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [providerId, sessionId])
  return { hidden: true as const }
}

export async function unhideMyPageSession(db: Db, providerId: string, sessionId: string): Promise<{ hidden: false }> {
  await requireOwnSession(db, providerId, sessionId)
  await db.query(`DELETE FROM my_page_hidden_sessions WHERE provider_id = $1 AND session_id = $2`, [providerId, sessionId])
  return { hidden: false as const }
}

export async function listMyPageUpcoming(db: Db, providerId: string): Promise<MyPageUpcomingSession[]> {
  const rows = await db.query<SessionView>(
    `${SESSION_SELECT}
     WHERE s.provider_id = $1 AND s.status = 'scheduled' AND o.status = 'active' AND o.visibility = 'public'
       AND s.starts_at > $2::timestamptz
       AND NOT EXISTS (SELECT 1 FROM my_page_hidden_offerings h WHERE h.provider_id = $1 AND h.offering_id = o.id)
     ORDER BY s.starts_at, s.id`,
    [providerId, businessNow()])
  const hidden = new Set((await db.query<{ sessionId: string }>(
    `SELECT session_id AS "sessionId" FROM my_page_hidden_sessions WHERE provider_id = $1`, [providerId])).map((h) => h.sessionId))
  return rows.map((s) => ({ ...s, hidden: hidden.has(s.id) }))
}

export async function myPagePublicFilter(db: Db, providerId: string): Promise<{ showCredentials: boolean; showUpcoming: boolean; hidden: Set<string>; hiddenEvents: Set<string> }> {
  const prefs = await getMyPageVisibility(db, providerId)
  return { showCredentials: prefs.showCredentials, showUpcoming: prefs.showUpcoming, hidden: new Set(prefs.hiddenSessionIds), hiddenEvents: new Set(prefs.hiddenEventIds) }
}

async function requireOwnEvent(db: Db, providerId: string, eventId: string): Promise<void> {
  const row = await maybeOne<{ id: string }>(db,
    `SELECT e.id FROM events e JOIN event_hosts h ON h.event_id = e.id
     WHERE e.id = $1 AND h.user_id = (SELECT user_id FROM providers WHERE id = $2) AND h.status = 'accepted'`, [eventId, providerId])
  if (!row) throw fail.notFound('Event')
}

async function requireOwnOffering(db: Db, providerId: string, offeringId: string): Promise<void> {
  const row = await maybeOne<{ id: string }>(db, `SELECT id FROM offerings WHERE id = $1 AND provider_id = $2`, [offeringId, providerId])
  if (!row) throw fail.notFound('Offering')
}

export async function hideMyPageOffering(db: Db, providerId: string, offeringId: string): Promise<{ hidden: true }> {
  await requireOwnOffering(db, providerId, offeringId)
  await db.query(
    `INSERT INTO my_page_hidden_offerings (provider_id, offering_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [providerId, offeringId])
  return { hidden: true as const }
}

export async function unhideMyPageOffering(db: Db, providerId: string, offeringId: string): Promise<{ hidden: false }> {
  await requireOwnOffering(db, providerId, offeringId)
  await db.query(`DELETE FROM my_page_hidden_offerings WHERE provider_id = $1 AND offering_id = $2`, [providerId, offeringId])
  return { hidden: false as const }
}

export async function hideMyPageEvent(db: Db, providerId: string, eventId: string): Promise<{ hidden: true }> {
  await requireOwnEvent(db, providerId, eventId)
  await db.query(
    `INSERT INTO my_page_hidden_events (provider_id, event_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [providerId, eventId])
  return { hidden: true as const }
}

export async function unhideMyPageEvent(db: Db, providerId: string, eventId: string): Promise<{ hidden: false }> {
  await requireOwnEvent(db, providerId, eventId)
  await db.query(`DELETE FROM my_page_hidden_events WHERE provider_id = $1 AND event_id = $2`, [providerId, eventId])
  return { hidden: false as const }
}
