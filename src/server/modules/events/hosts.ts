import { maybeOne, type Db } from '../../db'
import { EVENT_COPY } from '@/lib/format'
import { fail } from '../../errors'
import { newId } from '../../ids'
import { enqueue } from '../notifications/outbox'
import { normalizeEmail, normalizePhone } from '../users/accounts'
import type { EventRow } from './events'
import { listHosts, type EventHostView } from './views'
import { eitherBlocked } from '../clients/blocks'

async function notifyInvite(db: Db, event: Pick<EventRow, 'id' | 'title' | 'creatorName'>, userId: string): Promise<void> {
  await enqueue(db, {
    userId, kind: 'event.host_invited', title: `${event.creatorName} invited you to co-host ${event.title}`,
    body: 'Accept to help run sign-ups and the event days.', link: `/events/${event.id}`, dedupeKey: `host_invited:${event.id}:${userId}`,
  })
}

export async function inviteHost(db: Db, event: EventRow, byUserId: string, contact: { email?: string | null; phone?: string | null }): Promise<EventHostView> {
  const email = normalizeEmail(contact.email)
  const phone = normalizePhone(contact.phone)
  if (!email && !phone) throw fail.badRequest('Enter an email or a mobile number.', { reason: 'contact_required' })
  const user = await maybeOne<{ id: string }>(db,
    `SELECT u.id FROM users u
     WHERE ($1::text IS NOT NULL AND lower(u.email) = $1) OR ($2::text IS NOT NULL AND u.phone = $2 AND u.phone_verified_at IS NOT NULL) LIMIT 1`, [email, phone])
  if (user?.id === event.creatorUserId || user?.id === byUserId) throw fail.conflict('You’re already hosting this.', { reason: 'already_host' })
  const existing = await maybeOne<{ sameContact: boolean }>(db,
    `SELECT COALESCE(($3::text IS NOT NULL AND lower(invite_email) = $3) OR ($4::text IS NOT NULL AND invite_phone = $4), false) AS "sameContact"
     FROM event_hosts WHERE event_id = $1 AND status IN ('invited','accepted')
       AND (($2::text IS NOT NULL AND user_id = $2) OR ($3::text IS NOT NULL AND lower(invite_email) = $3) OR ($4::text IS NOT NULL AND invite_phone = $4))
     ORDER BY 1 DESC, id DESC LIMIT 1`,
    [event.id, user?.id ?? null, email, phone])
  if (existing?.sameContact) throw fail.conflict('They’re already invited.', { reason: 'already_host' })
  const id = newId('eho')
  const reach = user && !existing && !(await eitherBlocked(db, byUserId, user.id)) ? user.id : null
  await db.query(
    `INSERT INTO event_hosts (id, event_id, user_id, invite_email, invite_phone, role, status, invited_by_user_id) VALUES ($1, $2, $3, $4, $5, 'cohost', 'invited', $6)`,
    [id, event.id, reach, email, phone, byUserId])
  if (reach) await notifyInvite(db, event, reach)
  return (await listHosts(db, event.id)).find((h) => h.hostId === id)!
}

export async function respondHost(db: Db, event: EventRow, userId: string, accept: boolean): Promise<void> {
  if (accept && !(await maybeOne(db, `SELECT 1 FROM providers WHERE user_id = $1`, [userId]))) throw fail.badRequest(EVENT_COPY.cohostNotCoach, { reason: 'not_a_coach' })
  const rows = await db.query(
    `UPDATE event_hosts SET status = $3, responded_at = now() WHERE event_id = $1 AND user_id = $2 AND status = 'invited' RETURNING id`,
    [event.id, userId, accept ? 'accepted' : 'declined'])
  if (!rows.length) throw fail.notFound('Invite')
  if (accept) {
    const who = await maybeOne<{ name: string }>(db, `SELECT display_name AS name FROM users WHERE id = $1`, [userId])
    await enqueue(db, { userId: event.creatorUserId, kind: 'event.host_accepted', title: `${who?.name ?? 'Your co-host'} is co-hosting ${event.title}`,
      body: 'They can now see sign-ups, take attendance and message everyone.', link: `/events/${event.id}?tab=hosts`, dedupeKey: `host_accepted:${event.id}:${userId}` })
  }
}

export async function removeHost(db: Db, event: EventRow, hostId: string): Promise<void> {
  const [row] = await db.query<{ userId: string | null }>(
    `UPDATE event_hosts SET status = 'removed', responded_at = now() WHERE id = $1 AND event_id = $2 AND role = 'cohost' AND status IN ('invited','accepted')
     RETURNING user_id AS "userId"`, [hostId, event.id])
  if (!row) throw fail.notFound('Co-host')
  if (row.userId) {
    await enqueue(db, { userId: row.userId, kind: 'event.host_removed', title: `You’re no longer co-hosting ${event.title}`,
      body: `${event.creatorName} removed you as a co-host.`, link: '/events', dedupeKey: `host_removed:${hostId}` })
  }
}

export async function leaveEvent(db: Db, event: EventRow, userId: string): Promise<void> {
  const rows = await db.query(`UPDATE event_hosts SET status = 'removed', responded_at = now() WHERE event_id = $1 AND user_id = $2 AND role = 'cohost' AND status = 'accepted' RETURNING id`, [event.id, userId])
  if (!rows.length) throw fail.notFound('Co-host')
}

export async function attachPendingInvites(db: Db, userId: string): Promise<number> {
  const user = await maybeOne<{ email: string | null; phone: string | null }>(db,
    `SELECT lower(email) AS email, CASE WHEN phone_verified_at IS NOT NULL THEN phone END AS phone FROM users WHERE id = $1`, [userId])
  if (!user || (!user.email && !user.phone)) return 0
  const attached = await db.query<{ eventId: string }>(
    `UPDATE event_hosts h SET user_id = $1, invite_email = NULL, invite_phone = NULL
     WHERE h.id IN (SELECT DISTINCT ON (p.event_id) p.id FROM event_hosts p
       WHERE p.user_id IS NULL AND p.status = 'invited'
         AND (($2::text IS NOT NULL AND lower(p.invite_email) = $2) OR ($3::text IS NOT NULL AND p.invite_phone = $3))
         AND NOT EXISTS (SELECT 1 FROM event_hosts o WHERE o.event_id = p.event_id AND o.user_id = $1 AND o.status IN ('invited','accepted'))
         AND NOT EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = $1 AND ub.blocked_user_id = p.invited_by_user_id) OR (ub.blocker_user_id = p.invited_by_user_id AND ub.blocked_user_id = $1))
         AND NOT EXISTS (SELECT 1 FROM provider_blocks pb JOIN providers bp ON bp.id = pb.provider_id
           WHERE (bp.user_id = $1 AND pb.user_id = p.invited_by_user_id) OR (bp.user_id = p.invited_by_user_id AND pb.user_id = $1))
       ORDER BY p.event_id, p.invited_at, p.id)
     RETURNING h.event_id AS "eventId"`, [userId, user.email, user.phone])
  for (const { eventId } of attached) {
    const e = await maybeOne<{ id: string; title: string; creatorName: string }>(db,
      `SELECT e.id, e.title, u.display_name AS "creatorName" FROM events e JOIN providers pr ON pr.id = e.creator_provider_id JOIN users u ON u.id = pr.user_id WHERE e.id = $1`, [eventId])
    if (e) await notifyInvite(db, e, userId)
  }
  return attached.length
}
