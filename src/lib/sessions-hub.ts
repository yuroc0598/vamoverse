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
export function sessionRow(side: HubSide, key: string, person: string, kind: OfferingKind, session: HubSession, trail: string | null, bookingId: string | null, now: number): HubRow {
  const current = hubCurrent(session.endsAt, now)
  return {
    key, side, person, kindLabel: KIND_LABELS[kind],
    when: hubWhenLine(session.startsAt, session.endsAt, session.timezone, current),
    current, at: +new Date(session.startsAt),
    trail, sessionId: session.id, bookingId,
  }
}

export const earnText = (cents: number): string => formatMoney(cents)

