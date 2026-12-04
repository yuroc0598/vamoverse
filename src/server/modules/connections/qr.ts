import { maybeOne, tx, type Db } from '../../db'
import { enforceRateLimit } from '../../ratelimit'
import { eitherBlocked, lockBlockPair } from '../clients/blocks'
import type { Actor } from '../users/accounts'
import { connectionStates, enforceConnectionRequestLimit, insertConnectionRequest, type ConnectionState } from './connections'
import { openAdultQr, sealAdultQr } from './qr-code'

const adult = `u.adult_confirmed_at IS NOT NULL AND u.onboarded_at IS NOT NULL AND u.deleted_at IS NULL`
const sharesSelf = `${adult} AND NOT EXISTS (SELECT 1 FROM providers p WHERE p.user_id = u.id)`
const unavailable = { available: false } as const

type Profile = { name: string; photoUrl: string | null }
type Mine = { eligible: false } | { eligible: true; code: string; path: string }
type Preview = typeof unavailable | ({ available: true; state: Exclude<ConnectionState, null> | 'none' } & Profile)
type Submit = typeof unavailable | { state: Exclude<ConnectionState, null> }

export async function mineQr(db: Db, actor: Actor): Promise<Mine> {
  if (!(await maybeOne(db, `SELECT 1 FROM users u WHERE u.id = $1 AND ${sharesSelf}`, [actor.userId]))) return { eligible: false }
  const code = sealAdultQr(actor.userId)
  return code ? { eligible: true, code, path: `/q/${code}` } : { eligible: false }
}

function scannerCanConnect(actor: Actor): boolean {
  return actor.adultConfirmed && actor.onboarded && actor.phoneVerified && actor.next === 'done' && !actor.needsRatingOrTier
}

async function availableTarget(db: Db, viewer: string, target: string): Promise<Profile | null> {
  const profile = await maybeOne<Profile>(db,
    `SELECT u.display_name AS name, u.avatar_url AS "photoUrl" FROM users u
     WHERE u.id = $2 AND ${sharesSelf}
       AND EXISTS (SELECT 1 FROM users u WHERE u.id = $1 AND ${adult} AND u.phone IS NOT NULL AND u.phone_verified_at IS NOT NULL)`,
    [viewer, target])
  return profile && !(await eitherBlocked(db, viewer, target)) ? profile : null
}

async function stateBetween(db: Db, viewer: string, target: string): Promise<ConnectionState> {
  return (await connectionStates(db, viewer, [target])).get(target) ?? null
}

export async function resolveQr(db: Db, actor: Actor, code: unknown): Promise<Preview> {
  await enforceRateLimit(db, `qr.resolve:${actor.userId}`, 60, 60)
  if (!scannerCanConnect(actor)) return unavailable
  const target = openAdultQr(code)
  if (!target || target === actor.userId) return unavailable
  const profile = await availableTarget(db, actor.userId, target)
  if (!profile) return unavailable
  const state = await stateBetween(db, actor.userId, target)
  return { available: true, ...profile, state: state ?? 'none' }
}

export async function connectByQr(actor: Actor, code: unknown): Promise<Submit> {
  if (!scannerCanConnect(actor)) return unavailable
  const target = openAdultQr(code)
  if (!target || target === actor.userId) return unavailable
  return tx(async (t) => {
    await lockBlockPair(t, actor.userId, target)
    await t.query(`SELECT id FROM users WHERE id IN ($1, $2) ORDER BY id FOR NO KEY UPDATE`, [actor.userId, target])
    if (!(await availableTarget(t, actor.userId, target))) return unavailable
    const state = await stateBetween(t, actor.userId, target)
    if (state) return { state }
    await enforceConnectionRequestLimit(t, actor.userId)
    const id = await insertConnectionRequest(t, actor, target, null)
    if (id) return { state: 'sent' }
    const current = await stateBetween(t, actor.userId, target)
    return current ? { state: current } : unavailable
  })
}
