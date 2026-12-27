import { ApiError } from '@/lib/api'

export type MoveKind = 'one_on_one' | 'class'
export type MoveState = 'open' | 'applied' | 'ended' | 'replaced'
export type MoveDateState = 'open' | 'moved' | 'stayed' | 'cancelled'
export type MoveAnswer = 'pending' | 'yes' | 'no' | 'told' | 'seen' | 'cant' | null
export type MoveSessionKind = 'lesson' | 'group' | 'hitting' | 'camp' | 'tournament'
export type MoveBookingState = 'booked' | 'off' | 'cancelled'
export type MoveChange = 'time' | 'place'
export type MoveEndReason = 'kept' | 'expired' | 'declined' | 'cancelled' | 'blocked' | null

export interface MoveClash {
  title: string
  startsAt: string
  endsAt: string
}

export interface MoneyBackLine {
  way: string
  method: string | null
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
  ifMoves: { freeCancelUntil: string | null; chargeAt: string | null; chargedAtOnce: boolean }
  ifAccepts?: { short: string; long: string } | null
  back: MoneyBack
  clashes: MoveClash[]
}

export interface MoveMoment {
  startsAt: string
  endsAt: string
  place: string
}

export interface MoveDate {
  sessionId?: string | null
  dayId?: string | null
  title: string
  timezone: string
  kind: MoveSessionKind
  changes: MoveChange[]
  old: MoveMoment
  new: MoveMoment
  oldPlace?: string | null
  newPlace?: string | null
  state: MoveDateState
  bookings: MoveBooking[]
}

export interface MovePlayer {
  playerId: string
  name: string
  family: { userId: string; name: string } | null
  answer: MoveAnswer
  allowed: string[]
}

export interface MoveCard {
  changeId: string
  version: string
  kind: MoveKind
  askedBy: 'coach' | 'player'
  askedByName: string
  state: MoveState
  appliedBy: 'answers' | 'move_now' | null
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
  allowed: string[]
}

export interface MovePick {
  playerId: string
  choice: 'yes' | 'no'
}

export type MoveButtonKey = 'accept' | 'decline' | 'answerEach' | 'reviewDates' | 'ok' | 'cantMakeIt' | 'viewLesson' | 'viewClass'

export const MOVE_STALE_COPY = {
  changed: 'The request changed. Check it again.',
  datesLeft: 'The request changed. Review the {n} dates that are left.',
  answered: 'This request was already answered or replaced.',
  cancelled: 'This booking was cancelled. Nothing changed.',
} as const

export const MOVE_CONFLICT_REASONS = [
  'version_changed',
  'players_changed',
  'price_changed',
  'time_changed',
  'refund_changed',
  'request_ended',
  'request_replaced',
  'already_answered',
  'booking_cancelled',
  'session_started',
  'too_late_to_ask',
  'clash',
  'same_class_overlap',
] as const

export function moveConflictNotice(reason: string, shownDates: number, currentDates: number): string {
  if (reason === 'request_ended' || reason === 'request_replaced' || reason === 'already_answered') return MOVE_STALE_COPY.answered
  if (reason === 'booking_cancelled') return MOVE_STALE_COPY.cancelled
  if (currentDates > 0 && currentDates < shownDates) return MOVE_STALE_COPY.datesLeft.replace('{n}', String(currentDates))
  return MOVE_STALE_COPY.changed
}

export function movePendingPlayers(card: MoveCard): MovePlayer[] {
  return card.players.filter((p) => p.answer === 'pending')
}

export function moveToldPlayers(card: MoveCard): MovePlayer[] {
  return card.players.filter((p) => p.answer === 'told' || p.answer === 'pending')
}

export function moveSingleAnswer(card: MoveCard): MovePlayer | null {
  if (!card.allowed.includes('answer')) return null
  const pending = movePendingPlayers(card).filter((p) => p.allowed.includes('answer'))
  return pending.length === 1 ? pending[0]! : null
}

export function moveAnswersBody(card: MoveCard, picks: MovePick[]): { version: string; answers: { playerId: string; choice: 'yes' | 'no' }[] } {
  return { version: card.version, answers: picks.map((p) => ({ playerId: p.playerId, choice: p.choice })) }
}

export function moveCoachAnswerBody(card: MoveCard, choice: 'yes' | 'no'): { version: string; choice: 'yes' | 'no' } {
  return { version: card.version, choice }
}

export function moveOkBody(card: MoveCard, playerIds: string[]): { version: string; playerIds: string[] } {
  return { version: card.version, playerIds: [...playerIds] }
}

export function moveCantMakeItBody(card: MoveCard, playerIds: string[], extras?: { reasonKey?: string; note?: string }): {
  version: string
  playerIds: string[]
  reasonKey?: string
  note?: string
} {
  return { version: card.version, playerIds: [...playerIds], ...(extras?.reasonKey ? { reasonKey: extras.reasonKey } : {}), ...(extras?.note ? { note: extras.note } : {}) }
}

export function moveRefundCents(card: MoveCard, playerIds: readonly string[]): number {
  const wanted = new Set(playerIds)
  return card.dates.flatMap((d) => d.bookings).filter((b) => wanted.has(b.playerId)).reduce((sum, b) => sum + b.back.totalCents, 0)
}

export function moveFirstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name
}

export function isMoveCard(value: unknown): value is MoveCard {
  if (typeof value !== 'object' || value === null) return false
  const card = value as Record<string, unknown>
  return typeof card.changeId === 'string' && typeof card.version === 'string' && Array.isArray(card.dates) && Array.isArray(card.players)
}

export function moveOf(value: unknown): MoveCard | null {
  if (typeof value !== 'object' || value === null) return null
  const holder = value as Record<string, unknown>
  if (isMoveCard(holder.moveRequest)) return holder.moveRequest
  if (isMoveCard(holder.change)) return holder.change
  return null
}

export function moveConflictCard(error: unknown): { reason: string; card: MoveCard } | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null
  const reason = (error.details as Record<string, unknown> | undefined)?.reason
  const card = (error.details as Record<string, unknown> | undefined)?.card
  if (typeof reason !== 'string' || !(MOVE_CONFLICT_REASONS as readonly string[]).includes(reason)) return null
  if (!isMoveCard(card)) return null
  return { reason, card }
}

export interface MovePaths {
  detail: string | null
  sheet: string | null
  decline: string | null
  cantMakeIt: string | null
}

export interface MoveViewer {
  isCoach: boolean
}

export interface MoveDeps {
  post: (path: string, body: Record<string, unknown>) => Promise<unknown>
  push: (path: string) => void
  conflict: (reason: string, card: MoveCard) => void
}

export type MoveResult =
  | { status: 'posted'; card: MoveCard | null; moved: boolean }
  | { status: 'conflict' }
  | { status: 'navigated' }
  | { status: 'omitted' }

const postedOf = (answer: unknown): { card: MoveCard | null; moved: boolean } => {
  if (typeof answer !== 'object' || answer === null) return { card: null, moved: false }
  const record = answer as Record<string, unknown>
  return {
    card: isMoveCard(record.card) ? record.card : isMoveCard(record) ? record as unknown as MoveCard : null,
    moved: Array.isArray(record.movedDates) ? record.movedDates.length > 0 : false,
  }
}

export function moveInlineDecline(card: MoveCard): boolean {
  return card.kind === 'one_on_one' && card.ifDeclined !== 'cancel'
}

export function moveCoachAnswer(card: MoveCard, viewer: MoveViewer): boolean {
  return viewer.isCoach && card.askedBy === 'player' && (card.coachAnswer === 'pending' || card.coachAnswer === null) && card.allowed.includes('answer')
}

export async function postMoveAnswers(
  card: MoveCard,
  choice: 'yes' | 'no',
  playerIds: readonly string[],
  viewer: MoveViewer,
  deps: MoveDeps,
): Promise<MoveResult> {
  const answersUrl = `/v1/move-requests/${card.changeId}/answers`
  try {
    const answer = moveCoachAnswer(card, viewer)
      ? await deps.post(`/v1/coach/move-requests/${card.changeId}/answer`, moveCoachAnswerBody(card, choice))
      : await deps.post(answersUrl, moveAnswersBody(card, playerIds.map((playerId) => ({ playerId, choice }))))
    const { card: current, moved } = postedOf(answer)
    return { status: 'posted', card: current, moved }
  } catch (error) {
    const conflict = moveConflictCard(error)
    if (!conflict) throw error
    deps.conflict(conflict.reason, conflict.card)
    return { status: 'conflict' }
  }
}

export async function performMoveButton(
  card: MoveCard,
  key: MoveButtonKey,
  playerIds: readonly string[],
  paths: MovePaths,
  viewer: MoveViewer,
  deps: MoveDeps,
): Promise<MoveResult> {
  const postAnswers = (choice: 'yes' | 'no'): Promise<MoveResult> => postMoveAnswers(card, choice, playerIds, viewer, deps)
  switch (key) {
    case 'accept':
      return postAnswers('yes')
    case 'decline':
      if (moveCoachAnswer(card, viewer)) return postAnswers('no')
      if (!moveInlineDecline(card)) {
        if (!paths.decline) return { status: 'omitted' }
        deps.push(paths.decline)
        return { status: 'navigated' }
      }
      return postAnswers('no')
    case 'ok':
      try {
        const answer = await deps.post(`/v1/move-requests/${card.changeId}/ok`, moveOkBody(card, [...playerIds]))
        const { card: current } = postedOf(answer)
        return { status: 'posted', card: current, moved: false }
      } catch (error) {
        const conflict = moveConflictCard(error)
        if (!conflict) throw error
        deps.conflict(conflict.reason, conflict.card)
        return { status: 'conflict' }
      }
    case 'cantMakeIt':
    case 'answerEach':
    case 'reviewDates': {
      const path = key === 'cantMakeIt' ? paths.cantMakeIt : paths.sheet
      if (!path) return { status: 'omitted' }
      deps.push(path)
      return { status: 'navigated' }
    }
    case 'viewLesson':
    case 'viewClass':
      if (!paths.detail) return { status: 'omitted' }
      deps.push(paths.detail)
      return { status: 'navigated' }
  }
}

export function movePlayerNames(card: MoveCard, playerIds: readonly string[]): string[] {
  return playerIds.map((id) => {
    const found = card.players.find((p) => p.playerId === id)?.name
    return found ? moveFirstName(found) : 'You'
  })
}

export function declineToastText(kind: MoveKind, askerFirst: string, oldHeadline: string | null, moved: boolean, ended: boolean, declinedNames: string[]): string {
  if (kind === 'one_on_one') return oldHeadline ? `Declined. It stays at ${oldHeadline}. ${askerFirst} is told.` : 'Declined.'
  if (moved) return declinedNames.length ? `Declined. The class moved without ${declinedNames.join(' and ')}.` : 'Declined.'
  if (!ended) return `Declined. ${askerFirst} is told.`
  return oldHeadline ? `Declined. The class stays at ${oldHeadline}.` : 'Declined.'
}

export function moveAnswerPath(card: MoveCard): string {
  return `/moves/${card.changeId}/answers`
}

export function moveDeclinePath(card: MoveCard, playerId: string): string {
  return `/moves/${card.changeId}/answers?choice=no&player=${encodeURIComponent(playerId)}`
}

export function moveCantMakeItPath(card: MoveCard, playerIds: readonly string[]): string {
  return playerIds.length === 1
    ? `/moves/${card.changeId}/cant-make-it?player=${encodeURIComponent(playerIds[0]!)}`
    : `/moves/${card.changeId}/cant-make-it`
}

export function moveDetailPath(card: MoveCard, viewer: MoveViewer): string | null {
  if (viewer.isCoach) {
    const id = card.dates[0]?.sessionId ?? card.dates[0]?.dayId
    return id ? `/sessions/${id}` : null
  }
  const booking = card.dates.flatMap((d) => d.bookings)[0]
  if (booking?.bookingId) return `/b/${booking.bookingId}`
  if (booking?.registrationId) return `/r/${booking.registrationId}`
  return null
}
