import { z } from 'zod'
import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'
import { newId } from '../../ids'
import { optionalText } from '../../schemas'

export interface Court {
  id: string
  name: string
  address: string | null
  notes: string | null
  bookingUrl: string | null
  bookingNote: string | null
  active: boolean
  latitude: number | null
  longitude: number | null
  placeId: string | null
  sortOrder: number
}

const COURT_COLUMNS = `id, name, address, notes, booking_url AS "bookingUrl", booking_note AS "bookingNote", active, latitude, longitude, place_id AS "placeId", sort_order AS "sortOrder"`

export const courtInput = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1).max(120),
  address: optionalText(200),
  notes: optionalText(500),
  bookingUrl: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v), z.url({ protocol: /^https$/, error: 'Use an https:// link' }).nullish().transform((v) => v || null)),
  bookingNote: optionalText(200),
  active: z.boolean().optional(),
  latitude: z.number().min(-90).max(90).nullish(),
  longitude: z.number().min(-180).max(180).nullish(),
  placeId: optionalText(255),
})

export async function listCourts(db: Db, providerId: string, opts: { activeOnly?: boolean; order?: 'manual' | 'name' } = {}): Promise<Court[]> {
  const order = opts.order === 'manual' ? 'sort_order, name, id' : 'name, id'
  return db.query<Court>(`SELECT ${COURT_COLUMNS} FROM courts WHERE provider_id = $1${opts.activeOnly ? ' AND active' : ''} ORDER BY ${order}`, [providerId])
}

export async function getCourt(db: Db, providerId: string, courtId: string): Promise<Court | null> {
  return maybeOne<Court>(db, `SELECT ${COURT_COLUMNS} FROM courts WHERE id = $1 AND provider_id = $2`, [courtId, providerId])
}

export async function saveCourt(db: Db, providerId: string, input: z.output<typeof courtInput>): Promise<Court> {
  const values = [input.name, input.address, input.notes, input.bookingUrl, input.bookingNote, input.latitude ?? null, input.longitude ?? null, input.placeId ?? null]
  if (input.id) {
    const rows = await db.query<Court>(
      `UPDATE courts SET name = $3, address = $4, notes = $5, booking_url = $6, booking_note = $7, latitude = $8, longitude = $9, place_id = $10${input.active === undefined ? '' : ', active = $11'}
       WHERE id = $1 AND provider_id = $2 RETURNING ${COURT_COLUMNS}`,
      input.active === undefined ? [input.id, providerId, ...values] : [input.id, providerId, ...values, input.active])
    if (!rows[0]) throw fail.notFound('Court')
    return rows[0]
  }
  const rows = await db.query<Court>(
    `INSERT INTO courts (id, provider_id, name, address, notes, booking_url, booking_note, latitude, longitude, place_id, sort_order${input.active === undefined ? '' : ', active'})
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM courts WHERE provider_id = $2)${input.active === undefined ? '' : ', $11'}) RETURNING ${COURT_COLUMNS}`,
    input.active === undefined
      ? [newId('crt'), providerId, ...values]
      : [newId('crt'), providerId, ...values, input.active])
  return rows[0]
}

export const courtsReorderInput = z.object({
  courtIds: z.array(z.string()).min(1).max(200),
})

export async function reorderCourts(db: Db, providerId: string, courtIds: string[]): Promise<Court[]> {
  const owned = await db.query<{ id: string }>(`SELECT id FROM courts WHERE provider_id = $1`, [providerId])
  const ownedIds = new Set(owned.map((r) => r.id))
  if (courtIds.length !== ownedIds.size || courtIds.some((id) => !ownedIds.has(id)) || new Set(courtIds).size !== courtIds.length) {
    throw fail.badRequest('Send every home court once, in the new order.', { reason: 'courts_reorder_mismatch' })
  }
  await db.query(
    `UPDATE courts AS c SET sort_order = v.ord FROM (SELECT id, ord FROM unnest($2::text[]) WITH ORDINALITY AS u(id, ord)) AS v WHERE c.provider_id = $1 AND c.id = v.id`,
    [providerId, courtIds],
  )
  return listCourts(db, providerId, { order: 'manual' })
}

export async function deleteCourt(db: Db, providerId: string, courtId: string): Promise<void> {
  await db.query(`DELETE FROM courts WHERE id = $1 AND provider_id = $2`, [courtId, providerId])
}
