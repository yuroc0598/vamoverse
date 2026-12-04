import { ambiguousOffsetText, formatDateTime } from '@/lib/time'
import { BOOKING_COPY } from '@/lib/format'
import { maybeOne, type Db } from '../../db'
import type { Actor } from '../users/accounts'
import type { SessionView } from '../schedule/sessions'
import type { Booking } from './engine'
import { NEUTRAL_BOOKED, type BookingHeadline } from './headline'

export const CONFIRMATION_TITLE_MAX = 100

export function fillLine(template: string, values: Record<'child' | 'coach' | 'when', string>): string {
  return template.replace(/\{(child|coach|when)\}/g, (_, key: 'child' | 'coach' | 'when') => values[key])
}

const first = (name: string) => name.trim().split(/\s+/)[0] || name.trim()

export async function confirmationTitleFor(db: Db, actor: Actor, ctx: {
  booking: Booking; session: SessionView; access: 'owner' | 'provider'; headline: BookingHeadline; grouped: boolean; claimOpen: boolean
}): Promise<string | null> {
  const { booking, session } = ctx
  if (ctx.access !== 'owner' || ctx.grouped || ctx.claimOpen) return null
  if (booking.status !== 'confirmed' || ctx.headline.title !== NEUTRAL_BOOKED) return null
  if (!booking.playerId) return null
  const child = await maybeOne<{ id: string }>(db, `SELECT id FROM players WHERE id = $1 AND guardian_user_id = $2 AND removed_at IS NULL`, [booking.playerId, actor.userId])
  if (!child) return null
  const name = booking.playerName.trim()
  const coach = first(session.providerName)
  if (!name || !coach) return null
  const siblings = await db.query<{ name: string }>(`SELECT display_name AS name FROM players WHERE guardian_user_id = $1 AND removed_at IS NULL AND id <> $2`, [actor.userId, booking.playerId])
  const shared = siblings.some((s) => first(s.name).toLowerCase() === first(name).toLowerCase())
  const offset = ambiguousOffsetText(session.startsAt, session.timezone)
  const day = formatDateTime(session.startsAt, session.timezone, { month: undefined, day: undefined })
  const title = fillLine(BOOKING_COPY.bookedWithCoach, { child: shared ? name : first(name), coach, when: offset ? `${day} ${offset}` : day })
  return [...title].length > CONFIRMATION_TITLE_MAX ? null : title
}
