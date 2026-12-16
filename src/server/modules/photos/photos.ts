import sharp from 'sharp'
import { maybeOne, tx, type Db } from '../../db'
import { fail } from '../../errors'
import { newId } from '../../ids'
import type { Actor } from '../users/accounts'
import { requireManagedPlayer } from '../users/players'
import { PHOTO_COPY } from '@/lib/format'

const PHOTO_PATH = '/api/photos/'
const MAX_BYTES = 10 * 1024 * 1024
const MAX_PIXELS = 50_000_000
const FORMATS = new Set(['jpeg', 'png', 'webp', 'heif'])
const ID = /^pho_[0-9a-f]{32}$/

async function processPhoto(image: string): Promise<Buffer> {
  const raw = image.replace(/^data:image\/[a-z+.-]+;base64,/i, '').replace(/\s/g, '')
  if (!raw || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) throw fail.badRequest(PHOTO_COPY.notImage, { reason: 'not_image', field: 'image' })
  const input = Buffer.from(raw, 'base64')
  if (input.length > MAX_BYTES) throw fail.badRequest(PHOTO_COPY.tooBig, { reason: 'photo_too_big', field: 'image' })
  const format = await sharp(input, { limitInputPixels: MAX_PIXELS }).metadata().then((m) => m.format, () => null)
  if (!format || !FORMATS.has(format)) throw fail.badRequest(PHOTO_COPY.notImage, { reason: 'not_image', field: 'image' })
  return sharp(input, { limitInputPixels: MAX_PIXELS }).rotate().resize(512, 512, { fit: 'cover' }).jpeg({ quality: 82, mozjpeg: true }).toBuffer()
    .catch(() => { throw fail.badRequest(PHOTO_COPY.notImage, { reason: 'not_image', field: 'image' }) })
}

async function target(db: Db, actor: Actor, playerId: string | undefined): Promise<{ table: 'users' | 'players'; id: string; playerId: string | null }> {
  if (!playerId || playerId === actor.playerId) return { table: 'users', id: actor.userId, playerId: null }
  const player = await requireManagedPlayer(db, actor, playerId)
  if (player.guardianUserId !== actor.userId) throw fail.notFound('Player')
  return { table: 'players', id: player.id, playerId: player.id }
}

const idOf = (url: string | null) => (url?.startsWith(PHOTO_PATH) ? url.slice(PHOTO_PATH.length) : null)

async function swap(db: Db, actor: Actor, playerId: string | undefined, bytes: Buffer | null): Promise<string | null> {
  const where = await target(db, actor, playerId)
  return tx(async (t) => {
    const row = await maybeOne<{ url: string | null }>(t,
      `SELECT avatar_url AS url FROM ${where.table} WHERE id = $1 ${where.table === 'players' ? 'AND removed_at IS NULL' : ''} FOR UPDATE`, [where.id])
    if (!row) throw fail.notFound('Player')
    const old = row.url
    let url: string | null = null
    if (bytes) {
      const id = newId('pho')
      await t.query(`INSERT INTO photos (id, user_id, player_id, content_type, bytes) VALUES ($1, $2, $3, 'image/jpeg', $4)`, [id, actor.userId, where.playerId, bytes])
      url = `${PHOTO_PATH}${id}`
    }
    await t.query(`UPDATE ${where.table} SET avatar_url = $2 WHERE id = $1`, [where.id, url])
    const oldId = idOf(old)
    if (oldId) await t.query(`DELETE FROM photos WHERE id = $1 AND user_id = $2`, [oldId, actor.userId])
    return url
  })
}

export async function setPhoto(db: Db, actor: Actor, playerId: string | undefined, image: string): Promise<{ photoUrl: string }> {
  const bytes = await processPhoto(image)
  return { photoUrl: (await swap(db, actor, playerId, bytes))! }
}

export async function removePhoto(db: Db, actor: Actor, playerId: string | undefined): Promise<{ photoUrl: null }> {
  await swap(db, actor, playerId, null)
  return { photoUrl: null }
}

export interface PhotoFile { bytes: Buffer; contentType: string; protectedKid: boolean }

export async function getPhoto(db: Db, id: string, viewer: Actor | null): Promise<PhotoFile | null> {
  if (!ID.test(id)) return null
  const row = await maybeOne<{ bytes: Buffer; contentType: string; owner: string; playerId: string | null; guardian: string | null; removed: boolean; current: boolean; coached: boolean }>(db,
    `SELECT ph.bytes, ph.content_type AS "contentType", ph.user_id AS owner, ph.player_id AS "playerId", p.guardian_user_id AS guardian,
       (p.removed_at IS NOT NULL) AS removed, (p.avatar_url = $2) AS current,
       ($3::text IS NOT NULL AND EXISTS (SELECT 1 FROM clients c WHERE c.provider_id = $3 AND c.player_id = ph.player_id AND c.status = 'active')) AS coached
     FROM photos ph LEFT JOIN players p ON p.id = ph.player_id WHERE ph.id = $1`, [id, `${PHOTO_PATH}${id}`, viewer?.providerId ?? null])
  if (!row) return null
  if (!row.playerId) return { bytes: row.bytes, contentType: row.contentType, protectedKid: false }
  if (!viewer || viewer.resettingPassword || row.removed || !row.current) return null
  if (viewer.providerId && await maybeOne(db, `SELECT 1 FROM provider_blocks WHERE provider_id = $1 AND user_id = ANY($2::text[])`,
    [viewer.providerId, [row.owner, row.guardian].filter((x): x is string => !!x)])) return null
  const allowed = row.owner === viewer.userId || row.guardian === viewer.userId || row.coached
  return allowed ? { bytes: row.bytes, contentType: row.contentType, protectedKid: true } : null
}
