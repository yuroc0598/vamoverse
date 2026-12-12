import { logger } from '@/lib/logger'
import { businessNow } from '../../business-clock'
import { tx, type Db } from '../../db'
import { expireRegistrationHolds } from '../events/registrations'
import { expireHolds } from './engine'

export async function releaseExpiredHolds(db: Db): Promise<void> {
  try {
    const [bookings, signups] = await Promise.all([
      db.query(`SELECT 1 FROM bookings WHERE status = 'held' AND hold_expires_at < now() LIMIT 1`),
      db.query(`SELECT 1 FROM event_registrations WHERE status = 'held' AND hold_expires_at < $1::timestamptz LIMIT 1`, [businessNow()]),
    ])
    if (bookings.length) await expireHolds(db)
    if (signups.length) await expireRegistrationHolds(db, tx)
  } catch (error) {
    logger.error('holds.release_on_read_failed', { error })
  }
}
