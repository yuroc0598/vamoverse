import { z } from 'zod'
import { randomBytes } from 'crypto'
import { maybeOne, tx, type Db } from '../../db'
import { fail } from '../../errors'
import { ERROR_REASONS } from '@/lib/format'
import { newId } from '../../ids'

export const deviceToken = z.string().trim().toLowerCase().regex(/^[0-9a-f]{64,200}$/, 'That isn’t a device token.')

export const registerInput = z.object({
  token: deviceToken,
  environment: z.enum(['sandbox', 'production']),
})

export interface Device { token: string; environment: 'sandbox' | 'production' }

export async function registerDevice(db: Db, userId: string, input: z.output<typeof registerInput>, sessionId: string | null = null): Promise<string> {
  const write = async (t: Db): Promise<string> => {
    const [row] = await t.query<{ registration: string }>(
      `INSERT INTO devices (id, user_id, token, environment, registration, registration_session) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id, environment = EXCLUDED.environment, last_seen_at = now(),
         registration = EXCLUDED.registration, registration_session = EXCLUDED.registration_session
       RETURNING registration`,
      [newId('dev'), userId, input.token, input.environment, randomBytes(16).toString('hex'), sessionId])
    return row.registration
  }
  if (!sessionId) return write(db)
  return tx(async (t) => {
    const live = await maybeOne(t,
      `SELECT 1 FROM auth_sessions WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL AND access_expires_at > now() FOR SHARE`, [sessionId, userId])
    if (!live) throw fail.unauthorized(ERROR_REASONS.session_expired, { reason: 'session_expired' })
    return write(t)
  })
}

export async function registrationOf(db: Db, userId: string, token: string, sessionId: string | null | undefined): Promise<string | null> {
  if (!sessionId) return null
  const [row] = await db.query<{ registration: string | null }>(
    `SELECT registration FROM devices WHERE token = $1 AND user_id = $2 AND registration_session = $3`, [token, userId, sessionId])
  return row?.registration ?? null
}

export async function unregisterDevice(db: Db, userId: string, token: string): Promise<boolean> {
  return (await db.query(`DELETE FROM devices WHERE token = $1 AND user_id = $2 RETURNING id`, [token, userId])).length > 0
}

export async function devicesFor(db: Db, userId: string): Promise<Device[]> {
  return db.query<Device>(`SELECT token, environment FROM devices WHERE user_id = $1 ORDER BY last_seen_at DESC`, [userId])
}

export async function forgetDevice(db: Db, token: string): Promise<void> {
  await db.query(`DELETE FROM devices WHERE token = $1`, [token])
}
