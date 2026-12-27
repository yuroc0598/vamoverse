import { KIND_LABELS, SESSIONS_COPY, type OfferingKind } from '@/lib/format'
import { EVENT_KIND_LABELS } from '@/lib/events-format'
import { formatDateTime, formatTime } from '@/lib/time'

// Row kinds: lessons plus per-event camp/tournament rows.
export type HubKind = OfferingKind | 'camp' | 'tournament'

const hubKindLabel = (kind: HubKind): string =>
  kind === 'camp' || kind === 'tournament' ? EVENT_KIND_LABELS[kind === 'tournament' ? 'match' : 'camp'] : KIND_LABELS[kind]

export type HubSide = 'offer' | 'play'

export type HubFlow = 'in' | 'out' | null

export interface HubRow {
  key: string
  side: HubSide
  person: string
  title: string
  sub: string
  kind: HubKind
  kindLabel: string
  when: string
  current: boolean
  // Build 82 (D#12): a cancelled booking is history no more — the row says
  // so instead of rendering as silent completed history.
  cancelled: boolean
  at: number
  monthKey: string
  monthLabel: string
  // Trailing income label, preformatted ("$50", "$150 total") or null.
  // Rows never carry raw amounts — only this label.
  trail: string | null
  // Build 83 (D): money direction for the Past Sessions badge (piggy-bank in,
  // money-out glyph out, none for free rows). Classification only, no amounts.
  flow: HubFlow
  // Build 83 (D): payer-side payment still due → dashed badge outline.
  due: boolean
  // Build 83 (D): booked player key for the parent child filter (offer rows: null).
  kid: string | null
  kids: { key: string; label: string }[]
  sessionId: string
  bookingId: string | null
  registrationId: string | null
}

export interface HubSession {
  id: string
  startsAt: string | Date
  endsAt: string | Date
  seatsTaken: number
  timezone: string
}

// "Fri, Dec 18 · 9–10 AM" (shared meridiem collapses; "2–3 PM" the same way).
export const hubWhen = (startsAt: string | Date, endsAt: string | Date, timeZone: string): string => {
  const clock = (at: string | Date) => formatTime(at, timeZone).replace(/:00[\s\u202f\u00a0]/, ' ')
  const [a, b] = [clock(startsAt), clock(endsAt)]
  const range = a.slice(-2) === b.slice(-2) ? `${a.slice(0, -3)}–${b}` : `${a}–${b}`
  return `${formatDateTime(startsAt, timeZone, { weekday: 'short', month: 'short', day: 'numeric', hour: undefined, minute: undefined })} · ${range}`
}

export const hubWhenLine = (startsAt: string | Date, endsAt: string | Date, timeZone: string, current: boolean): string => {
  const when = hubWhen(startsAt, endsAt, timeZone)
  return current ? SESSIONS_COPY.next.replace('{when}', when) : when
}

export const hubCurrent = (endsAt: string | Date, now: number): boolean => new Date(endsAt).getTime() > now

export const hubMonth = (startsAt: string | Date, timeZone: string): { key: string; label: string } => {
  const at = startsAt instanceof Date ? startsAt : new Date(startsAt)
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit' }).formatToParts(at)
  const year = parts.find((p) => p.type === 'year')?.value ?? ''
  const month = parts.find((p) => p.type === 'month')?.value ?? ''
  return { key: `${year}-${month}`, label: new Intl.DateTimeFormat('en-US', { timeZone, month: 'long', year: 'numeric' }).format(at) }
}

export const joinNames = (names: string[]): string =>
  names.length <= 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`

// One row per session (native semantics): 1:1 rows name the counterpart,
// group and unbooked rows name the title. The trailing label is income-only
// ("$50", "$150 total"); raw amounts live one tap deeper on detail.
export function sessionRow(side: HubSide, key: string, person: string, kind: HubKind, session: HubSession, trail: string | null, bookingId: string | null, now: number, opts?: { cancelled?: boolean; flow?: HubFlow; due?: boolean; kid?: string | null; kids?: { key: string; label: string }[]; title?: string; sub?: string; registrationId?: string | null }): HubRow {
  const current = hubCurrent(session.endsAt, now)
  const cancelled = opts?.cancelled ?? false
  const when = hubWhenLine(session.startsAt, session.endsAt, session.timezone, current)
  const month = hubMonth(session.startsAt, session.timezone)
  return {
    key, side, person, kind,
    title: opts?.title ?? person,
    sub: opts?.sub ?? when,
    kindLabel: cancelled ? `${hubKindLabel(kind)} · Cancelled` : hubKindLabel(kind),
    when, current, cancelled, at: +new Date(session.startsAt),
    monthKey: month.key, monthLabel: month.label,
    trail, flow: opts?.flow ?? null, due: opts?.due ?? false, kid: opts?.kid ?? null, kids: opts?.kids ?? [], sessionId: session.id, bookingId, registrationId: opts?.registrationId ?? null,
  }
}

// Play-side row from a bookings.mine item: cancelled bookings surface as
// cancelled (never silent completed history). Buckets still come from the
// mine scopes (queries.ts past scope keeps cancelled rows).
export interface PlayBooking {
  id: string
  sessionId: string
  status: string
  priceCents?: number
  orderStatus?: { state: string } | null
  playerId?: string | null
  playerName?: string | null
  session: { providerName: string; kind: OfferingKind; startsAt: string | Date; endsAt: string | Date; timezone: string; title?: string }
}

export function playHubRow(b: PlayBooking, now: number): HubRow {
  return playHubRows([b], now)[0]
}

export const firstName = (name: string): string => name.trim().split(/\s+/)[0] || name

export function playHubRows(list: PlayBooking[], now: number): HubRow[] {
  const bySession = new Map<string, PlayBooking[]>()
  for (const b of list) {
    const group = bySession.get(b.sessionId) ?? []
    group.push(b)
    bySession.set(b.sessionId, group)
  }
  return [...bySession.values()].map((group) => {
    const byKid = new Map<string, PlayBooking[]>()
    for (const b of group) {
      const key = b.playerId ?? b.playerName ?? b.id
      byKid.set(key, [...(byKid.get(key) ?? []), b])
    }
    const deciding = [...byKid.values()].map((bookings) => bookings.find((b) => b.status !== 'cancelled' && b.status !== 'late_cancelled') ?? bookings[0])
    const first = deciding[0]
    const coach = firstName(first.session.providerName)
    const kind = first.session.kind
    const title = kind === 'private' ? SESSIONS_COPY.privateFrom.replace('{coach}', coach) : (first.session.title ?? hubKindLabel(kind))
    const kids = deciding.map((b) => ({ key: b.playerId ?? b.playerName ?? b.id, label: firstName(b.playerName ?? '') }))
    const when = hubWhen(first.session.startsAt, first.session.endsAt, first.session.timezone)
    const sub = `${joinNames(kids.map((k) => k.label))} · ${coach} · ${when}`
    return sessionRow('play', `play:${first.id}`, coach, kind,
      { id: first.sessionId, startsAt: first.session.startsAt, endsAt: first.session.endsAt, seatsTaken: deciding.length, timezone: first.session.timezone },
      null, first.id, now,
      {
        cancelled: deciding.every((b) => b.status === 'cancelled' || b.status === 'late_cancelled'),
        flow: deciding.some((b) => (b.priceCents ?? 0) > 0) ? 'out' : null,
        due: deciding.some((b) => b.orderStatus?.state === 'due'),
        kid: first.playerId ?? first.playerName ?? null,
        kids, title, sub,
      })
  })
}

export interface PlayRegistrationDay {
  startsAt: string | Date
  endsAt: string | Date
  status?: string
}

export interface PlayRegistrationEvent {
  id: string
  kind: 'camp' | 'match'
  title: string
  timezone: string
  hosts: { name: string }[]
}

export interface PlayRegistration {
  id: string
  eventId: string
  status: string
  priceCents?: number
  orderStatus?: { state: string } | null
  playerId?: string | null
  playerName?: string | null
  lastEndsAt: string | Date
  offerExpiresAt?: string | Date | null
  days: PlayRegistrationDay[]
  event: PlayRegistrationEvent
}

const REG_NEVER_HELD = new Set(['expired', 'declined', 'withdrawn', 'superseded', 'waitlisted'])

const invitationRanOut = (r: PlayRegistration, now: number): boolean => {
  if (r.status !== 'invited') return false
  if (r.offerExpiresAt != null && new Date(r.offerExpiresAt).getTime() < now) return true
  return new Date(r.lastEndsAt).getTime() <= now
}

export function playRegHubRows(list: PlayRegistration[], now: number): HubRow[] {
  const byEvent = new Map<string, PlayRegistration[]>()
  for (const r of list) {
    if (REG_NEVER_HELD.has(r.status) || invitationRanOut(r, now)) continue
    const group = byEvent.get(r.eventId) ?? []
    group.push(r)
    byEvent.set(r.eventId, group)
  }
  return [...byEvent.values()].flatMap((group) => {
    const byKid = new Map<string, PlayRegistration[]>()
    for (const r of group) {
      const key = r.playerId ?? r.playerName ?? r.id
      byKid.set(key, [...(byKid.get(key) ?? []), r])
    }
    const deciding = [...byKid.values()].map((regs) => regs.find((r) => r.status !== 'cancelled' && r.status !== 'late_cancelled') ?? regs[0])
    const first = deciding[0]
    const days = deciding.flatMap((r) => r.days).sort((a, b) => +new Date(a.startsAt) - +new Date(b.startsAt))
    const day = days.find((d) => d.status !== 'cancelled') ?? days[0]
    if (!day) return []
    const kind = first.event.kind === 'match' ? 'tournament' : 'camp'
    const coach = firstName(first.event.hosts[0]?.name ?? '')
    const kids = deciding.map((r) => ({ key: r.playerId ?? r.playerName ?? r.id, label: firstName(r.playerName ?? '') }))
    const when = hubWhen(day.startsAt, day.endsAt, first.event.timezone)
    const sub = `${joinNames(kids.map((k) => k.label))} · ${coach} · ${when}`
    const row = sessionRow('play', `reg:${first.eventId}`, coach, kind,
      { id: first.eventId, startsAt: day.startsAt, endsAt: day.endsAt, seatsTaken: deciding.length, timezone: first.event.timezone },
      null, null, now,
      {
        cancelled: deciding.every((r) => r.status === 'cancelled' || r.status === 'late_cancelled'),
        flow: deciding.some((r) => (r.priceCents ?? 0) > 0) ? 'out' : null,
        due: deciding.some((r) => r.orderStatus?.state === 'due'),
        kid: first.playerId ?? first.playerName ?? null,
        kids, title: first.event.title, sub, registrationId: first.id,
      })
    return [{ ...row, current: deciding.some((r) => new Date(r.lastEndsAt).getTime() > now) }]
  })
}


