import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'
import { MESSAGE_COPY } from '@/lib/format'
import { addEffects, cancelBooking, noEffects, type Effects } from '../bookings/engine'
import { removeRegistration } from '../events/registrations'

export async function isBlocked(db: Db, providerId: string, userId: string): Promise<boolean> {
  return Boolean(await maybeOne(db, `SELECT 1 FROM provider_blocks WHERE provider_id = $1 AND user_id = $2`, [providerId, userId]))
}

export async function requireNotBlocked(db: Db, providerId: string, userId: string): Promise<void> {
  if (!(await isBlocked(db, providerId, userId))) return
  const coach = await maybeOne<{ name: string }>(db,
    `SELECT u.display_name AS name FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1`, [providerId])
  throw fail.forbidden(MESSAGE_COPY.blocked.replace('{coach}', coach?.name ?? ''))
}

const FAMILY_SQL = (col: string, player: string) =>
  `(${col} = $2 OR ${player} IN (SELECT id FROM players WHERE user_id = $2 OR guardian_user_id = $2))`

export async function block(t: Db, providerId: string, userId: string): Promise<Effects> {
  await t.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [providerId, userId])
  const effects = noEffects()
  const bookings = await t.query<{ id: string }>(
    `SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id
     WHERE s.provider_id = $1 AND ${FAMILY_SQL('b.booked_by_user_id', 'b.player_id')}
       AND b.status IN ('waitlisted','offered','held','invited','requested') AND s.starts_at > now() ORDER BY s.starts_at`, [providerId, userId])
  for (const b of bookings) addEffects(effects, (await cancelBooking(t, b.id, { byProvider: true })).effects)
  const coach = (await maybeOne<{ userId: string }>(t, `SELECT user_id AS "userId" FROM providers WHERE id = $1`, [providerId]))!.userId
  const regs = await t.query<{ id: string }>(
    `SELECT r.id FROM event_registrations r JOIN events e ON e.id = r.event_id
     WHERE e.creator_provider_id = $1 AND ${FAMILY_SQL('r.booked_by_user_id', 'r.player_id')}
       AND r.status IN ('waitlisted','offered','held') ORDER BY r.created_at`, [providerId, userId])
  for (const r of regs) addEffects(effects, (await removeRegistration(t, r.id, 'full', coach)).effects)
  return effects
}

export async function unblock(db: Db, providerId: string, userId: string): Promise<void> {
  await db.query(`DELETE FROM provider_blocks WHERE provider_id = $1 AND user_id = $2`, [providerId, userId])
}
