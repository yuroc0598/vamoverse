import { instantText } from '@/lib/instant-text'
import type { LessonCard, LessonCardState } from '@/lib/waitlist-types'

export type LessonButtonKey = 'add_to_waitlist' | 'decline' | 'remove' | 'take_back'

const STATES: LessonCardState[] = ['open', 'waitlisted', 'invited', 'answered', 'accepted', 'booked', 'declined', 'withdrawn', 'expired', 'removed']

const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null)
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

function spanOf(value: unknown): { bookingId: string; startsAt: string; endsAt: string; place?: string; timezone: string | null } | null {
  if (typeof value !== 'object' || value === null) return null
  const raw = value as Record<string, unknown>
  const bookingId = text(raw.bookingId)
  const startsAt = instantText(raw.startsAt)
  const endsAt = instantText(raw.endsAt)
  if (!bookingId || !startsAt || !endsAt) return null
  const place = text(raw.place)
  const timezone = text(raw.timezone)
  return place ? { bookingId, startsAt, endsAt, place, timezone } : { bookingId, startsAt, endsAt, timezone }
}

export function lessonOf(value: unknown): LessonCard | null {
  if (typeof value !== 'object' || value === null) return null
  const raw = value as Record<string, unknown>
  const requestId = text(raw.requestId)
  const version = text(raw.version)
  const state = text(raw.state)
  const player = raw.player as Record<string, unknown> | null
  const coach = raw.coach as Record<string, unknown> | null
  const askedBy = raw.askedBy as Record<string, unknown> | null
  const kind = text(raw.kind)
  if (!requestId || !version || !state || !STATES.includes(state as LessonCardState)) return null
  if (typeof player !== 'object' || player === null || !text(player.name)) return null
  if (typeof coach !== 'object' || coach === null || !text(coach.name)) return null
  if (kind !== 'private' && kind !== 'hitting') return null
  const lengthMinutes = num(raw.lengthMinutes)
  const priceCents = num(raw.priceCents)
  if (lengthMinutes === null) return null
  const endReason = text(raw.endReason)
  const answeredBy = text(raw.answeredBy)
  return {
    requestId,
    version,
    requestedAt: instantText(raw.requestedAt) ?? '',
    state: state as LessonCardState,
    endReason: endReason === 'blocked' || endReason === 'taken_back' || endReason === 'coach_declined' || endReason === 'invite_declined' || endReason === 'invite_expired' ? endReason : null,
    answeredBy: answeredBy === 'invite' || answeredBy === 'booking' ? answeredBy : null,
    answeredRef: text(raw.answeredRef),
    coach: { providerId: text(coach.providerId) ?? '', name: text(coach.name) ?? '' },
    askedBy: typeof askedBy === 'object' && askedBy !== null
      ? { userId: text(askedBy.userId) ?? '', name: text(askedBy.name) ?? '' }
      : { userId: '', name: text(player.name) ?? '' },
    player: {
      playerId: text(player.playerId) ?? '',
      name: text(player.name) ?? '',
      level: text(player.level) ?? '',
      photoUrl: text(player.photoUrl),
      forChild: text(player.forChild),
    },
    kind,
    lengthMinutes,
    priceCents,
    position: num(raw.position),
    waitingCount: num(raw.waitingCount) ?? 0,
    invite: spanOf(raw.invite) as LessonCard['invite'],
    answeredBooking: spanOf(raw.answeredBooking) as LessonCard['answeredBooking'],
    allowed: Array.isArray(raw.allowed) ? raw.allowed.filter((a): a is LessonCard['allowed'][number] => typeof a === 'string') : [],
  }
}

export function lessonFirstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name
}

export type LessonPost = (key: LessonButtonKey, body: { version: string }) => Promise<unknown>

export async function performLessonButton(key: LessonButtonKey, card: LessonCard, post: LessonPost): Promise<LessonCard> {
  const next = lessonOf(await post(key, { version: card.version }))
  if (!next) throw new Error('Something went wrong.')
  return next
}
