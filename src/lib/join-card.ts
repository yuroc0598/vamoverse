import { instantText } from '@/lib/instant-text'
import { ApiError } from '@/lib/api'

export type JoinState = 'open' | 'accepted' | 'waitlisted' | 'declined' | 'withdrawn' | 'ended' | 'superseded'
export type JoinButtonKey = 'accept' | 'add_to_waitlist' | 'decline' | 'take_back'

export interface JoinKlass {
  sessionId: string
  title: string
  startsAt: string
  endsAt: string
  place: string | null
  priceCents: number
  spotsLeft: number
  capacity: number
  booked: number
  offeredHeld: number
}

export interface JoinPlayer {
  playerId: string | null
  name: string
  level: string | null
  levelNote: string | null
  photoUrl: string | null
  payerName: string | null
  payerIsOther: boolean
}

export interface JoinChange {
  field: 'price' | 'time' | 'place'
  old: number | string | null
  new: number | string | null
}

export interface JoinCard {
  requestId: string
  version: string
  requestedAt: string
  state: JoinState
  player: JoinPlayer
  askedBy: { userId: string; name: string } | null
  coachName: string
  klass: JoinKlass
  levelNeeds: string | null
  position: number | null
  waitingCount: number
  changedNote: string | null
  changes: JoinChange[]
  hasChanges: boolean
  acceptAllowed: boolean
  overLimitWouldMake: number | null
  allowed: string[]
  endReason: string | null
}

const STATES: JoinState[] = ['open', 'accepted', 'waitlisted', 'declined', 'withdrawn', 'ended', 'superseded']

const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null)
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

export function joinOf(value: unknown): JoinCard | null {
  if (typeof value !== 'object' || value === null) return null
  const raw = value as Record<string, unknown>
  const requestId = text(raw.requestId)
  const version = text(raw.version)
  const state = text(raw.state)
  const player = raw.player as Record<string, unknown> | null
  const klass = raw.klass as Record<string, unknown> | null
  if (!requestId || !version || !state || !STATES.includes(state as JoinState)) return null
  if (typeof player !== 'object' || player === null || !text(player.name)) return null
  if (typeof klass !== 'object' || klass === null || !text(klass.sessionId) || !text(klass.title)) return null
  const priceCents = num(klass.priceCents)
  const spotsLeft = num(klass.spotsLeft)
  const capacity = num(klass.capacity)
  const booked = num(klass.booked)
  if (priceCents === null || spotsLeft === null || capacity === null || booked === null) return null
  const askedBy = raw.askedBy as Record<string, unknown> | null
  const askedName = typeof askedBy === 'object' && askedBy !== null ? text(askedBy.name) : null
  return {
    requestId,
    version,
    requestedAt: instantText(raw.requestedAt) ?? '',
    state: state as JoinState,
    player: {
      playerId: text(player.playerId),
      name: text(player.name) ?? '',
      level: text(player.level),
      levelNote: text(player.levelNote),
      photoUrl: text(player.photoUrl),
      payerName: text(player.payerName),
      payerIsOther: player.payerIsOther === true,
    },
    askedBy: askedName ? { userId: text(askedBy!.userId) ?? '', name: askedName } : null,
    coachName: text(raw.coachName) ?? '',
    klass: {
      sessionId: text(klass.sessionId) ?? '',
      title: text(klass.title) ?? '',
      startsAt: instantText(klass.startsAt) ?? '',
      endsAt: instantText(klass.endsAt) ?? '',
      place: text(klass.place),
      priceCents,
      spotsLeft,
      capacity,
      booked,
      offeredHeld: num(klass.offeredHeld) ?? 0,
    },
    position: num(raw.position),
    waitingCount: num(raw.waitingCount) ?? 0,
    changedNote: text(raw.changedNote),
    hasChanges: text(raw.changedNote) !== null || (Array.isArray(raw.changed) && raw.changed.length > 0),
    changes: Array.isArray(raw.changed) ? (raw.changed as unknown[]).flatMap((c): JoinChange[] => {
      if (typeof c !== 'object' || c === null) return []
      const e = c as Record<string, unknown>
      const field = text(e.field)
      if (field !== 'price' && field !== 'time' && field !== 'place') return []
      const old = field === 'price' ? num(e.old) : text(e.old)
      return [{ field, old, new: field === 'price' ? num(e.new) : text(e.new) }]
    }) : [],
    levelNeeds: text(raw.levelNeeds),
    acceptAllowed: raw.acceptAllowed === true,
    overLimitWouldMake: num(raw.overLimitWouldMake),
    allowed: Array.isArray(raw.allowed) ? raw.allowed.filter((a): a is string => typeof a === 'string') : [],
    endReason: text(raw.endReason),
  }
}

export function joinFirstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name
}

export function joinPayerName(player: JoinPlayer): string {
  return player.payerIsOther && player.payerName ? player.payerName : player.name
}

export type JoinPost = (key: JoinButtonKey, body: { version: string; allowOverLimit?: boolean }) => Promise<unknown>

export async function performJoinButton(key: JoinButtonKey, card: JoinCard, post: JoinPost): Promise<{ status: 'updated'; card: JoinCard } | { status: 'overLimit' }> {
  try {
    const next = joinOf(await post(key, { version: card.version }))
    if (!next) throw new Error('Something went wrong.')
    return { status: 'updated', card: next }
  } catch (error) {
    if (error instanceof ApiError && error.reason === 'class_full') return { status: 'overLimit' }
    throw error
  }
}

export async function performJoinAcceptOverLimit(card: JoinCard, post: JoinPost): Promise<JoinCard> {
  const next = joinOf(await post('accept', { version: card.version, allowOverLimit: true }))
  if (!next) throw new Error('Something went wrong.')
  return next
}
