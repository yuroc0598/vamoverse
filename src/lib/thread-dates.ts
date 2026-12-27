import { zonedParts } from '@/lib/time'

// Build 83 (F): date-specific chats. Mirrors the server ThreadDate shape
// (messages.threadDates); the UI degrades to no date rows until the backend
// bank lands, and any failed read renders nothing.
export interface ThreadDate {
  date: string; sessionId: string | null; dayId: string | null; threadId: string | null
  // HOLD-83: time + preview render when the route provides them (Dev
  // extension); rows fall back to date-only until then.
  startsAt?: string | null; endsAt?: string | null; timezone?: string | null; preview?: string | null
}

const CIVIL_DATE = /^\d{4}-\d{2}-\d{2}$/

export const isCivilDate = (value: string | null | undefined): value is string =>
  typeof value === 'string' && CIVIL_DATE.test(value)

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// "Mon, Dec 14". Civil days are not instants: parse as UTC noon so no viewer
// zone can shift the day.
export function threadDateLabel(date: string): string | null {
  if (!isCivilDate(date)) return null
  const at = new Date(`${date}T12:00:00Z`)
  if (Number.isNaN(at.getTime())) return null
  const weekday = at.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })
  return `${weekday}, ${MONTHS[at.getUTCMonth()]} ${at.getUTCDate()}`
}

export function threadSessionCivilDate(startsAt: string | null | undefined, timezone: string | null | undefined): string | null {
  if (!startsAt || !timezone) return null
  const at = new Date(startsAt)
  if (Number.isNaN(at.getTime())) return null
  try {
    const civil = zonedParts(at, timezone).date
    return isCivilDate(civil) ? civil : null
  } catch {
    return null
  }
}

// HOLD-83: "6–7:30 PM" — compact start (hour alone on the hour), full end.
// Null unless both instants parse and a zone is given.
export function threadDateTimeRange(startsAt: Date | string | null | undefined, endsAt: Date | string | null | undefined, timezone: string | null | undefined): string | null {
  if (!startsAt || !endsAt || !timezone) return null
  const start = new Date(startsAt)
  const end = new Date(endsAt)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null
  const parts = (at: Date) => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: timezone, hour: 'numeric', minute: '2-digit', hour12: true }).formatToParts(at).map((x) => [x.type, String(x.value)]))
  const s = parts(start)
  const e = parts(end)
  const startText = s.minute === '00' ? s.hour : `${s.hour}:${s.minute}`
  const endText = e.minute === '00' ? e.hour : `${e.hour}:${e.minute}`
  return `${startText}–${endText} ${e.dayPeriod}`
}

export function stripDateCount(subtitle: string | null): string | null {
  if (!subtitle) return null
  const bare = subtitle.replace(/\s*·\s*\d+ (players?|kids?|families|family)/g, '').trim()
  return bare || null
}

export function threadDateTimeStart(startsAt: Date | string | null | undefined, timezone: string | null | undefined): string | null {
  if (!startsAt || !timezone) return null
  const start = new Date(startsAt)
  if (Number.isNaN(start.getTime())) return null
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: timezone, hour: 'numeric', minute: '2-digit', hour12: true }).formatToParts(start).map((x) => [x.type, String(x.value)]))
  const text = parts.minute === '00' ? parts.hour : `${parts.hour}:${parts.minute}`
  return `${text} ${parts.dayPeriod}`
}
