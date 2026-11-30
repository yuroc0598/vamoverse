import { WAITLIST_COPY, nameList } from '@/lib/format'
import type { Db } from '../../db'

export interface MovingIn { names: string[]; text: string | null }

export async function movingIn(t: Db, table: 'bookings' | 'event_registrations', before: { id: string; name: string }[]): Promise<MovingIn> {
  if (!before.length) return { names: [], text: null }
  const moved = new Set((await t.query<{ id: string }>(
    `SELECT id FROM ${table} WHERE id = ANY($1) AND status IN ('confirmed','offered','held')`, [before.map((b) => b.id)])).map((r) => r.id))
  const names = before.filter((b) => moved.has(b.id)).map((b) => b.name)
  if (!names.length) return { names, text: null }
  return { names, text: (names.length === 1 ? WAITLIST_COPY.movingInOne : WAITLIST_COPY.movingInMany).replace('{names}', nameList(names)) }
}
