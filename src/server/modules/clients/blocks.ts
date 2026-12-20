import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'
import { businessNow } from '../../business-clock'
import { MESSAGE_COPY } from '@/lib/format'
import { addEffects, cancelBooking, noEffects, type Effects } from '../bookings/engine'
import { removeRegistration } from '../events/registrations'
import { submitBlockReviews } from './block-reviews'

export async function isBlocked(db: Db, providerId: string, userId: string): Promise<boolean> {
  return Boolean(await maybeOne(db, `SELECT 1 FROM provider_blocks WHERE provider_id = $1 AND user_id = $2`, [providerId, userId]))
}

export async function requireNotBlocked(db: Db, providerId: string, userId: string): Promise<void> {
  if (!(await isBlocked(db, providerId, userId))) return
  // Neutrality sweep: identical neutral refusal for every block kind. The
  // coach-naming copy is retired from refusals (banner case included).
  throw fail.forbidden(MESSAGE_COPY.pairBlocked, { reason: 'blocked_pair' })
}

const FAMILY_SQL = (col: string, player: string) =>
  `(${col} = $2 OR ${player} IN (SELECT id FROM players WHERE user_id = $2 OR guardian_user_id = $2))`

export async function lockBlockPair(t: Db, a: string, b: string): Promise<void> {
  const [first, second] = a < b ? [a, b] : [b, a]
  await t.query(`SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`, [`connection-block:${first}`, second])
}

export async function block(t: Db, providerId: string, userId: string): Promise<Effects> {
  const coach = (await maybeOne<{ userId: string }>(t, `SELECT user_id AS "userId" FROM providers WHERE id = $1`, [providerId]))!.userId
  await lockBlockPair(t, coach, userId)
  await t.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [providerId, userId])
  await submitBlockReviews(t, coach, userId)
  const effects = noEffects()
  const bookings = await t.query<{ id: string }>(
    `SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id
     WHERE s.provider_id = $1 AND ${FAMILY_SQL('b.booked_by_user_id', 'b.player_id')}
       AND b.status IN ('waitlisted','offered','held','invited','requested') AND s.starts_at > $3::timestamptz ORDER BY s.starts_at, b.id`, [providerId, userId, businessNow()])
  for (const b of bookings) addEffects(effects, (await cancelBooking(t, b.id, { byProvider: true })).effects)
  const regs = await t.query<{ id: string }>(
    `SELECT r.id FROM event_registrations r JOIN events e ON e.id = r.event_id
     WHERE e.creator_provider_id = $1 AND ${FAMILY_SQL('r.booked_by_user_id', 'r.player_id')}
       AND r.status IN ('waitlisted','offered','held') ORDER BY r.created_at, r.id`, [providerId, userId])
  for (const r of regs) addEffects(effects, (await removeRegistration(t, r.id, 'full', coach)).effects)
  return effects
}

export async function requireCanReach(db: Db, providerId: string, userId: string): Promise<void> {
  await requireNotBlocked(db, providerId, userId)
  const row = await maybeOne<{ y: number }>(db,
    `SELECT 1 AS y FROM providers pr JOIN user_blocks ub ON (ub.blocker_user_id = pr.user_id AND ub.blocked_user_id = $2) OR (ub.blocker_user_id = $2 AND ub.blocked_user_id = pr.user_id)
     WHERE pr.id = $1 LIMIT 1`, [providerId, userId])
  if (row) throw fail.forbidden(MESSAGE_COPY.pairBlocked, { reason: 'blocked_pair' })
}

export async function eitherBlocked(db: Db, a: string, b: string): Promise<boolean> {
  return Boolean(await maybeOne(db,
    `SELECT 1 FROM user_blocks WHERE (blocker_user_id = $1 AND blocked_user_id = $2) OR (blocker_user_id = $2 AND blocked_user_id = $1)
     UNION ALL
     SELECT 1 FROM provider_blocks pb JOIN providers pr ON pr.id = pb.provider_id WHERE (pr.user_id = $1 AND pb.user_id = $2) OR (pr.user_id = $2 AND pb.user_id = $1)
     LIMIT 1`, [a, b]))
}

// Report v3 pairwise gate: refuses interaction between two users blocked in
// EITHER direction. Neutral on purpose — the message never names a side and
// never mentions a report (the reported side must not learn one exists).
export async function requirePairNotBlocked(db: Db, a: string, b: string): Promise<void> {
  if (a !== b && (await eitherBlocked(db, a, b))) {
    throw fail.forbidden(MESSAGE_COPY.pairBlocked, { reason: 'blocked_pair' })
  }
}

// Build 72 (9): booking-path refusal naming the OTHER party (the coach for
// family callers, the family for provider callers) — byte-identical to the
// client PairBlock toast. Same blocked_pair status/shape; neutral (one kind
// for block/report, no who-blocked-whom signal: the named party is already
// visible to the caller in that flow).
export async function requirePairBookable(db: Db, a: string, b: string, otherName: string): Promise<void> {
  if (a !== b && (await eitherBlocked(db, a, b))) {
    throw fail.forbidden(MESSAGE_COPY.cantBook.replace('{name}', otherName), { reason: 'blocked_pair' })
  }
}

export async function providerDisplayName(db: Db, providerId: string): Promise<string> {
  const [r] = await db.query<{ name: string }>(
    `SELECT u.display_name AS name FROM users u JOIN providers p ON p.user_id = u.id WHERE p.id = $1`, [providerId])
  return r?.name ?? 'your coach'
}

// CTO rule 3 (16f-7): the coach-side invite paths (bookings.invite,
// events.inviteToOption) refuse REPORT pairs with the neutral blocked_pair,
// while plain blocks keep requireCanReach's existing named copy. Gates on the
// report table joined to the pair block row, so Unblock (which deletes only
// the block row and keeps the report) restores invites.
export async function requireReportPairNotBlocked(db: Db, a: string, b: string): Promise<void> {
  if (a === b) return
  const row = await maybeOne(db,
    `SELECT 1 FROM message_reports r
     WHERE ((r.reporter_user_id = $1 AND r.reported_user_id = $2) OR (r.reporter_user_id = $2 AND r.reported_user_id = $1))
       AND (EXISTS (SELECT 1 FROM user_blocks ub
         WHERE (ub.blocker_user_id = $1 AND ub.blocked_user_id = $2) OR (ub.blocker_user_id = $2 AND ub.blocked_user_id = $1))
         OR EXISTS (SELECT 1 FROM provider_blocks pb JOIN providers pr ON pr.id = pb.provider_id
           WHERE (pr.user_id = $1 AND pb.user_id = $2) OR (pr.user_id = $2 AND pb.user_id = $1)))`,
    [a, b])
  if (row) throw fail.forbidden(MESSAGE_COPY.pairBlocked, { reason: 'blocked_pair' })
}

export async function providerUserId(db: Db, providerId: string): Promise<string> {
  const [row] = await db.query<{ userId: string }>(`SELECT user_id AS "userId" FROM providers WHERE id = $1`, [providerId])
  if (!row) throw fail.notFound('Coach')
  return row.userId
}

export type PairBlockState = 'none' | 'byMe' | 'byThem'

// Page-read pair state. Derives ONLY from the blocks tables (never from
// message_reports), so it is report-blind: a v3 report-block and a plain
// block write byte-identical rows. Intentionally flag-independent — plain
// blocks exist with the flag off too. Mutual rows report 'byMe' (the
// viewer's own action first).
export async function pairBlockState(db: Db, viewer: string, other: string): Promise<PairBlockState> {
  if (viewer === other) return 'none'
  const [row] = await db.query<{ mine: boolean; theirs: boolean }>(
    `SELECT
       EXISTS (SELECT 1 FROM user_blocks WHERE blocker_user_id = $1 AND blocked_user_id = $2) OR
       EXISTS (SELECT 1 FROM provider_blocks pb JOIN providers pr ON pr.id = pb.provider_id
              WHERE pr.user_id = $1 AND pb.user_id = $2) AS mine,
       EXISTS (SELECT 1 FROM user_blocks WHERE blocker_user_id = $2 AND blocked_user_id = $1) OR
       EXISTS (SELECT 1 FROM provider_blocks pb JOIN providers pr ON pr.id = pb.provider_id
              WHERE pr.user_id = $2 AND pb.user_id = $1) AS theirs`, [viewer, other])
  if (!row) return 'none'
  return row.mine ? 'byMe' : row.theirs ? 'byThem' : 'none'
}

export async function blockUser(t: Db, blocker: string, blocked: string): Promise<void> {
  await lockBlockPair(t, blocker, blocked)
  await t.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [blocker, blocked])
  await submitBlockReviews(t, blocker, blocked)
}

export async function unblockUser(db: Db, blocker: string, blocked: string): Promise<void> {
  // CTO BLOCKER: unblock is not resolve — the payment-review hold persists.
  await db.query(`DELETE FROM user_blocks WHERE blocker_user_id = $1 AND blocked_user_id = $2`, [blocker, blocked])
}

export async function unblock(db: Db, providerId: string, userId: string): Promise<void> {
  // CTO BLOCKER: unblock is not resolve — the payment-review hold persists.
  await db.query(`DELETE FROM provider_blocks WHERE provider_id = $1 AND user_id = $2`, [providerId, userId])
}
