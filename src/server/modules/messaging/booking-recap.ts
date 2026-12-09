import { formatDateTime } from '@/lib/time'
import { maybeOne, type Db } from '../../db'
import type { ChatUpdateActor } from '@/lib/format'
import { postUpdate } from './updates'

const KIND_NOUNS: Record<string, string> = { private: 'a private lesson', semi_private: 'a group lesson', group: 'a group lesson', hitting: 'a paid hitting lesson' }
const CONTROL = /[\u0000-\u001f\u007f\u2028\u2029]/g

const usable = (value: string | null | undefined): string =>
  (value ?? '').replace(CONTROL, ' ').replace(/\s+/g, ' ').trim().slice(0, 160).trim()

export interface BookingRecap {
  item: string
  coach: string
  family: string
  coachUserId: string
  when: string
  date: string
}

export async function bookingRecapFor(db: Db, bookingId: string, timeZone: string): Promise<BookingRecap | null> {
  const [b] = await db.query<{ kind: string; startsAt: Date; coach: string; family: string; coachUserId: string }>(
    `SELECT o.kind, s.starts_at AS "startsAt", cu.display_name AS coach, bu.display_name AS family, pr.user_id AS "coachUserId"
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
     JOIN providers pr ON pr.id = b.provider_id JOIN users cu ON cu.id = pr.user_id JOIN users bu ON bu.id = b.booked_by_user_id
     WHERE b.id = $1`, [bookingId])
  if (!b) return null
  const out = {
    item: KIND_NOUNS[b.kind] ?? 'a lesson',
    coach: usable(b.coach),
    family: usable(b.family),
    coachUserId: b.coachUserId,
    when: formatDateTime(new Date(b.startsAt), timeZone, { minute: undefined }),
    date: formatDateTime(new Date(b.startsAt), timeZone, { weekday: undefined, hour: undefined, minute: undefined }),
  }
  if (!out.coach || !out.family) return null
  return out
}

export async function postBookingConfirmed(t: Db, bookingId: string, actor: ChatUpdateActor, createdAt?: Date | null): Promise<void> {
  const b = await maybeOne<{ providerId: string; familyUserId: string; timezone: string }>(t,
    `SELECT b.provider_id AS "providerId", b.booked_by_user_id AS "familyUserId", pr.timezone
     FROM bookings b JOIN providers pr ON pr.id = b.provider_id WHERE b.id = $1`, [bookingId])
  if (!b) return
  const parts = await bookingRecapFor(t, bookingId, b.timezone)
  if (!parts) return
  await postUpdate(t, {
    kind: 'booking_confirmed', eventKey: `booking_confirmed:${bookingId}:booked`, actor,
    target: { direct: { providerId: b.providerId, familyUserId: b.familyUserId } },
    params: { family: parts.family, item: parts.item, coach: parts.coach, when: parts.when },
    subject: { type: 'booking', id: bookingId },
    createdAt: createdAt ?? null,
  })
}
