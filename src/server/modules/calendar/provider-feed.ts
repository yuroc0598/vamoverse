import { createHash } from 'crypto'
import { appUrl } from '../../config'
import { maybeOne, tx, type Db } from '../../db'
import { fail } from '../../errors'
import { limitFeedRequest } from './feed'

export const feedProviders = ['google', 'outlook'] as const
export type FeedProvider = typeof feedProviders[number]
type FeedState = 'disconnected' | 'link_ready' | 'subscribed'
type ReadyState = Exclude<FeedState, 'disconnected'>

const readyState = (firstServedAt: Date | null): ReadyState => firstServedAt ? 'subscribed' : 'link_ready'

export async function providerFeedStatus(db: Db, userId: string): Promise<{ feeds: { provider: FeedProvider; state: FeedState }[] }> {
  const rows = await db.query<{ provider: FeedProvider; firstServedAt: Date | null }>(
    `SELECT f.provider, f.first_served_at AS "firstServedAt"
     FROM calendar_provider_feeds f JOIN users u ON u.id = f.user_id
     WHERE f.user_id = $1 AND u.deleted_at IS NULL`, [userId])
  return { feeds: feedProviders.map((provider) => {
    const row = rows.find((row) => row.provider === provider)
    return { provider, state: row ? readyState(row.firstServedAt) : 'disconnected' }
  }) }
}

export async function connectProviderFeed(userId: string, provider: FeedProvider): Promise<{ provider: FeedProvider; state: ReadyState; httpsUrl: string }> {
  const origin = new URL(appUrl())
  if (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && process.env.NODE_ENV !== 'production' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname))) throw fail.unavailable('Calendar links are unavailable.')
  if (origin.username || origin.password) throw fail.unavailable('Calendar links are unavailable.')
  return tx(async (t) => {
    const owner = await maybeOne(t, `SELECT 1 FROM users WHERE id = $1 AND deleted_at IS NULL FOR SHARE`, [userId])
    if (!owner) throw fail.unauthorized()
    // Return the same link on retries and serialize with Disconnect on this row.
    const row = (await t.query<{ token: string; firstServedAt: Date | null }>(
      `INSERT INTO calendar_provider_feeds (user_id, provider) VALUES ($1, $2)
       ON CONFLICT (user_id, provider) DO UPDATE SET provider = EXCLUDED.provider
       RETURNING token, first_served_at AS "firstServedAt"`, [userId, provider]))[0]
    const httpsUrl = new URL(`/api/calendar/provider/${row.token}.ics`, origin).toString()
    return { provider, state: readyState(row.firstServedAt), httpsUrl }
  })
}

export async function disconnectProviderFeed(db: Db, userId: string, provider: FeedProvider): Promise<{ provider: FeedProvider; state: 'disconnected' }> {
  await db.query(`DELETE FROM calendar_provider_feeds WHERE user_id = $1 AND provider = $2`, [userId, provider])
  return { provider, state: 'disconnected' }
}

export async function resolveProviderFeedRequest(db: Db, filename: string, ip: string | null) {
  const hash = filename.length === 68 && /^[0-9a-f]{64}\.ics$/.test(filename)
    ? createHash('sha256').update(filename.slice(0, 64), 'hex').digest()
    : null
  const row = hash ? await maybeOne<{ userId: string }>(db,
    `SELECT f.user_id AS "userId"
     FROM calendar_provider_feeds f JOIN users u ON u.id = f.user_id
     WHERE f.token_hash = $1 AND u.deleted_at IS NULL`, [hash]) : null
  const resolved = await limitFeedRequest(db, row?.userId ?? null, ip)
  if (resolved.status !== 'ok') return resolved
  return { ...resolved, hash: hash! }
}

export async function markProviderFeedServed(db: Db, hash: Buffer, userId: string): Promise<boolean> {
  const rows = await db.query(
    `UPDATE calendar_provider_feeds f SET first_served_at = COALESCE(f.first_served_at, clock_timestamp())
     FROM users u WHERE f.token_hash = $1 AND f.user_id = $2 AND u.id = f.user_id AND u.deleted_at IS NULL
     RETURNING 1`, [hash, userId])
  return rows.length > 0
}
