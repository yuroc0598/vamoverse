import { z } from 'zod'
import { addDays, todayIn, weekdayOf, zonedParts } from '@/lib/time'
import { HOURS_COPY } from '@/lib/format'
import { maybeOne, tx, type Db } from '../../db'
import { fail } from '../../errors'
import { isoDate } from '../../schemas'
import { blocksBetween } from '../providers/hours'
import { listCourts, type Court } from '../providers/courts'
import { providerTimeZone } from '../providers/profile'
import { regDaysSql } from '../events/coverage'
import { busyBetween } from '../schedule/offerings'
import { ambiguousOffset, dayBounds, wallToInstant } from './wall'

const MAX_DAYS = 42
const MINUTE = 60_000

export const ROLES = ['private', 'hitting'] as const
export type Role = typeof ROLES[number]

export const availabilityDaysInput = z.object({ from: isoDate, to: isoDate, role: z.enum(ROLES).optional(), chatBoundary: z.unknown().optional() })

type Prerequisite = 'length_missing' | 'role_required'
type Unknown = Prerequisite | 'rules_overlap' | 'time_off_clock_change'

interface Interval { start: number; end: number }

interface HourRule { id: string | null; weekday: number; startTime: string; endTime: string; courtId: string | null; courtExplicit: boolean; startsOn: string | null }

interface OnceRow { id: string; onDate: string; startTime: string; endTime: string; courtId: string | null; courtExplicit: boolean }

interface ActiveRow { ruleRef: string; recurrence: 'weekly' | 'once'; startTime: string; endTime: string; courtId: string | null; courtExplicit: boolean }

export interface Fragment {
  fragmentId: string
  startsAt: string
  endsAt: string
  startTime: string
  endTime: string
  startOffset: string | null
  endOffset: string | null
  clipped: boolean
  bookable: boolean
}

export interface CourtResolution { intent: 'default' | 'explicit'; state: 'resolved' | 'unavailable' | 'none_listed'; id: string | null; name: string | null }

export interface Occurrence {
  key: string
  ruleRef: string
  recurrence: 'weekly' | 'once'
  collapsed: boolean
  source: { startsAt: string; endsAt: string; startTime: string; endTime: string; startOffset: string | null; endOffset: string | null }
  court: CourtResolution
  fragments: Fragment[]
}

export interface OccupiedSpan { startsAt: string; endsAt: string; startsBeforeDay: boolean; endsAfterDay: boolean; startOffset: string | null; endOffset: string | null }

export interface BusySpan extends OccupiedSpan { id: string; label: string; weekly: boolean }

export interface AvailabilityDay {
  date: string
  weekday: number
  past: boolean
  state: 'known' | 'unknown'
  unknownBecause: Unknown | null
  writable: boolean
  blockable: boolean
  startsAt: string
  endsAt: string
  occurrences: Occurrence[]
  busy: BusySpan[]
  occupied: OccupiedSpan[]
}

export interface AvailabilityRead {
  timezone: string
  asOf: string
  revision: number
  role: Role | null
  prerequisite: { step: 'offer'; reason: Prerequisite; role: Role | null } | null
  minimum: { role: Role | null; minutes: number | null; privateMinutes: number | null; hittingMinutes: number | null }
  gapMinutes: number
  courts: { state: 'known' | 'confirmed_empty'; orderedBy: 'name'; list: { id: string; name: string }[] }
  capabilities: Record<'create' | 'edit' | 'remove' | 'block', { allowed: boolean; blockedBy: string[] }>
  days: AvailabilityDay[]
}

interface ProviderRow { revision: string; userId: string; offersCoaching: boolean; offersHitting: boolean; privateMinutes: number | null; hittingMinutes: number | null; gapMinutes: number }

export function resolveRole(provider: ProviderRow, asked: Role | undefined): { role: Role | null; unknown: Prerequisite | null } {
  if (asked === 'private' && !provider.offersCoaching) throw fail.badRequest('You don’t offer that.', { reason: 'role_not_offered', field: 'role' })
  if (asked === 'hitting' && !provider.offersHitting) throw fail.badRequest('You don’t offer that.', { reason: 'role_not_offered', field: 'role' })
  const role = asked ?? (provider.offersCoaching && provider.offersHitting ? null : provider.offersCoaching ? 'private' : provider.offersHitting ? 'hitting' : null)
  if (!role) return { role: null, unknown: 'role_required' }
  const minutes = role === 'private' ? provider.privateMinutes : provider.hittingMinutes
  return { role, unknown: minutes === null ? 'length_missing' : null }
}

function subtract(spans: Interval[], cut: Interval): Interval[] {
  return spans.flatMap((s) => cut.start >= s.end || cut.end <= s.start ? [s] : [{ start: s.start, end: Math.min(cut.start, s.end) }, { start: Math.max(cut.end, s.start), end: s.end }].filter((x) => x.end > x.start))
}

const iso = (ms: number) => new Date(ms).toISOString()

function courtFor(row: { courtId: string | null; courtExplicit: boolean }, courts: Court[]): CourtResolution {
  if (row.courtId || row.courtExplicit) {
    const found = row.courtId ? courts.find((c) => c.id === row.courtId) : undefined
    return found ? { intent: 'explicit', state: 'resolved', id: found.id, name: found.name } : { intent: 'explicit', state: 'unavailable', id: null, name: null }
  }
  const first = courts[0]
  return first ? { intent: 'default', state: 'resolved', id: first.id, name: first.name } : { intent: 'default', state: 'none_listed', id: null, name: null }
}

export async function personalSpans(db: Db, userId: string, from: Date, to: Date): Promise<{ startsAt: Date; endsAt: Date }[]> {
  const lessons = await db.query<{ startsAt: Date; endsAt: Date }>(
    `SELECT s.starts_at AS "startsAt", s.ends_at AS "endsAt"
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN providers cp ON cp.id = b.provider_id JOIN players p ON p.id = b.player_id
     WHERE p.user_id = $1 AND cp.user_id <> $1 AND b.status = 'confirmed' AND s.status = 'scheduled'
       AND s.starts_at < $3 AND s.ends_at > $2`, [userId, from, to])
  const days = await db.query<{ startsAt: Date; endsAt: Date }>(
    `SELECT d.starts_at AS "startsAt", d.ends_at AS "endsAt"
     FROM event_registrations r JOIN event_options o ON o.id = r.option_id JOIN event_days d ON d.id = ANY(${regDaysSql('r', 'o')})
     JOIN events e ON e.id = r.event_id JOIN players p ON p.id = r.player_id
     WHERE p.user_id = $1 AND r.status = 'confirmed' AND d.status = 'scheduled' AND e.status IN ('published', 'completed')
       AND d.starts_at < $3 AND d.ends_at > $2`, [userId, from, to])
  return [...lessons, ...days]
}

export async function readAvailability(db: Db, providerId: string, input: z.output<typeof availabilityDaysInput>, now = new Date(), opts: { projectEmptyVirtual?: boolean } = {}): Promise<AvailabilityRead> {
  const span = Math.round((Date.parse(`${input.to}T00:00:00Z`) - Date.parse(`${input.from}T00:00:00Z`)) / 86_400_000) + 1
  if (span < 1 || span > MAX_DAYS) throw fail.badRequest(`Choose 1 to ${MAX_DAYS} days.`, { reason: 'range_invalid' })
  const zone = await providerTimeZone(db, providerId)
  const provider = (await maybeOne<ProviderRow>(db,
    `SELECT user_id AS "userId", offers_coaching AS "offersCoaching", offers_hitting AS "offersHitting", private_minutes AS "privateMinutes", hitting_minutes AS "hittingMinutes", gap_minutes AS "gapMinutes", availability_revision::text AS revision
     FROM providers WHERE id = $1`, [providerId]))!
  const { role, unknown } = resolveRole(provider, input.role)
  const minutes = role === 'private' ? provider.privateMinutes : role === 'hitting' ? provider.hittingMinutes : null
  const courts = await listCourts(db, providerId, { activeOnly: true })
  const rules = await db.query<HourRule>(
    `SELECT id, weekday, to_char(start_time, 'HH24:MI') AS "startTime", to_char(end_time, 'HH24:MI') AS "endTime", court_id AS "courtId", court_explicit AS "courtExplicit", starts_on::text AS "startsOn"
     FROM provider_hours WHERE provider_id = $1 ORDER BY weekday, start_time, id`, [providerId])
  const skips = new Set((await db.query<{ weekday: number; startTime: string; onDate: string }>(
    `SELECT weekday, to_char(rule_start_time, 'HH24:MI') AS "startTime", on_date::text AS "onDate" FROM provider_availability_skips WHERE provider_id = $1 AND on_date >= $2 AND on_date <= $3`, [providerId, input.from, input.to]))
    .map((k) => `${k.weekday}:${k.startTime}:${k.onDate}`))
  const onceRows = await db.query<OnceRow>(
    `SELECT id, on_date::text AS "onDate", to_char(start_time, 'HH24:MI') AS "startTime", to_char(end_time, 'HH24:MI') AS "endTime", court_id AS "courtId", court_explicit AS "courtExplicit"
     FROM provider_availability_once WHERE provider_id = $1 AND on_date >= $2 AND on_date <= $3 ORDER BY on_date, start_time, id`, [providerId, input.from, input.to])
  const activeOn = (date: string): ActiveRow[] => [
    ...rules.filter((r) => r.weekday === weekdayOf(date) && (!r.startsOn || date >= r.startsOn) && !skips.has(`${r.weekday}:${r.startTime}:${date}`))
      .map((r): ActiveRow => ({ ruleRef: r.id ? `r:${r.id}` : `legacy:${r.weekday}:${r.startTime}`, recurrence: 'weekly', startTime: r.startTime, endTime: r.endTime, courtId: r.courtId, courtExplicit: r.courtExplicit })),
    ...onceRows.filter((o) => o.onDate === date).map((o): ActiveRow => ({ ruleRef: `o:${o.id}`, recurrence: 'once', startTime: o.startTime, endTime: o.endTime, courtId: o.courtId, courtExplicit: o.courtExplicit })),
  ].sort((a, b) => a.startTime.localeCompare(b.startTime))
  const overlapsOn = (rows: ActiveRow[]) => rows.some((r, i) => i > 0 && r.startTime < rows[i - 1].endTime)
  const gap = provider.gapMinutes * MINUTE
  const rangeStart = dayBounds(input.from, zone).startsAt
  const rangeEnd = dayBounds(addDays(input.to, 1), zone).startsAt
  const searchFrom = new Date(rangeStart.getTime() - gap)
  const searchTo = new Date(rangeEnd.getTime() + gap)
  const own = await personalSpans(db, provider.userId, searchFrom, searchTo)
  const booked = [...(await busyBetween(db, providerId, searchFrom, searchTo, { skipEmptyVirtual: opts.projectEmptyVirtual })), ...own]
    .map((b) => ({ start: new Date(b.startsAt).getTime(), end: new Date(b.endsAt).getTime() }))
    .filter((b, i, all) => all.findIndex((x) => x.start === b.start && x.end === b.end) === i)
  const weeklyWall = new Map((await db.query<{ id: string; startsAt: Date; endsAt: Date }>(
    `SELECT id, starts_at AS "startsAt", ends_at AS "endsAt" FROM provider_time_off WHERE provider_id = $1 AND weekly`, [providerId]))
    .map((r) => {
      const a = zonedParts(new Date(r.startsAt), zone)
      const z = zonedParts(new Date(r.endsAt), zone)
      return [r.id, { start: a.time, end: z.time, days: Math.round((Date.parse(`${z.date}T00:00:00Z`) - Date.parse(`${a.date}T00:00:00Z`)) / 86_400_000) }] as const
    }))
  const unfaithful: Interval[] = []
  const timeOff = (await blocksBetween(db, providerId, searchFrom, searchTo, zone)).map((b) => {
    const start = new Date(b.startsAt).getTime()
    const end = new Date(b.endsAt).getTime()
    const wall = b.weekly ? weeklyWall.get(b.id) : undefined
    if (!wall) return { id: b.id, weekly: b.weekly, start, end, faithful: true }
    const date = zonedParts(new Date(start), zone).date
    const exactStart = wallToInstant(date, wall.start, zone).getTime()
    const exactEnd = wallToInstant(addDays(date, wall.days), wall.end, zone).getTime()
    const faithful = exactStart === start && exactEnd === end
    if (!faithful) unfaithful.push({ start: Math.min(start, exactStart) - gap, end: Math.max(end, exactEnd) + gap })
    return { id: b.id, weekly: true, start, end, faithful }
  })
  const today = todayIn(zone, now)
  const earliest = (Math.floor(now.getTime() / MINUTE) + 1) * MINUTE
  const days: AvailabilityDay[] = []
  for (let i = 0; i < span; i++) {
    const date = addDays(input.from, i)
    const bounds = dayBounds(date, zone)
    const dayStart = bounds.startsAt.getTime()
    const dayEnd = bounds.endsAt.getTime()
    const past = date < today
    const span = (b: Interval): OccupiedSpan => ({
      startsAt: iso(b.start), endsAt: iso(b.end), startsBeforeDay: b.start < dayStart, endsAfterDay: b.end > dayEnd,
      startOffset: ambiguousOffset(b.start, zone), endOffset: ambiguousOffset(b.end, zone),
    })
    const busy: BusySpan[] = timeOff.filter((b) => b.faithful && b.start < dayEnd && b.end > dayStart).map((b) => ({ id: b.id, label: HOURS_COPY.busy, weekly: b.weekly, ...span(b) }))
    const occupied = booked.filter((b) => b.start < dayEnd && b.end > dayStart).map(span)
    const base = { date, weekday: weekdayOf(date), past, startsAt: iso(dayStart), endsAt: iso(dayEnd), busy, occupied }
    const rowsToday = activeOn(date)
    const dayUnknown: Unknown | null = unknown ?? (overlapsOn(rowsToday) ? 'rules_overlap' : unfaithful.some((u) => u.start < dayEnd && u.end > dayStart) ? 'time_off_clock_change' : null)
    if (dayUnknown) {
      days.push({ ...base, writable: false, blockable: false, state: 'unknown', unknownBecause: dayUnknown, occurrences: [] })
      continue
    }
    const cuts: Interval[] = [...booked, ...timeOff.filter((b) => b.faithful)].map((b) => ({ start: b.start - gap, end: b.end + gap }))
    const occurrences: Occurrence[] = []
    if (!past) {
      for (const rule of rowsToday) {
        const start = wallToInstant(date, rule.startTime, zone).getTime()
        const end = wallToInstant(date, rule.endTime, zone).getTime()
        // Build 74 (11): on today, snap the past cut to the next 30-min
        // increment from the rule start, so a mid-block "now" reads as the
        // next bookable half hour ("3:09–8 PM" becomes "3:30–8 PM"). The
        // existing shortest-lesson filter hides the block once less time
        // remains than one lesson.
        const ruleCuts = date === today
          ? [...cuts, { start: Number.NEGATIVE_INFINITY, end: start + Math.ceil((earliest - start) / (30 * MINUTE)) * (30 * MINUTE) }]
          : cuts
        const key = `${rule.ruleRef}@${date}`
        const court = courtFor(rule, courts)
        const spans = end > start ? ruleCuts.reduce((acc, cut) => subtract(acc, cut), [{ start, end }] as Interval[]).filter((s) => s.end - s.start >= minutes! * MINUTE) : []
        const startTime = (ms: number) => new Intl.DateTimeFormat('en-GB', { timeZone: zone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).format(new Date(ms))
        occurrences.push({
          key, ruleRef: rule.ruleRef, recurrence: rule.recurrence, collapsed: end <= start,
          source: { startsAt: iso(start), endsAt: iso(end), startTime: rule.startTime, endTime: rule.endTime, startOffset: ambiguousOffset(start, zone), endOffset: ambiguousOffset(end, zone) },
          court,
          fragments: spans.map((s) => ({
            fragmentId: `f:${iso(s.start)}/${iso(s.end)}@${key}`, startsAt: iso(s.start), endsAt: iso(s.end), startTime: startTime(s.start), endTime: startTime(s.end), startOffset: ambiguousOffset(s.start, zone), endOffset: ambiguousOffset(s.end, zone),
            clipped: s.start !== start || s.end !== end, bookable: court.state === 'resolved',
          })),
        })
      }
    }
    days.push({ ...base, writable: !past && courts.length > 0, blockable: !past, state: 'known', unknownBecause: null, occurrences })
  }
  const prerequisites = [...(unknown ? [unknown] : []), ...(courts.length ? [] : ['courts_none_listed'])]
  const capability = () => ({ allowed: prerequisites.length === 0, blockedBy: [...prerequisites] })
  return {
    timezone: zone, asOf: now.toISOString(), revision: Number(provider.revision), role,
    prerequisite: unknown ? { step: 'offer', reason: unknown, role } : null,
    minimum: { role, minutes, privateMinutes: provider.privateMinutes, hittingMinutes: provider.hittingMinutes },
    gapMinutes: provider.gapMinutes,
    courts: { state: courts.length ? 'known' : 'confirmed_empty', orderedBy: 'name', list: courts.map((c) => ({ id: c.id, name: c.name })) },
    capabilities: { create: capability(), edit: capability(), remove: capability(), block: { allowed: true, blockedBy: [] } },
    days,
  }
}

export async function readAvailabilitySnapshot(providerId: string, input: z.output<typeof availabilityDaysInput>, now = new Date(), runTx: typeof tx = tx): Promise<AvailabilityRead> {
  return runTx(async (t) => {
    await t.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
    return readAvailability(t, providerId, input, now)
  })
}

export interface PublicAvailability { timezone: string; known: boolean; days: { date: string; fragments: { startsAt: string; endsAt: string; courtName: string | null }[] }[] }

export async function publicAvailability(db: Db, providerId: string, input: z.output<typeof availabilityDaysInput>, now = new Date()): Promise<PublicAvailability> {
  const read = await readAvailability(db, providerId, input, now)
  const known = read.days.every((d) => d.state === 'known')
  return {
    timezone: read.timezone, known,
    days: read.days.map((d) => ({
      date: d.date,
      fragments: d.occurrences.flatMap((o) => o.fragments.filter((f) => f.bookable).map((f) => ({ startsAt: f.startsAt, endsAt: f.endsAt, courtName: o.court.name }))).sort((a, b) => a.startsAt.localeCompare(b.startsAt)),
    })),
  }
}
