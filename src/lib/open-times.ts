import type { OpenSlot, OpenTimes } from '@/api/types.gen'
import { ApiError } from '@/lib/api'

export const OPEN_TIMES_COPY = {
  availability: 'Availability',
  emptyDay: 'No open times this day.',
  nextAvailable: 'Next available · {when}',
  linkTaken: '{coach} isn’t free then any more. Pick another time.',
  today: 'Today',
} as const

export const OPEN_TIMES_STRIP_DAYS = 42
export const OPEN_TIMES_PICK_KEY = 'vv-open-pick'

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export type OpenRole = 'private' | 'hitting'

export function resolveOpenRole(offersCoaching: boolean, offersHitting: boolean): OpenRole | null {
  if (offersCoaching) return 'private'
  if (offersHitting) return 'hitting'
  return null
}

export function kindTitle(role: OpenRole | null): string {
  return role === 'hitting' ? 'Paid hitting' : 'Private lesson'
}

function parseDay(date: string): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!match) return null
  return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) }
}

function addDaysCivil(date: string, n: number): string | null {
  const p = parseDay(date)
  if (!p) return null
  const t = new Date(Date.UTC(p.y, p.m - 1, p.d + n))
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`
}

export function weekdayOf(date: string): string | null {
  const p = parseDay(date)
  if (!p) return null
  return WEEKDAYS[new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay()]
}

function monthDayOf(date: string): string | null {
  const p = parseDay(date)
  if (!p || p.m < 1 || p.m > 12) return null
  return `${MONTHS[p.m - 1]} ${p.d}`
}

export interface OpenStripDay {
  date: string
  weekday: string
  dayNumber: number
  isToday: boolean
  topLabel: string
}

export function openStrip(open: OpenTimes): OpenStripDay[] {
  const out: OpenStripDay[] = []
  for (let i = 0; i < OPEN_TIMES_STRIP_DAYS; i++) {
    const date = addDaysCivil(open.today, i)
    const weekday = date ? weekdayOf(date) : null
    const p = date ? parseDay(date) : null
    if (!date || !weekday || !p) continue
    const isToday = date === open.today
    out.push({ date, weekday, dayNumber: p.d, isToday, topLabel: isToday ? OPEN_TIMES_COPY.today : weekday })
  }
  return out
}

export const slotMs = (value: Date | string): number => new Date(value).getTime()

export function slotCourt(slot: OpenSlot): string {
  return slot.courtId ?? slot.courtName ?? ''
}

export function sameSlot(a: OpenSlot, b: OpenSlot): boolean {
  return slotMs(a.startsAt) === slotMs(b.startsAt) && slotMs(a.endsAt) === slotMs(b.endsAt) && slotCourt(a) === slotCourt(b)
}

export function findSlot(open: OpenTimes, slot: OpenSlot): OpenSlot | null {
  for (const day of open.days) {
    const hit = day.slots.find((s) => sameSlot(s, slot))
    if (hit) return hit
  }
  return null
}

export function slotForPlayer(open: OpenTimes, slot: OpenSlot): OpenSlot | null {
  return open.canBook.ok ? findSlot(open, slot) : slot
}

export function slotPlayerFor(playerId: string | null, selfId: string | null): string | null {
  return playerId && playerId !== selfId ? playerId : null
}

export function createSlotRace(): { start(): number; isCurrent(gen: number): boolean } {
  let latest = 0
  return {
    start(): number { latest += 1; return latest },
    isCurrent(gen: number): boolean { return gen === latest },
  }
}

export function openSlots(open: OpenTimes, date: string): OpenSlot[] {
  return [...(open.days.find((d) => d.date === date)?.slots ?? [])].sort((a, b) => slotMs(a.startsAt) - slotMs(b.startsAt))
}

export function hasAnySlots(open: OpenTimes): boolean {
  return open.days.some((d) => d.slots.length > 0)
}

function zoneOffsetMs(zone: string, epochMs: number): number {
  const dtf = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
  const parts = Object.fromEntries(dtf.formatToParts(new Date(epochMs)).map((p) => [p.type, p.value]))
  const wall = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour) % 24, Number(parts.minute), Number(parts.second))
  return wall - epochMs
}

export function liveCutoffMs(zone: string, nowMs: number): number {
  const offset = zoneOffsetMs(zone, nowMs)
  const wall = new Date(nowMs + offset)
  const rounded = Math.ceil((wall.getUTCHours() * 60 + wall.getUTCMinutes()) / 30) * 30
  const dayStart = Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate())
  const cutoffWall = rounded >= 1440 ? dayStart + 24 * 3600_000 : dayStart + rounded * 60_000
  return cutoffWall - zoneOffsetMs(zone, cutoffWall - offset)
}

export function liveSlots(open: OpenTimes, date: string, nowMs: number): OpenSlot[] {
  const slots = openSlots(open, date)
  if (date !== open.today) return slots
  const cutoff = liveCutoffMs(open.timezone, nowMs)
  return slots.filter((s) => slotMs(s.startsAt) >= cutoff)
}

export function openHeading(date: string, today: string): string {
  const weekday = weekdayOf(date)
  const monthDay = monthDayOf(date)
  if (!weekday || !monthDay) return date
  const text = `${weekday}, ${monthDay}`
  return date === today ? `${OPEN_TIMES_COPY.today} · ${text}` : text
}

export function openTimeOf(value: Date | string, zone: string): string {
  const dtf = new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit', hour12: true })
  const parts = Object.fromEntries(dtf.formatToParts(new Date(value)).map((p) => [p.type, p.value]))
  const hour = Number(parts.hour)
  return `${hour}:${parts.minute} ${parts.dayPeriod?.toUpperCase() ?? ''}`.trim()
}

export function slotRow(slot: OpenSlot, zone: string): string {
  const minutes = Math.round((slotMs(slot.endsAt) - slotMs(slot.startsAt)) / 60000)
  return `${openTimeOf(slot.startsAt, zone)} · ${minutes} min · ${slot.priceText}`
}

export interface OpenNextAvailable {
  date: string
  label: string
}

export function nextAvailable(open: OpenTimes, selected: string, nowMs: number): OpenNextAvailable | null {
  if (liveSlots(open, selected, nowMs).length > 0) return null
  const date = open.nextAvailableDate
  if (!date || date === selected) return null
  const weekday = weekdayOf(date)
  const monthDay = monthDayOf(date)
  if (!weekday || !monthDay) return null
  return { date, label: OPEN_TIMES_COPY.nextAvailable.replace('{when}', `${weekday}, ${monthDay}`) }
}

export function conflictNextDate(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.code !== 'conflict' || error.reason !== 'time_unavailable') return null
  return typeof error.details.nextAvailableDate === 'string' ? error.details.nextAvailableDate : null
}

export interface OpenPick {
  selected: string
  picked: string | null
  linkMissed: boolean
}

export function matchPick(open: OpenTimes, params: { date?: string | null; slot?: string | null; startsAt?: string | null }): OpenPick {
  const { date, slot, startsAt } = params
  const selected = date && openStrip(open).some((d) => d.date === date) ? date : open.today
  const match = (slot || startsAt)
    ? open.days.flatMap((d) => d.slots).find((s) => (slot && s.slotToken === slot) || (startsAt && new Date(s.startsAt).toISOString() === startsAt))
    : undefined
  return { selected, picked: match?.slotToken ?? null, linkMissed: Boolean((slot || startsAt) && !match) }
}

export function slotCancelSentence(quote: { terms?: { sentences?: Record<string, string> } } & object, method: string | null, kidFirstName: string | null): string | null {
  if (!method) return null
  const server = quote.terms?.sentences?.[method]
  if (!server) return null
  return kidFirstName ? `${server} ${kidFirstName} has no login. Only you can change or cancel this booking.` : server
}

export function slotPrepaidSentence(quote: { terms?: { sentences?: Record<string, string> } } & object, kidFirstName: string | null): string | null {
  return slotCancelSentence(quote, 'prepaid', kidFirstName)
}

export function slotHowToPay(quote: { howToPay?: import('@/api/types.gen').HowToPay | null } & object): import('@/api/types.gen').HowToPay | null {
  return quote.howToPay ?? null
}
