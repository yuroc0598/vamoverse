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

export interface TakeOfferAnswer {
  booking: { id: string }
  next: 'confirmed' | 'checkout' | 'mark_sent'
  checkoutUrl?: string
  manageUrl?: string
}
