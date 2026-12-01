import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'
import { MESSAGE_COPY } from '@/lib/format'

export async function isBlocked(db: Db, providerId: string, userId: string): Promise<boolean> {
  return Boolean(await maybeOne(db, `SELECT 1 FROM provider_blocks WHERE provider_id = $1 AND user_id = $2`, [providerId, userId]))
}

export async function requireNotBlocked(db: Db, providerId: string, userId: string): Promise<void> {
  if (!(await isBlocked(db, providerId, userId))) return
  const coach = await maybeOne<{ name: string }>(db,
    `SELECT u.display_name AS name FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1`, [providerId])
  throw fail.forbidden(MESSAGE_COPY.blocked.replace('{coach}', coach?.name ?? ''))
}

export async function block(db: Db, providerId: string, userId: string): Promise<void> {
  await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [providerId, userId])
}

export async function unblock(db: Db, providerId: string, userId: string): Promise<void> {
  await db.query(`DELETE FROM provider_blocks WHERE provider_id = $1 AND user_id = $2`, [providerId, userId])
}
