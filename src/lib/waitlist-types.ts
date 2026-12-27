import type { PayOption } from '@/api/types.gen'

export type WaitState = 'waiting' | 'offered' | 'ended'

export type WaitEndReason = 'expired' | 'left' | 'removed' | 'started' | 'cancelled' | 'taken_back' | 'declined' | 'asked_again' | null

export interface WaitPlace {
  bookingId: string
  version: string
  sessionId: string
  title: string
  startsAt: string
  endsAt: string
  place: string
  player: { playerId: string; name: string; photoUrl: string | null }
  state: WaitState
  endReason: WaitEndReason
  supersededBy?: string | null
  position: number
  waitingCount: number
  offerExpiresAt: string | null
  priceCents: number
  allowed: ('take' | 'give_up' | 'leave')[]
  payOptions?: PayOption[]
  cancelState?: 'free_until' | 'too_late' | 'no_fee'
  prepaidLeft?: number | null
}

export type ClassPlayerState = 'booked' | 'waiting' | 'offered' | 'invited'

export interface ClassPlayer {
  bookingId: string
  playerId: string
  name: string
  state: ClassPlayerState
  position: number | null
  heldUntil: string | null
  paid: 'paid' | 'reported' | 'not_paid' | null
  admitPreview: { wouldMake: number; priceCents: number } | null
  version: string | null
  allowed: ('admit' | 'remove' | 'remind' | 'mark_paid' | 'cancel_invite')[]
}

export type JoinCardState = 'open' | 'accepted' | 'waitlisted' | 'declined' | 'withdrawn' | 'ended' | 'superseded'

export interface JoinCard {
  requestId: string
  version: string
  requestedAt: string
  state: JoinCardState
  endReason: 'changed' | 'started' | 'cancelled' | 'blocked' | 'invite_sent' | 'taken_back' | 'expired' | null
  supersededBy: string | null
  player: { playerId: string; name: string; level: string; levelNote: string; photoUrl: string | null }
  coachName: string
  klass: { sessionId: string; title: string; startsAt: string; endsAt: string; place: string; priceCents: number; spotsLeft: number; capacity: number; booked: number; offeredHeld: number }
  position: number | null
  waitingCount: number
  seen: { startsAt: string; place: string; priceCents: number; cancelWindowHours: number }
  changed: { field: 'price' | 'time' | 'place' | 'terms'; old: unknown; new: unknown }[] | null
  changedNote: string | null
  acceptAllowed: boolean
  overLimitWouldMake: number | null
  allowed: ('accept' | 'add_to_waitlist' | 'decline' | 'take_back' | 'ask_again' | 'review')[]
}

export type LessonCardState = 'open' | 'waitlisted' | 'invited' | 'answered' | 'accepted' | 'booked' | 'declined' | 'withdrawn' | 'expired' | 'removed'

export type LessonEndReason = 'blocked' | 'taken_back' | 'coach_declined' | 'invite_declined' | 'invite_expired' | null

export interface LessonCard {
  requestId: string
  version: string
  requestedAt: string | Date
  state: LessonCardState
  endReason: LessonEndReason
  answeredBy: 'invite' | 'booking' | null
  answeredRef: string | null
  coach: { providerId: string; name: string }
  askedBy: { userId: string; name: string }
  player: { playerId: string; name: string; level: string; photoUrl: string | null; forChild: string | null }
  kind: 'private' | 'hitting'
  lengthMinutes: number
  priceCents: number | null
  position: number | null
  waitingCount: number
  invite: { bookingId: string; startsAt: string | Date; endsAt: string | Date; place: string; timezone: string | null } | null
  answeredBooking: { bookingId: string; startsAt: string | Date; endsAt: string | Date; timezone: string | null } | null
  allowed: ('pick_time' | 'add_to_waitlist' | 'decline' | 'remove' | 'take_back')[]
}

export interface WaitingForLessonEntry {
  requestId: string
  playerId: string
  name: string
  photoUrl: string | null
  sub: string
  position: number
  allowed: ('pick_time' | 'remove')[]
}

export type CancelState = 'free_until' | 'too_late' | 'no_fee'

export interface JoinQuote {
  version: string
  sessionId: string
  startsAt: string
  endsAt: string
  place: string
  priceCents: number
  spotsLeft: number
  capacity: number
  levelNote: string
  owesIfAcceptedCents: number
  freeCancelUntil: string | null
  lateCancelCents: number
  cancelState: CancelState
  cancelWindowHours: number
}

export interface LessonAvailabilityPlayer {
  playerId: string
  name: string
  junior: boolean
  lengthMinutes: number | null
  priceCents: number | null
  alreadyAsked: boolean
  requestId: string | null
  photoUrl?: string | null
}

export interface LessonAvailability {
  coachProviderId: string
  coachName: string
  version: string
  hasOpenTimes: boolean
  players: LessonAvailabilityPlayer[]
}

export interface LimitSaveAnswer {
  sessionId: string
  capacity: number
  booked: number
  offeredCount: number
  offeredTo: string[]
  message: string
}

export interface TakeOfferAnswer {
  booking: { id: string }
  next: 'confirmed' | 'checkout' | 'mark_sent'
  checkoutUrl?: string
  manageUrl?: string
}

export type WaitlistConflictReason =
  | 'version_changed' | 'price_changed' | 'time_changed' | 'place_changed' | 'terms_changed'
  | 'players_changed' | 'position_changed' | 'class_full' | 'limit_too_low' | 'request_ended' | 'request_changed'
  | 'already_answered' | 'already_open' | 'already_waiting' | 'has_open_times' | 'offer_expired'
  | 'not_waiting' | 'not_offered' | 'invite_sent' | 'booking_cancelled'
  | 'session_started' | 'session_cancelled' | 'clash' | 'blocked'
