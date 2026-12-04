import { z } from 'zod'
import { randomBytes } from 'crypto'
import type { Db } from '../../db'
import { newId } from '../../ids'

export const deviceToken = z.string().trim().toLowerCase().regex(/^[0-9a-f]{64,200}$/, 'That isn’t a device token.')

export const registerInput = z.object({
  token: deviceToken,
  environment: z.enum(['sandbox', 'production']),
})

export interface Device { token: string; environment: 'sandbox' | 'production' }

export async function registerDevice(db: Db, userId: string, input: z.output<typeof registerInput>): Promise<void> {
  await db.query(
    `INSERT INTO devices (id, user_id, token, environment, registration) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id, environment = EXCLUDED.environment, last_seen_at = now(), registration = EXCLUDED.registration`,
    [newId('dev'), userId, input.token, input.environment, randomBytes(16).toString('hex')])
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
