import { maybeOne, type Db } from '../../db'
import { businessNow } from '../../business-clock'

export const FIRST_JOIN_MIGRATION = '0070_chat_first_join.sql'

type Kind = 'offering' | 'event' | 'group'

async function decide(db: Db, userId: string, providerId: string, kind: Kind, sourceId: string, child: boolean): Promise<void> {
  const coach = (await maybeOne<{ userId: string }>(db, `SELECT user_id AS "userId" FROM providers WHERE id = $1`, [providerId]))?.userId
  if (!coach) return
  const [first, second] = coach < userId ? [coach, userId] : [userId, coach]
  const locked = await maybeOne<{ ok: boolean }>(db, `SELECT pg_try_advisory_xact_lock_shared(hashtext($1), hashtext($2)) AS ok`, [`connection-block:${first}`, second])
  if (!locked?.ok) return
  if (await maybeOne(db, `SELECT 1 FROM provider_blocks WHERE provider_id = $1 AND user_id = $2`, [providerId, userId])) return
  const preference = child ? null : await maybeOne<{ on: boolean; adult: boolean }>(db,
    `SELECT show_name_in_new_groups AS "on", (adult_confirmed_at IS NOT NULL AND onboarded_at IS NOT NULL AND deleted_at IS NULL) AS adult
     FROM users WHERE id = $1 FOR SHARE`, [userId])
  const show = Boolean(preference?.on && preference.adult)
  await db.query(`INSERT INTO chat_first_join (user_id, kind, source_id, show_name) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`, [userId, kind, sourceId, show])
}

const NO_PAST_MEMBERSHIP = (kind: Kind, source: string, user: string) =>
  `NOT EXISTS (SELECT 1 FROM conversation_members pm JOIN conversations pc ON pc.id = pm.conversation_id
     WHERE pc.${kind === 'offering' ? 'offering_id' : kind === 'event' ? 'event_id' : 'group_id'} = ${source} AND pc.kind = '${kind}' AND pm.user_id = ${user})`

const ENTITLED_BEFORE = ['confirmed', 'attended']

export async function recordBookingFirstJoin(db: Db, bookingId: string, from: string | null, now = businessNow()): Promise<void> {
  if (from !== null && ENTITLED_BEFORE.includes(from)) return
  const row = await maybeOne<{ userId: string; providerId: string; offeringId: string; child: boolean }>(db,
    `SELECT b.booked_by_user_id AS "userId", b.provider_id AS "providerId", b.offering_id AS "offeringId", p.guardian_user_id IS NOT NULL AS child
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id JOIN players p ON p.id = b.player_id
     WHERE b.id = $1 AND b.status = 'confirmed' AND o.kind IN ('group', 'semi_private')
       AND (EXISTS (SELECT 1 FROM clients cl WHERE cl.player_id = b.player_id AND cl.provider_id = b.provider_id AND cl.status = 'active')
         OR (s.status = 'scheduled' AND s.starts_at > $2::timestamptz))
       AND NOT EXISTS (SELECT 1 FROM bookings o2 WHERE o2.booked_by_user_id = b.booked_by_user_id AND o2.offering_id = b.offering_id AND o2.id <> b.id
         AND (o2.created_at < b.created_at OR (o2.created_at = b.created_at AND o2.player_id IS DISTINCT FROM b.player_id)))
       AND ${NO_PAST_MEMBERSHIP('offering', 'b.offering_id', 'b.booked_by_user_id')}`, [bookingId, now])
  if (row) await decide(db, row.userId, row.providerId, 'offering', row.offeringId, row.child)
}

export async function recordRegistrationFirstJoin(db: Db, registrationId: string, from: string | null, now = businessNow()): Promise<void> {
  if (from !== null && ENTITLED_BEFORE.includes(from)) return
  const row = await maybeOne<{ userId: string; providerId: string; eventId: string; child: boolean }>(db,
    `SELECT r.booked_by_user_id AS "userId", e.creator_provider_id AS "providerId", r.event_id AS "eventId", p.guardian_user_id IS NOT NULL AS child
     FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN players p ON p.id = r.player_id
     WHERE r.id = $1 AND r.status = 'confirmed'
       AND (EXISTS (SELECT 1 FROM clients cl WHERE cl.player_id = r.player_id AND cl.provider_id = e.creator_provider_id AND cl.status = 'active')
         OR (e.status = 'published' AND (SELECT max(d.ends_at) FROM event_days d WHERE d.event_id = e.id) > $2::timestamptz) OR e.status = 'cancelled')
       AND NOT EXISTS (SELECT 1 FROM event_registrations r2 WHERE r2.booked_by_user_id = r.booked_by_user_id AND r2.event_id = r.event_id AND r2.id <> r.id
         AND (r2.created_at < r.created_at OR (r2.created_at = r.created_at AND r2.player_id IS DISTINCT FROM r.player_id)))
       AND ${NO_PAST_MEMBERSHIP('event', 'r.event_id', 'r.booked_by_user_id')}`, [registrationId, now])
  if (row) await decide(db, row.userId, row.providerId, 'event', row.eventId, row.child)
}

export async function recordGroupFirstJoin(db: Db, groupId: string, playerIds: string[]): Promise<void> {
  if (!playerIds.length) return
  const epoch = await maybeOne<{ at: Date }>(db, `SELECT applied_at AS at FROM schema_migrations WHERE version = $1`, [FIRST_JOIN_MIGRATION])
  if (!epoch) return
  const rows = await db.query<{ userId: string; providerId: string; child: boolean }>(
    `SELECT DISTINCT COALESCE(p.user_id, p.guardian_user_id) AS "userId", g.provider_id AS "providerId", p.guardian_user_id IS NOT NULL AS child
     FROM student_group_members gm JOIN student_groups g ON g.id = gm.group_id JOIN players p ON p.id = gm.player_id
     WHERE gm.group_id = $1 AND gm.player_id = ANY($2::text[]) AND g.created_at >= $3
       AND EXISTS (SELECT 1 FROM clients cl WHERE cl.player_id = p.id AND cl.provider_id = g.provider_id AND cl.status = 'active')
       AND ${NO_PAST_MEMBERSHIP('group', 'gm.group_id', 'COALESCE(p.user_id, p.guardian_user_id)')}
     ORDER BY 1`, [groupId, playerIds, epoch.at])
  for (const row of rows) await decide(db, row.userId, row.providerId, 'group', groupId, row.child)
}

export async function tombstoneGroupRemoval(db: Db, groupId: string, playerIds: string[]): Promise<void> {
  if (!playerIds.length) return
  await db.query(`SELECT 1 FROM student_group_members WHERE group_id = $1 AND player_id = ANY($2::text[]) ORDER BY player_id FOR UPDATE`, [groupId, playerIds])
  await db.query(
    `INSERT INTO chat_first_join (user_id, kind, source_id, show_name)
     SELECT DISTINCT COALESCE(p.user_id, p.guardian_user_id), 'group', $1, false FROM student_group_members gm JOIN players p ON p.id = gm.player_id
     WHERE gm.group_id = $1 AND gm.player_id = ANY($2::text[]) ON CONFLICT DO NOTHING`, [groupId, playerIds])
}

export async function tombstonePlayerGroups(db: Db, playerId: string): Promise<void> {
  await db.query(`SELECT 1 FROM student_group_members WHERE player_id = $1 ORDER BY group_id FOR UPDATE`, [playerId])
  await db.query(
    `INSERT INTO chat_first_join (user_id, kind, source_id, show_name)
     SELECT DISTINCT COALESCE(p.user_id, p.guardian_user_id), 'group', gm.group_id, false FROM student_group_members gm JOIN players p ON p.id = gm.player_id
     WHERE gm.player_id = $1 ON CONFLICT DO NOTHING`, [playerId])
}
