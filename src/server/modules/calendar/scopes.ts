import { CALENDAR_LIST_COPY as C } from '@/lib/calendar-format'
import { maybeOne, type Db } from '../../db'

export interface DayScope { key: 'all' | 'teach' | 'play'; label: string }

export async function playsAsSelf(db: Db, userId: string): Promise<boolean> {
  const row = await maybeOne(db,
    `SELECT 1 FROM bookings b LEFT JOIN players p ON p.id = b.player_id JOIN providers pr ON pr.id = b.provider_id
     WHERE (p.user_id = $1 OR (b.player_id IS NULL AND b.booked_by_user_id = $1)) AND pr.user_id <> $1
     UNION ALL SELECT 1 FROM event_registrations r JOIN players p ON p.id = r.player_id WHERE p.user_id = $1 LIMIT 1`, [userId])
  return row !== null
}

export async function isHittingOnly(db: Db, providerId: string): Promise<boolean> {
  return (await maybeOne(db, `SELECT 1 FROM providers WHERE id = $1 AND offers_hitting AND NOT offers_coaching`, [providerId])) !== null
}

export async function dayScopes(db: Db, userId: string, providerId: string): Promise<DayScope[]> {
  const teach: DayScope = { key: 'teach', label: (await isHittingOnly(db, providerId)) ? C.paidHitting : C.teach }
  const scopes: DayScope[] = [teach, ...((await playsAsSelf(db, userId)) ? [{ key: 'play' as const, label: C.play }] : [])]
  return scopes.length > 1 ? [{ key: 'all', label: C.all }, ...scopes] : []
}
