import { KIND_LABELS, SESSIONS_COPY, formatMoney, type OfferingKind } from '@/lib/format'
import { formatDateTime, formatTime } from '@/lib/time'

export type HubSide = 'offer' | 'play'

export interface HubRow {
  key: string
  side: HubSide
  person: string
  kindLabel: string
  when: string
  current: boolean
  // Build 82 (D#12): a cancelled booking is history no more — the row says
  // so instead of rendering as silent completed history.
  cancelled: boolean
  at: number
  // Trailing income label, preformatted ("$50", "$150 total") or null.
  // Rows never carry raw amounts — only this label.
  trail: string | null
  sessionId: string
  bookingId: string | null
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

// One row per session (native semantics): 1:1 rows name the counterpart,
// group and unbooked rows name the title. The trailing label is income-only
// ("$50", "$150 total"); raw amounts live one tap deeper on detail.
export function sessionRow(side: HubSide, key: string, person: string, kind: OfferingKind, session: HubSession, trail: string | null, bookingId: string | null, now: number, opts?: { cancelled?: boolean }): HubRow {
  const current = hubCurrent(session.endsAt, now)
  const cancelled = opts?.cancelled ?? false
  return {
    key, side, person, kindLabel: cancelled ? `${KIND_LABELS[kind]} · Cancelled` : KIND_LABELS[kind],
    when: hubWhenLine(session.startsAt, session.endsAt, session.timezone, current),
    current, cancelled, at: +new Date(session.startsAt),
    trail, sessionId: session.id, bookingId,
  }
}

// Play-side row from a bookings.mine item: cancelled bookings surface as
// cancelled (never silent completed history). Buckets still come from the
// mine scopes (queries.ts past scope keeps cancelled rows).
export function playHubRow(b: { id: string; sessionId: string; status: string; session: { providerName: string; kind: OfferingKind; startsAt: string | Date; endsAt: string | Date; timezone: string } }, now: number): HubRow {
  return sessionRow('play', `play:${b.id}`, b.session.providerName, b.session.kind,
    { id: b.sessionId, startsAt: b.session.startsAt, endsAt: b.session.endsAt, seatsTaken: 1, timezone: b.session.timezone },
    null, b.id, now, { cancelled: b.status === 'cancelled' || b.status === 'late_cancelled' })
}

export const earnText = (cents: number): string => formatMoney(cents)

