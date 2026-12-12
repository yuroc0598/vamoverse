import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'
import { businessNow } from '../../business-clock'
import { enqueue } from '../notifications/outbox'
import { INVITE_TO_COPY } from '@/lib/format'
import { todayIn } from '@/lib/time'

export interface InviteResult { sent: number; skipped: { name: string; reason: string }[] }

type Target = { offeringId: string } | { eventId: string }

function names(list: string[]): string {
  return list.length === 1 ? list[0] : `${list.slice(0, -1).join(', ')}${INVITE_TO_COPY.and}${list[list.length - 1]}`
}

export async function inviteTo(db: Db, providerId: string, playerIds: string[], target: Target): Promise<InviteResult> {
  const coach = (await maybeOne<{ name: string; timezone: string }>(db,
    `SELECT u.display_name AS name, pr.timezone FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1`, [providerId]))!
  const what = 'offeringId' in target
    ? await maybeOne<{ id: string; title: string; link: string | null }>(db,
      `SELECT o.id, o.title, (SELECT '/s/' || s.id FROM sessions s WHERE s.offering_id = o.id AND s.status = 'scheduled' AND s.starts_at > $3::timestamptz ORDER BY s.starts_at LIMIT 1) AS link
       FROM offerings o WHERE o.id = $1 AND o.provider_id = $2 AND o.status = 'active'`, [target.offeringId, providerId, businessNow()])
    : await maybeOne<{ id: string; title: string; link: string | null }>(db,
      `SELECT e.id, e.title, '/e/' || e.id AS link FROM events e WHERE e.id = $1 AND e.creator_provider_id = $2 AND e.status = 'published'`, [target.eventId, providerId])
  if (!what?.link) throw fail.notFound('offeringId' in target ? 'Lesson' : 'Camp')
  const rows = await db.query<{ playerId: string; name: string; contactUserId: string; already: boolean; blocked: boolean }>(
    `SELECT p.id AS "playerId", p.display_name AS name, COALESCE(p.user_id, p.guardian_user_id) AS "contactUserId",
       CASE WHEN $3::text IS NOT NULL THEN EXISTS (SELECT 1 FROM bookings b JOIN sessions s ON s.id = b.session_id
           WHERE b.offering_id = $3 AND b.player_id = p.id AND b.status IN ('confirmed','invited','requested','held') AND s.starts_at > $5::timestamptz)
         ELSE EXISTS (SELECT 1 FROM event_registrations r WHERE r.event_id = $4 AND r.player_id = p.id AND r.status IN ('held','confirmed','waitlisted','offered')) END AS already,
       EXISTS (SELECT 1 FROM provider_blocks bl WHERE bl.provider_id = $1 AND bl.user_id = COALESCE(p.user_id, p.guardian_user_id))
         OR EXISTS (SELECT 1 FROM user_blocks ub JOIN providers bp ON bp.id = $1
           WHERE (ub.blocker_user_id = bp.user_id AND ub.blocked_user_id = COALESCE(p.user_id, p.guardian_user_id))
              OR (ub.blocked_user_id = bp.user_id AND ub.blocker_user_id = COALESCE(p.user_id, p.guardian_user_id))) AS blocked
     FROM clients c JOIN players p ON p.id = c.player_id
     WHERE c.provider_id = $1 AND c.status = 'active' AND p.removed_at IS NULL AND c.player_id = ANY($2::text[]) ORDER BY p.display_name, p.id`,
    [providerId, [...new Set(playerIds)], 'offeringId' in target ? target.offeringId : null, 'eventId' in target ? target.eventId : null, businessNow()])
  if (!rows.length) throw fail.notFound('Student')
  const result: InviteResult = { sent: 0, skipped: [] }
  const families = new Map<string, typeof rows>()
  for (const r of rows) {
    if (r.already) { result.skipped.push({ name: r.name, reason: INVITE_TO_COPY.already }); continue }
    if (r.blocked) continue
    families.set(r.contactUserId, [...(families.get(r.contactUserId) ?? []), r])
  }
  const today = todayIn(coach.timezone)
  for (const [userId, kids] of families) {
    const kidNames = names(kids.map((k) => k.name))
    const link = `${what.link}?players=${kids.map((k) => k.playerId).join(',')}`
    const dedupeKey = `invite:${what.id}:${userId}:${today}`
    if (await maybeOne(db, `SELECT 1 FROM notifications WHERE dedupe_key = $1`, [dedupeKey])) {
      result.skipped.push({ name: kidNames, reason: INVITE_TO_COPY.today })
      continue
    }
    await enqueue(db, {
      userId, kind: 'eventId' in target ? 'invite.event' : 'invite.offering',
      title: INVITE_TO_COPY.title.replace('{coach}', coach.name).replace('{who}', kidNames).replace('{what}', what.title),
      body: INVITE_TO_COPY.body, link, dedupeKey,
    })
    result.sent += 1
  }
  return result
}
