import { dayFrame, elapsedMin, elapsedOfWall, passOf, type DayFrame } from './frame'
import { parseInstant } from './instant'
import type { PendingMoveInfo } from '../calendar-scope'

export type GridItemKind = 'lesson' | 'group' | 'hitting' | 'camp' | 'tournament' | 'event' | 'booking' | 'busy'

export type Clipped = 'start' | 'end' | 'both' | null

export interface GridItem {
  id: string
  kind: GridItemKind
  label: string
  title: string
  startMin: number
  endMin: number
  cancelled: boolean
  href: string | null
  status: string | null
  startsAt: string
  endsAt: string
  pass: 1 | 2 | null
  clipped: Clipped
  side?: string | null
  kid?: string | null
  state?: string | null
  pay?: string | null
  entryId?: string | null
  entryIds?: string[] | null
  pendingMove?: PendingMoveInfo | null
}

export const BUSY_LABEL = 'Busy'

export interface ItemLike {
  id: string
  kind: 'lesson' | 'group_lesson' | 'hitting' | 'camp' | 'tournament' | 'booking'
  title: string
  startsAt: Date | string
  endsAt: Date | string
  cancelled: boolean
  statusLabel?: string | null
  side?: string | null
  kid?: string | null
  state?: string | null
  pay?: string | null
  entryId?: string | null
  entryIds?: string[] | null
  pendingMove?: PendingMoveInfo | null
}

export interface BlockLike {
  id: string
  occurrenceId?: string | null
  startsAt: Date | string
  endsAt: Date | string
}

const KIND: Record<ItemLike['kind'], GridItemKind> = {
  lesson: 'lesson', group_lesson: 'group', hitting: 'hitting', camp: 'camp', tournament: 'tournament', booking: 'booking',
}

type Placed = { kind: 'inside'; startMin: number; endMin: number; clipped: Clipped } | { kind: 'outside' } | { kind: 'invalid' }

function place(frame: DayFrame, startsAt: unknown, endsAt: unknown): Placed {
  const s = parseInstant(startsAt)
  const e = parseInstant(endsAt)
  if (!frame.supported || s === null || e === null || !(e > s)) return { kind: 'invalid' }
  if (e <= frame.startMs || s >= frame.endMs) return { kind: 'outside' }
  const startMin = Math.max(0, elapsedMin(frame, s === null ? 0 : new Date(s)))
  const endMin = Math.min(frame.lengthMin, elapsedMin(frame, new Date(e)))
  const clipped: Clipped = s < frame.startMs && e > frame.endMs ? 'both' : s < frame.startMs ? 'start' : e > frame.endMs ? 'end' : null
  return { kind: 'inside', startMin, endMin, clipped }
}

export const iso = (value: unknown): string => new Date(parseInstant(value) as number).toISOString()

const busyKey = (block: BlockLike, startsAtIso: string): string => (block.occurrenceId ? `busy:${block.id}#${block.occurrenceId}` : `busy:${block.id}@${startsAtIso}`)

function toItem(frame: DayFrame, item: ItemLike, placed: Extract<Placed, { kind: 'inside' }>, hrefOf: (item: ItemLike) => string | null): GridItem {
  return {
    id: item.id, kind: KIND[item.kind], label: item.title, title: item.title, cancelled: item.cancelled, href: hrefOf(item), status: item.statusLabel ?? null, side: item.side ?? null, kid: item.kid ?? null, state: item.state ?? null, pay: item.pay ?? null, entryId: item.entryId ?? null, entryIds: item.entryIds ?? null, pendingMove: item.pendingMove ?? null,
    startsAt: iso(item.startsAt), endsAt: iso(item.endsAt), pass: passOf(frame, placed.startMin), startMin: placed.startMin, endMin: placed.endMin, clipped: placed.clipped,
  }
}

function toBusy(frame: DayFrame, block: BlockLike, placed: Extract<Placed, { kind: 'inside' }>): GridItem {
  const startsAt = iso(block.startsAt)
  return {
    id: busyKey(block, startsAt), kind: 'busy', label: BUSY_LABEL, title: BUSY_LABEL, cancelled: false, href: null, status: null,
    startsAt, endsAt: iso(block.endsAt), pass: passOf(frame, placed.startMin), startMin: placed.startMin, endMin: placed.endMin, clipped: placed.clipped,
  }
}


export type Availability =
  | { state: 'unknown' }
  | { state: 'empty' }
  | { state: 'known'; fragments: { key: string; startsAt: Date | string; endsAt: Date | string }[] }

export const UNKNOWN: Availability = { state: 'unknown' }

export type AvailabilityStatus = 'known' | 'empty' | 'unknown' | 'invalid'

export function availabilityStatus(availability: unknown, frame?: DayFrame): AvailabilityStatus {
  if (availability === undefined || availability === null) return 'unknown'
  if (typeof availability !== 'object') return 'invalid'
  const a = availability as { state?: unknown; fragments?: unknown }
  if (a.state === 'unknown') return 'unknown'
  if (a.state === 'empty') return 'empty'
  if (a.state !== 'known' || !Array.isArray(a.fragments)) return 'invalid'
  if (a.fragments.length === 0) return 'empty'
  const keys = new Set<string>()
  for (const f of a.fragments as { key?: unknown; startsAt?: unknown; endsAt?: unknown }[]) {
    if (!f || typeof f.key !== 'string' || !f.key || keys.has(f.key)) return 'invalid'
    keys.add(f.key)
    const p = frame ? place(frame, f.startsAt, f.endsAt) : null
    if (frame ? p!.kind !== 'inside' : !(parseInstant(f.startsAt) !== null && parseInstant(f.endsAt) !== null && (parseInstant(f.endsAt) as number) > (parseInstant(f.startsAt) as number))) return 'invalid'
  }
  return 'known'
}

export interface Span { key: string; startMin: number; endMin: number; clipped: Clipped }

export function availableSpans(frame: DayFrame, availability: unknown): Span[] {
  if (availabilityStatus(availability, frame) !== 'known') return []
  return (availability as Extract<Availability, { state: 'known' }>).fragments.flatMap((fragment) => {
    const p = place(frame, fragment.startsAt, fragment.endsAt)
    return p.kind === 'inside' ? [{ key: fragment.key, startMin: p.startMin, endMin: p.endMin, clipped: p.clipped }] : []
  })
}

export type DayStatus = 'ok' | 'unsupported' | 'mismatch' | 'partial' | 'invalid'

export interface DayModel {
  date: string
  timeZone: string
  frame: DayFrame
  status: DayStatus
  items: GridItem[]
  busy: GridItem[]
  outside: number
  outsideBy: { items: number; busy: number }
  clipped: number
  availability: { status: AvailabilityStatus; spans: Span[] }
}

export interface DayBounds { startsAt: unknown; endsAt: unknown }

export function buildDay(input: {
  date: string
  timeZone: string
  bounds: DayBounds
  items: ItemLike[]
  blocks: BlockLike[]
  availability: unknown
  hrefOf?: (item: ItemLike) => string | null
}): DayModel {
  const frame = dayFrame(input.date, input.timeZone)
  const empty = { status: 'unknown' as AvailabilityStatus, spans: [] as Span[] }
  const none = { items: 0, busy: 0 }
  const closed = (status: DayStatus, outsideBy = none, outside = 0): DayModel => ({ date: input.date, timeZone: input.timeZone, frame, status, items: [], busy: [], outside, outsideBy, clipped: 0, availability: empty })
  if (!frame.supported) return closed('unsupported')
  const startsAt = parseInstant(input.bounds?.startsAt)
  const endsAt = parseInstant(input.bounds?.endsAt)
  if (startsAt === null || endsAt === null) return closed('invalid')
  if (startsAt !== frame.startMs || endsAt !== frame.endMs) return closed('mismatch')
  const hrefOf = input.hrefOf ?? (() => null)
  const items: GridItem[] = []
  const busy: GridItem[] = []
  const outsideBy = { items: 0, busy: 0 }
  let invalid = 0
  const live = input.items.filter((i) => !i.cancelled)
  for (const item of live) {
    const p = place(frame, item.startsAt, item.endsAt)
    if (p.kind === 'inside') items.push(toItem(frame, item, p, hrefOf))
    else if (p.kind === 'outside') outsideBy.items += 1
    else invalid += 1
  }
  for (const block of input.blocks) {
    const p = place(frame, block.startsAt, block.endsAt)
    if (p.kind === 'inside') busy.push(toBusy(frame, block, p))
    else if (p.kind === 'outside') outsideBy.busy += 1
    else invalid += 1
  }
  const outside = outsideBy.items + outsideBy.busy
  if (invalid > 0) return closed('invalid', outsideBy, outside)
  if ((live.length > 0 && items.length === 0) || (input.blocks.length > 0 && busy.length === 0)) return closed('mismatch', outsideBy, outside)
  if (outside > 0) return closed('partial', outsideBy, outside)
  const availabilityState = availabilityStatus(input.availability, frame)
  return {
    date: input.date, timeZone: input.timeZone, frame, status: 'ok', items, busy, outside: 0, outsideBy, clipped: [...items, ...busy].filter((i) => i.clipped).length,
    availability: { status: availabilityState, spans: availableSpans(frame, input.availability) },
  }
}


export function detailBlockers(model: DayModel, modeOf: (item: GridItem) => 'inline' | 'wrap' | 'detail'): string[] {
  return [...model.items, ...model.busy].filter((i) => !i.href && modeOf(i) === 'detail').map((i) => i.id)
}

export interface Lane { id: string; lane: number; lanes: number }

export function assignLanes(items: { id: string; startMin: number; endMin: number }[]): Map<string, Lane> {
  const sorted = [...items].sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin || a.id.localeCompare(b.id))
  const out = new Map<string, Lane>()
  let cluster: typeof sorted = []
  let clusterEnd = -1
  const flush = () => {
    const laneEnds: number[] = []
    const placed = cluster.map((item) => {
      let lane = laneEnds.findIndex((end) => end <= item.startMin)
      if (lane === -1) { lane = laneEnds.length; laneEnds.push(item.endMin) } else laneEnds[lane] = item.endMin
      return { id: item.id, lane }
    })
    for (const p of placed) out.set(p.id, { id: p.id, lane: p.lane, lanes: laneEnds.length })
    cluster = []
    clusterEnd = -1
  }
  for (const item of sorted) {
    if (cluster.length && item.startMin >= clusterEnd) flush()
    cluster.push(item)
    clusterEnd = Math.max(clusterEnd, item.endMin)
  }
  if (cluster.length) flush()
  return out
}

export function visibleRange(frame: DayFrame, spans: { startMin: number; endMin: number }[]): { fromMin: number; toMin: number } {
  if (!frame.supported) return { fromMin: 0, toMin: 0 }
  const lo = elapsedOfWall(frame, '07:00')
  const hi = elapsedOfWall(frame, '21:00')
  if (!spans.length) return { fromMin: lo, toMin: hi }
  const first = Math.min(...spans.map((s) => s.startMin))
  const last = Math.max(...spans.map((s) => s.endMin))
  const fromMin = Math.max(0, Math.min(lo, Math.floor((first - 60) / 60) * 60))
  const toMin = Math.min(frame.lengthMin, Math.max(hi, Math.ceil((last + 60) / 60) * 60))
  return { fromMin, toMin }
}
