import type { Client, Options as BaseOptions, RequestResult, TDataShape } from '@/api/client'
import { client } from '@/api/client.gen'
import type { Cancelled, CancelledSession, CancelMoney as GeneratedCancelMoney, CancelQuote as GeneratedCancelQuote, ErrorAnswer, MoveAskCoach } from '@/api/types.gen'

export type Options<TData extends TDataShape = TDataShape, ThrowOnError extends boolean = boolean, TResponse = unknown> = BaseOptions<TData, ThrowOnError, TResponse> & {
  client?: Client
}

const security = [{ scheme: 'bearer', type: 'http' }, { in: 'cookie', name: '__Host-vamo_session', type: 'apiKey' }] as const

export type MoveReasonKey = 'court_availability' | 'weather' | 'sick' | 'injury' | 'work_school' | 'other' | 'new_time_doesnt_work' | 'new_place_doesnt_work'
export type MoveState = 'open' | 'applied' | 'ended' | 'replaced'
export type MoveAppliedBy = 'answers' | 'move_now' | null
export type MoveEndReason = 'kept' | 'expired' | 'declined' | 'cancelled' | 'blocked' | null
export type MoveDateState = 'open' | 'moved' | 'stayed' | 'cancelled'
export type MoveBookingState = 'booked' | 'off' | 'cancelled'
export type MoveAnswer = 'pending' | 'yes' | 'no' | 'told' | 'seen' | null
export type MoveBackWay = 'card' | 'coach_sends' | 'if_arrived' | 'prepaid' | 'off_bill' | 'not_charged' | 'nothing'
export type MovePayMethod = 'venmo' | 'zelle' | 'cash' | null

export interface MoveEndpoint {
  startsAt: string
  endsAt: string
  place: string
}

export interface MoneyBackLine {
  way: MoveBackWay
  method: MovePayMethod
  priceCents: number
  cardFeeCents: number
  lessons: number
}

export interface MoneyBack {
  totalCents: number
  lines: MoneyBackLine[]
}

export interface MoveBooking {
  bookingId?: string | null
  registrationId?: string | null
  playerId: string
  state: MoveBookingState
  ifMoves: { freeCancelUntil: string; chargeAt: string | null; chargedAtOnce: boolean }
  ifAccepts?: { short: string; long: string } | null
  back: MoneyBack
  clashes: { title: string; startsAt: string; endsAt: string }[]
}

export interface MoveDate {
  sessionId?: string | null
  dayId?: string | null
  title: string
  timezone: string
  kind: 'lesson' | 'group' | 'hitting' | 'camp' | 'tournament'
  changes: ('time' | 'place')[]
  old: MoveEndpoint
  new: MoveEndpoint
  state: MoveDateState
  bookings: MoveBooking[]
}

export interface MovePlayer {
  playerId: string
  name: string
  family: { userId: string; name: string } | null
  answer: MoveAnswer
  allowed: ('answer' | 'ok' | 'cant_make_it')[]
}

export interface MoveCard {
  changeId: string
  version: string
  kind: 'one_on_one' | 'class'
  askedBy: 'coach' | 'player'
  askedByName: string
  state: MoveState
  appliedBy: MoveAppliedBy
  endReason: MoveEndReason
  endedBy: { name: string; isYou: boolean } | null
  replacedBy: string | null
  reason: { key: string; label: string } | null
  note: string | null
  ifDeclined: 'keep' | 'cancel' | null
  answerBy: string
  coachAnswer: 'pending' | 'yes' | 'no' | null
  dates: MoveDate[]
  players: MovePlayer[]
  counts: { accepted: number; declined: number; pending: number; total: number }
  allowed: ('answer' | 'retract' | 'change' | 'move_now')[]
}

export interface MoveConflictDetails {
  reason: string
  card?: MoveCard | null
  preview?: unknown
  cancelQuote?: CancelQuote | null
}

export function moveCardOf(res: MoveCard | { card: MoveCard | null }): MoveCard {
  if ('card' in res && res.card) return res.card
  return res as MoveCard
}

export interface MoveConflictAnswer {
  error: { code: string; message: string; details: MoveConflictDetails }
}

export type GetMoveRequestData = {
  body?: never
  headers?: {
    'X-Link-Token'?: string | null
  }
  path: {
    changeId: string
  }
  query?: never
  url: '/v1/move-requests/{changeId}'
}

export type GetMoveRequestResponses = {
  200: MoveCard
}

export type GetMoveRequestErrors = {
  404: ErrorAnswer
}

export const getMoveRequest = <ThrowOnError extends boolean = true>(options: Options<GetMoveRequestData, ThrowOnError>): RequestResult<GetMoveRequestResponses, GetMoveRequestErrors, ThrowOnError, 'data'> => (options.client ?? client).get<GetMoveRequestResponses, GetMoveRequestErrors, ThrowOnError, 'data'>({
  responseStyle: 'data',
  security: [...security],
  url: '/v1/move-requests/{changeId}',
  ...options,
})

export type AnswerMoveRequestData = {
  body: {
    version: string
    answers: { playerId: string; choice: 'yes' | 'no' }[]
  }
  headers: {
    'X-Link-Token'?: string | null
    'Idempotency-Key': string
  }
  path: {
    changeId: string
  }
  query?: never
  url: '/v1/move-requests/{changeId}/answers'
}

export type AnswerMoveRequestResponses = {
  200: { card: MoveCard; movedDates: unknown }
}

export type AnswerMoveRequestErrors = {
  409: MoveConflictAnswer
  422: ErrorAnswer
}

export const answerMoveRequest = <ThrowOnError extends boolean = true>(options: Options<AnswerMoveRequestData, ThrowOnError>): RequestResult<AnswerMoveRequestResponses, AnswerMoveRequestErrors, ThrowOnError, 'data'> => (options.client ?? client).post<AnswerMoveRequestResponses, AnswerMoveRequestErrors, ThrowOnError, 'data'>({
  responseStyle: 'data',
  security: [...security],
  url: '/v1/move-requests/{changeId}/answers',
  ...options,
  headers: {
    'Content-Type': 'application/json',
    ...options.headers,
  },
})

export type OkMoveRequestData = {
  body: {
    version: string
    playerIds: string[]
  }
  headers: {
    'X-Link-Token'?: string | null
    'Idempotency-Key': string
  }
  path: {
    changeId: string
  }
  query?: never
  url: '/v1/move-requests/{changeId}/ok'
}

export type OkMoveRequestResponses = {
  200: MoveCard
}

export type OkMoveRequestErrors = {
  409: MoveConflictAnswer
}

export const okMoveRequest = <ThrowOnError extends boolean = true>(options: Options<OkMoveRequestData, ThrowOnError>): RequestResult<OkMoveRequestResponses, OkMoveRequestErrors, ThrowOnError, 'data'> => (options.client ?? client).post<OkMoveRequestResponses, OkMoveRequestErrors, ThrowOnError, 'data'>({
  responseStyle: 'data',
  security: [...security],
  url: '/v1/move-requests/{changeId}/ok',
  ...options,
  headers: {
    'Content-Type': 'application/json',
    ...options.headers,
  },
})

export type CantMakeItMoveRequestData = {
  body: {
    version: string
    playerIds: string[]
    reasonKey?: string
    note?: string | null
  }
  headers: {
    'X-Link-Token'?: string | null
    'Idempotency-Key': string
  }
  path: {
    changeId: string
  }
  query?: never
  url: '/v1/move-requests/{changeId}/cant-make-it'
}

export type CantMakeItMoveRequestResponses = {
  200: MoveCard
}

export type CantMakeItMoveRequestErrors = {
  409: MoveConflictAnswer
  422: ErrorAnswer
}

export const cantMakeItMoveRequest = <ThrowOnError extends boolean = true>(options: Options<CantMakeItMoveRequestData, ThrowOnError>): RequestResult<CantMakeItMoveRequestResponses, CantMakeItMoveRequestErrors, ThrowOnError, 'data'> => (options.client ?? client).post<CantMakeItMoveRequestResponses, CantMakeItMoveRequestErrors, ThrowOnError, 'data'>({
  responseStyle: 'data',
  security: [...security],
  url: '/v1/move-requests/{changeId}/cant-make-it',
  ...options,
  headers: {
    'Content-Type': 'application/json',
    ...options.headers,
  },
})

export interface CancelMoney {
  freeUntil: string | null
  freeBecause: 'rule' | 'no_fee' | 'coach_moved' | null
  paidCents: number
  lateFeeCents: number
  cardFeeKeptCents: number
  prepaidUsed: boolean
  windowHours: number | null
  feePercent: number | null
  started: boolean
  remainingBillCents: number | null
  reportedCents?: number | null
  chargeAt: string | null
  chargedCents: number | null
  receivedCents: number
  comesBackCents: number
  backByWay: { way: string; cents: number }[]
  owedCents?: number | null
  back: MoneyBack
}

function moneyFromGenerated(money: GeneratedCancelMoney): CancelMoney {
  return {
    freeUntil: money.freeUntil instanceof Date ? money.freeUntil.toISOString() : money.freeUntil,
    freeBecause: money.freeBecause,
    paidCents: money.paidCents,
    lateFeeCents: money.lateFeeCents,
    cardFeeKeptCents: money.cardFeeKeptCents,
    prepaidUsed: money.prepaidUsed,
    windowHours: money.windowHours,
    feePercent: money.feePercent,
    started: money.started,
    remainingBillCents: (money as unknown as { remainingBillCents?: number | null }).remainingBillCents ?? null,
    reportedCents: money.reportedCents ?? null,
    chargedCents: (money as unknown as { chargedCents?: number | null }).chargedCents ?? null,
    receivedCents: money.receivedCents ?? 0,
    comesBackCents: money.comesBackCents ?? 0,
    backByWay: money.backByWay ?? [],
    owedCents: (money as unknown as { owedCents?: number | null }).owedCents ?? null,
    back: { totalCents: money.back.totalCents, lines: money.back.lines.map((l) => ({ way: l.way, method: l.method, priceCents: l.priceCents, cardFeeCents: l.cardFeeCents, lessons: l.lessons })) },
    chargeAt: money.chargeAt instanceof Date ? money.chargeAt.toISOString() : money.chargeAt,
  }
}

export function cancelQuoteFromGenerated(quote: GeneratedCancelQuote): CancelQuote {
  return {
    version: quote.version,
    players: quote.players.map((p) => ({
      playerId: p.playerId,
      name: p.name,
      bookingId: p.bookingId,
      isSelf: (p as unknown as { isSelf?: boolean }).isSelf,
      feeLines: (p as unknown as { feeLines?: { dayId: string; day: string; shareCents: number; feeCents: number; freeUntil?: string | null }[] | null }).feeLines ?? null,
      money: moneyFromGenerated(p.money),
    })),
    together: quote.together ? moneyFromGenerated(quote.together) : null,
  }
}

export interface CancelQuotePlayer {
  playerId: string
  name: string
  bookingId: string
  isSelf?: boolean
  feeLines?: { dayId: string; day: string; shareCents: number; feeCents: number; freeUntil?: string | null }[] | null
  days?: CancelQuoteDay[] | null
  money: CancelMoney
}

export interface CancelQuoteDay { id: string; startsAt: Date | string; status: string; movedByCoach?: boolean | null; sessionLabel?: string | null }

export interface CancelQuote {
  version: string
  players: CancelQuotePlayer[]
  together: CancelMoney | null
}

export type CancelBookingPlayersData = {
  body: {
    playerIds?: string[]
    version?: string
    reasonKey?: string
    note?: string | null
    allInSeries?: boolean
  }
  headers: {
    'X-Link-Token'?: string | null
    'Idempotency-Key': string
  }
  path: {
    bookingId: string
  }
  query?: never
  url: '/v1/bookings/{bookingId}/cancel'
}

export type CancelBookingPlayersResponses = {
  200: Cancelled
}

export type CancelBookingPlayersErrors = {
  409: MoveConflictAnswer
  422: ErrorAnswer
}

export const cancelBookingPlayers = <ThrowOnError extends boolean = true>(options: Options<CancelBookingPlayersData, ThrowOnError>): RequestResult<CancelBookingPlayersResponses, CancelBookingPlayersErrors, ThrowOnError, 'data'> => (options.client ?? client).post<CancelBookingPlayersResponses, CancelBookingPlayersErrors, ThrowOnError, 'data'>({
  responseStyle: 'data',
  security: [...security],
  url: '/v1/bookings/{bookingId}/cancel',
  ...options,
  headers: {
    'Content-Type': 'application/json',
    ...options.headers,
  },
})

export interface MoveWish {
  sessionId?: string | null
  dayId?: string | null
  scope?: 'one' | 'from_then_on'
  date?: string
  startTime?: string
  durationMinutes?: number
  place?: { courtId: string } | { text: string }
}

export interface MovePreviewDate {
  sessionId?: string | null
  dayId?: string | null
  title: string
  kind: string
  old: MoveEndpoint
  new: MoveEndpoint
  booked: unknown
}

export interface MovePreview {
  version: string
  kind: 'one_on_one' | 'class'
  onlyInvited: boolean
  reasonNeeded: boolean
  booked: { families: number; players: number; names: string[]; countAs: 'families' | 'players' }
  dates: MovePreviewDate[]
  clashes: { date: string; title: string; startsAt: string; endsAt: string }[]
  refusal: { reason: string; title?: string; startsAt?: string; endsAt?: string } | null
}

export type PreviewCoachMoveData = {
  body: {
    wish: MoveWish
  }
  headers?: {
    'Idempotency-Key'?: string
  }
  path?: never
  query?: never
  url: '/v1/coach/move-preview'
}

export type PreviewCoachMoveResponses = {
  200: MovePreview
}

export type PreviewCoachMoveErrors = {
  422: ErrorAnswer
}

export const previewCoachMove = <ThrowOnError extends boolean = true>(options: Options<PreviewCoachMoveData, ThrowOnError>): RequestResult<PreviewCoachMoveResponses, PreviewCoachMoveErrors, ThrowOnError, 'data'> => (options.client ?? client).post<PreviewCoachMoveResponses, PreviewCoachMoveErrors, ThrowOnError, 'data'>({
  responseStyle: 'data',
  security: [...security],
  url: '/v1/coach/move-preview',
  ...options,
  headers: {
    'Content-Type': 'application/json',
    ...options.headers,
  },
})

export interface CoachMoveBody {
  wish: MoveWish
  version: string
  reasonKey?: string
  note?: string | null
  ifDeclined?: 'keep' | 'cancel'
  allowOverlap?: boolean
  supersedes?: string | null
}

export type CreateCoachMoveRequestData = {
  body: CoachMoveBody
  headers: {
    'Idempotency-Key': string
  }
  path?: never
  query?: never
  url: '/v1/coach/move-requests'
}

export type CreateCoachMoveRequestResponses = {
  200: { card: null; movedDates: unknown }
  201: MoveCard
}

export type CreateCoachMoveRequestErrors = {
  409: MoveConflictAnswer
  422: ErrorAnswer
}

export const createCoachMoveRequest = <ThrowOnError extends boolean = true>(options: Options<CreateCoachMoveRequestData, ThrowOnError>): RequestResult<CreateCoachMoveRequestResponses, CreateCoachMoveRequestErrors, ThrowOnError, 'data'> => (options.client ?? client).post<CreateCoachMoveRequestResponses, CreateCoachMoveRequestErrors, ThrowOnError, 'data'>({
  responseStyle: 'data',
  security: [...security],
  url: '/v1/coach/move-requests',
  ...options,
  headers: {
    'Content-Type': 'application/json',
    ...options.headers,
  },
})

export type CoachMoveNowData = {
  body: CoachMoveBody
  headers: {
    'Idempotency-Key': string
  }
  path?: never
  query?: never
  url: '/v1/coach/move-now'
}

export type CoachMoveNowResponses = {
  200: { card: MoveCard; movedDates: unknown }
}

export type CoachMoveNowErrors = {
  409: MoveConflictAnswer
  422: ErrorAnswer
}

export const coachMoveNow = <ThrowOnError extends boolean = true>(options: Options<CoachMoveNowData, ThrowOnError>): RequestResult<CoachMoveNowResponses, CoachMoveNowErrors, ThrowOnError, 'data'> => (options.client ?? client).post<CoachMoveNowResponses, CoachMoveNowErrors, ThrowOnError, 'data'>({
  responseStyle: 'data',
  security: [...security],
  url: '/v1/coach/move-now',
  ...options,
  headers: {
    'Content-Type': 'application/json',
    ...options.headers,
  },
})

export type CoachMoveNowOnRequestData = {
  body: {
    version: string
    seenAnswered: number
  }
  headers: {
    'Idempotency-Key': string
  }
  path: {
    changeId: string
  }
  query?: never
  url: '/v1/coach/move-requests/{changeId}/move-now'
}

export type CoachMoveNowOnRequestResponses = {
  200: { card: MoveCard; movedDates: unknown }
}

export type CoachMoveNowOnRequestErrors = {
  409: MoveConflictAnswer
}

export const coachMoveNowOnRequest = <ThrowOnError extends boolean = true>(options: Options<CoachMoveNowOnRequestData, ThrowOnError>): RequestResult<CoachMoveNowOnRequestResponses, CoachMoveNowOnRequestErrors, ThrowOnError, 'data'> => (options.client ?? client).post<CoachMoveNowOnRequestResponses, CoachMoveNowOnRequestErrors, ThrowOnError, 'data'>({
  responseStyle: 'data',
  security: [...security],
  url: '/v1/coach/move-requests/{changeId}/move-now',
  ...options,
  headers: {
    'Content-Type': 'application/json',
    ...options.headers,
  },
})

export type RetractCoachMoveRequestData = {
  body: {
    version: string
  }
  headers: {
    'Idempotency-Key': string
  }
  path: {
    changeId: string
  }
  query?: never
  url: '/v1/coach/move-requests/{changeId}/retract'
}

export type RetractCoachMoveRequestResponses = {
  200: MoveCard
}

export type RetractCoachMoveRequestErrors = {
  409: MoveConflictAnswer
}

export const retractCoachMoveRequest = <ThrowOnError extends boolean = true>(options: Options<RetractCoachMoveRequestData, ThrowOnError>): RequestResult<RetractCoachMoveRequestResponses, RetractCoachMoveRequestErrors, ThrowOnError, 'data'> => (options.client ?? client).post<RetractCoachMoveRequestResponses, RetractCoachMoveRequestErrors, ThrowOnError, 'data'>({
  responseStyle: 'data',
  security: [...security],
  url: '/v1/coach/move-requests/{changeId}/retract',
  ...options,
  headers: {
    'Content-Type': 'application/json',
    ...options.headers,
  },
})

export type AnswerCoachMoveRequestData = {
  body: {
    version: string
    choice: 'yes' | 'no'
  }
  headers: {
    'Idempotency-Key': string
  }
  path: {
    changeId: string
  }
  query?: never
  url: '/v1/coach/move-requests/{changeId}/answer'
}

export type AnswerCoachMoveRequestResponses = {
  200: { card: MoveCard }
}

export type AnswerCoachMoveRequestErrors = {
  409: MoveConflictAnswer
}

export const answerCoachMoveRequest = <ThrowOnError extends boolean = true>(options: Options<AnswerCoachMoveRequestData, ThrowOnError>): RequestResult<AnswerCoachMoveRequestResponses, AnswerCoachMoveRequestErrors, ThrowOnError, 'data'> => (options.client ?? client).post<AnswerCoachMoveRequestResponses, AnswerCoachMoveRequestErrors, ThrowOnError, 'data'>({
  responseStyle: 'data',
  security: [...security],
  url: '/v1/coach/move-requests/{changeId}/answer',
  ...options,
  headers: {
    'Content-Type': 'application/json',
    ...options.headers,
  },
})

export type GetCoachMoveRequestData = {
  body?: never
  headers?: never
  path: {
    changeId: string
  }
  query?: never
  url: '/v1/coach/move-requests/{changeId}'
}

export type GetCoachMoveRequestResponses = {
  200: MoveCard
}

export type GetCoachMoveRequestErrors = {
  404: ErrorAnswer
}

export const getCoachMoveRequest = <ThrowOnError extends boolean = true>(options: Options<GetCoachMoveRequestData, ThrowOnError>): RequestResult<GetCoachMoveRequestResponses, GetCoachMoveRequestErrors, ThrowOnError, 'data'> => (options.client ?? client).get<GetCoachMoveRequestResponses, GetCoachMoveRequestErrors, ThrowOnError, 'data'>({
  responseStyle: 'data',
  security: [...security],
  url: '/v1/coach/move-requests/{changeId}',
  ...options,
})

export type CancelCoachSessionData = {
  body: {
    reason?: string | null
    reasonKey?: string
    note?: string | null
  }
  headers: {
    'Idempotency-Key': string
  }
  path: {
    sessionId: string
  }
  query?: never
  url: '/v1/coach/sessions/{sessionId}/cancel'
}

export type CancelCoachSessionResponses = {
  200: CancelledSession
}

export type CancelCoachSessionErrors = {
  409: MoveConflictAnswer
  422: ErrorAnswer
}

export const cancelCoachSession = <ThrowOnError extends boolean = true>(options: Options<CancelCoachSessionData, ThrowOnError>): RequestResult<CancelCoachSessionResponses, CancelCoachSessionErrors, ThrowOnError, 'data'> => (options.client ?? client).post<CancelCoachSessionResponses, CancelCoachSessionErrors, ThrowOnError, 'data'>({
  responseStyle: 'data',
  security: [...security],
  url: '/v1/coach/sessions/{sessionId}/cancel',
  ...options,
  headers: {
    'Content-Type': 'application/json',
    ...options.headers,
  },
})

export interface MoveTargetTime {
  ref: string
  dayText: string
  timeText: string
  place: string | null
  priceText: string
  spotsText: string | null
  sessionId: string
  startsAt: string
  freeCancelUntil: string
  chargeAt: string | null
  chargedAtOnce: boolean
}

export interface MoveTargetsV4 {
  version: string
  allowed: boolean
  reason: string | null
  deadlineText: string | null
  askCoach: MoveAskCoach
  current: { freeCancelUntil: string; chargeAt: string | null }
  places: { courtId: string; name: string }[]
  times: MoveTargetTime[]
}

export type GetBookingMoveTargetsData = {
  body?: never
  headers?: {
    'X-Link-Token'?: string | null
  }
  path: {
    bookingId: string
  }
  query?: never
  url: '/v1/bookings/{bookingId}/move-targets'
}

export type GetBookingMoveTargetsResponses = {
  200: MoveTargetsV4
}

export type GetBookingMoveTargetsErrors = {
  404: ErrorAnswer
}

export const getBookingMoveTargets = <ThrowOnError extends boolean = true>(options: Options<GetBookingMoveTargetsData, ThrowOnError>): RequestResult<GetBookingMoveTargetsResponses, GetBookingMoveTargetsErrors, ThrowOnError, 'data'> => (options.client ?? client).get<GetBookingMoveTargetsResponses, GetBookingMoveTargetsErrors, ThrowOnError, 'data'>({
  responseStyle: 'data',
  security: [...security],
  url: '/v1/bookings/{bookingId}/move-targets',
  ...options,
})

export type CreateBookingMoveRequestData = {
  body: {
    version: string
    time?: string
    place?: { courtId: string } | { text: string }
    reasonKey: string
    note?: string | null
    ifDeclined: 'keep' | 'cancel'
    supersedes?: string | null
  }
  headers: {
    'X-Link-Token'?: string | null
    'Idempotency-Key': string
  }
  path: {
    bookingId: string
  }
  query?: never
  url: '/v1/bookings/{bookingId}/move-requests'
}

export type CreateBookingMoveRequestResponses = {
  201: MoveCard
}

export type CreateBookingMoveRequestErrors = {
  409: MoveConflictAnswer
  422: ErrorAnswer
}

export const createBookingMoveRequest = <ThrowOnError extends boolean = true>(options: Options<CreateBookingMoveRequestData, ThrowOnError>): RequestResult<CreateBookingMoveRequestResponses, CreateBookingMoveRequestErrors, ThrowOnError, 'data'> => (options.client ?? client).post<CreateBookingMoveRequestResponses, CreateBookingMoveRequestErrors, ThrowOnError, 'data'>({
  responseStyle: 'data',
  security: [...security],
  url: '/v1/bookings/{bookingId}/move-requests',
  ...options,
  headers: {
    'Content-Type': 'application/json',
    ...options.headers,
  },
})

export type RetractFamilyMoveRequestData = {
  body: {
    version: string
  }
  headers: {
    'X-Link-Token'?: string | null
    'Idempotency-Key': string
  }
  path: {
    changeId: string
  }
  query?: never
  url: '/v1/move-requests/{changeId}/retract'
}

export type RetractFamilyMoveRequestResponses = {
  200: MoveCard
}

export type RetractFamilyMoveRequestErrors = {
  409: MoveConflictAnswer
}

export const retractFamilyMoveRequest = <ThrowOnError extends boolean = true>(options: Options<RetractFamilyMoveRequestData, ThrowOnError>): RequestResult<RetractFamilyMoveRequestResponses, RetractFamilyMoveRequestErrors, ThrowOnError, 'data'> => (options.client ?? client).post<RetractFamilyMoveRequestResponses, RetractFamilyMoveRequestErrors, ThrowOnError, 'data'>({
  responseStyle: 'data',
  security: [...security],
  url: '/v1/move-requests/{changeId}/retract',
  ...options,
  headers: {
    'Content-Type': 'application/json',
    ...options.headers,
  },
})

export interface DayMoveWish {
  date: string
  startTime: string
  endTime: string
}

export interface DayMoveBody {
  wish: DayMoveWish
  version: string
  reasonKey?: string
  note?: string | null
  allowOverlap?: boolean
  supersedes?: string | null
}

export type PreviewDayMoveData = {
  body: { wish: DayMoveWish }
  path: { eventId: string; dayId: string }
  query?: never
  url: '/v1/host/events/{eventId}/days/{dayId}/move-preview'
}

export type PreviewDayMoveResponses = {
  200: MovePreview
}

export type PreviewDayMoveErrors = {
  404: ErrorAnswer
}

export const previewDayMove = <ThrowOnError extends boolean = true>(options: Options<PreviewDayMoveData, ThrowOnError>): RequestResult<PreviewDayMoveResponses, PreviewDayMoveErrors, ThrowOnError, 'data'> => (options.client ?? client).post<PreviewDayMoveResponses, PreviewDayMoveErrors, ThrowOnError, 'data'>({
  responseStyle: 'data',
  security: [...security],
  url: '/v1/host/events/{eventId}/days/{dayId}/move-preview',
  ...options,
  headers: {
    'Content-Type': 'application/json',
    ...options.headers,
  },
})

export type CreateDayMoveRequestData = {
  body: DayMoveBody
  headers: {
    'Idempotency-Key': string
  }
  path: { eventId: string; dayId: string }
  query?: never
  url: '/v1/host/events/{eventId}/days/{dayId}/move-requests'
}

export type CreateDayMoveRequestResponses = {
  200: { card: null; movedDates: unknown }
  201: MoveCard
}

export type CreateDayMoveRequestErrors = {
  409: MoveConflictAnswer
  422: ErrorAnswer
}

export const createDayMoveRequest = <ThrowOnError extends boolean = true>(options: Options<CreateDayMoveRequestData, ThrowOnError>): RequestResult<CreateDayMoveRequestResponses, CreateDayMoveRequestErrors, ThrowOnError, 'data'> => (options.client ?? client).post<CreateDayMoveRequestResponses, CreateDayMoveRequestErrors, ThrowOnError, 'data'>({
  responseStyle: 'data',
  security: [...security],
  url: '/v1/host/events/{eventId}/days/{dayId}/move-requests',
  ...options,
  headers: {
    'Content-Type': 'application/json',
    ...options.headers,
  },
})

export type DayMoveNowData = {
  body: DayMoveBody
  headers: {
    'Idempotency-Key': string
  }
  path: { eventId: string; dayId: string }
  query?: never
  url: '/v1/host/events/{eventId}/days/{dayId}/move-now'
}

export type DayMoveNowResponses = {
  200: { card: MoveCard; movedDates: unknown }
}

export type DayMoveNowErrors = {
  409: MoveConflictAnswer
  422: ErrorAnswer
}

export const dayMoveNow = <ThrowOnError extends boolean = true>(options: Options<DayMoveNowData, ThrowOnError>): RequestResult<DayMoveNowResponses, DayMoveNowErrors, ThrowOnError, 'data'> => (options.client ?? client).post<DayMoveNowResponses, DayMoveNowErrors, ThrowOnError, 'data'>({
  responseStyle: 'data',
  security: [...security],
  url: '/v1/host/events/{eventId}/days/{dayId}/move-now',
  ...options,
  headers: {
    'Content-Type': 'application/json',
    ...options.headers,
  },
})
