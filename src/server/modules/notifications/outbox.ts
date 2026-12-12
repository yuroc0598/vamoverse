import type { Db } from '../../db'
import { newId } from '../../ids'

export interface NotificationInput {
  userId: string
  kind: string
  title: string
  body: string
  link?: string | null
  dedupeKey?: string | null
  email?: false
  sms?: false
  push?: false
}

export async function enqueue(db: Db, n: NotificationInput): Promise<void> {
  // Seed/fixture runs never queue user-facing notifications: the seed writes
  // hundreds of rows (bookings, signups, day states) whose later delivery
  // looks like action fan-out on lanes. Tests call fixtures directly and are
  // unaffected (the flag is set only in the seed entry scripts).
  if (process.env.VAMO_SEED_SILENT === '1') return
  await db.query(
    `INSERT INTO notifications (id, user_id, kind, title, body, link, dedupe_key, email_status, sms_status, push_status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT (dedupe_key) DO NOTHING`,
    [newId('ntf'), n.userId, n.kind, n.title, n.body, n.link ?? null, n.dedupeKey ?? null, n.email === false ? 'skipped' : 'pending', n.sms === false ? 'skipped' : 'pending', n.push === false ? 'skipped' : 'pending'])
}
