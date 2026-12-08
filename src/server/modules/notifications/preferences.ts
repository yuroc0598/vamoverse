import { addDays, zonedParts } from '@/lib/time'
import type { Db } from '../../db'

export interface NotificationPreferences {
  messages: boolean
  groupUpdates: boolean
  bookings: boolean
  payments: boolean
  invites: boolean
  reminder24h: boolean
  reminder2h: boolean
  quietHours: boolean
  quietFrom: string
  quietTo: string
}

export type PreferenceKey = Exclude<keyof NotificationPreferences, 'quietHours' | 'quietFrom' | 'quietTo'>

export const DEFAULT_PREFERENCES: NotificationPreferences = {
  messages: true, groupUpdates: true, bookings: true, payments: true, invites: true,
  reminder24h: true, reminder2h: true, quietHours: false, quietFrom: '22:00', quietTo: '07:00',
}

const INVITE_KINDS = new Set(['booking.invited', 'booking.requested', 'invite.event', 'invite.offering', 'invite.connect', 'event.host_invited'])

export function kindPreference(kind: string): PreferenceKey | null {
  if (kind === 'payment.disputed') return null
  if (kind === 'reminder.24h') return 'reminder24h'
  if (kind === 'reminder.2h') return 'reminder2h'
  if (INVITE_KINDS.has(kind) || kind.startsWith('connection.')) return 'invites'
  if (kind.startsWith('message.')) return 'messages'
  if (kind.startsWith('group.')) return 'groupUpdates'
  if (kind.startsWith('payment.') || kind === 'package.purchased') return 'payments'
  if (/^(booking|session|waitlist|event|draw|match)\./.test(kind)) return 'bookings'
  return null
}

export const kindEnabled = (preferences: NotificationPreferences, kind: string): boolean => {
  const key = kindPreference(kind)
  return key === null || preferences[key]
}

const minutesOf = (time: string): number => {
  const [h, m] = time.split(':').map(Number)
  return h * 60 + m
}

export const clock = (time: string): string => time.slice(0, 5)

const SECOND = 1000
const HOUR = 3_600_000

const offsetSeconds = (instant: number, timeZone: string): number =>
  Math.round((zonedParts(new Date(instant), timeZone).utcMsOfWallClock - Math.floor(instant / SECOND) * SECOND) / SECOND)

function isLocal(instant: number, timeZone: string, date: string, time: string): boolean {
  const parts = zonedParts(new Date(instant), timeZone)
  return parts.date === date && parts.time === time
}

// The first instant at which the zone's clock reads `date` `time`: the earlier one when the clock repeats, and the first valid instant after the gap when the time does not exist.
export function firstLocalInstant(date: string, time: string, timeZone: string): number {
  const [y, m, d] = date.split('-').map(Number)
  const [hh, mm] = time.split(':').map(Number)
  const wall = Date.UTC(y, m - 1, d, hh, mm)
  const before = wall - 30 * HOUR
  const after = wall + 30 * HOUR
  const offsets = new Set([offsetSeconds(before, timeZone), offsetSeconds(after, timeZone)])
  const valid = [...offsets].map((offset) => wall - offset * SECOND).filter((instant) => isLocal(instant, timeZone, date, time))
  if (valid.length) return Math.min(...valid)
  const gapOffset = offsetSeconds(after, timeZone)
  let low = Math.floor(before / SECOND)
  let high = Math.floor(after / SECOND)
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2)
    if (offsetSeconds(middle * SECOND, timeZone) === gapOffset) high = middle
    else low = middle
  }
  return high * SECOND
}

// Quiet hours are intervals of real instants: each local day's window runs from the first instant of its start time to the first instant of its end time,
// so a repeated or skipped local hour never ends a window early, extends it, or puts the account back in quiet hours after the window has ended.
export function quietUntil(now: Date, timeZone: string, preferences: Pick<NotificationPreferences, 'quietHours' | 'quietFrom' | 'quietTo'>): Date | null {
  if (!preferences.quietHours) return null
  const from = minutesOf(preferences.quietFrom)
  const to = minutesOf(preferences.quietTo)
  if (from === to) return null
  const at = now.getTime()
  const today = zonedParts(now, timeZone).date
  for (const start of [addDays(today, -1), today]) {
    const opens = firstLocalInstant(start, clock(preferences.quietFrom), timeZone)
    const closes = firstLocalInstant(from < to ? start : addDays(start, 1), clock(preferences.quietTo), timeZone)
    if (closes > opens && at >= opens && at < closes) return new Date(closes)
  }
  return null
}

interface Row {
  userId: string
  messages: boolean
  groupUpdates: boolean
  bookings: boolean
  payments: boolean
  invites: boolean
  reminder24h: boolean
  reminder2h: boolean
  quietHours: boolean
  quietFrom: string
  quietTo: string
}

const COLUMNS = `user_id AS "userId", messages, group_updates AS "groupUpdates", bookings, payments, invites, reminder_24h AS "reminder24h",
  reminder_2h AS "reminder2h", quiet_hours AS "quietHours", to_char(quiet_from, 'HH24:MI') AS "quietFrom", to_char(quiet_to, 'HH24:MI') AS "quietTo"`

export async function readPreferences(db: Db, userId: string): Promise<NotificationPreferences> {
  return (await readPreferencesFor(db, [userId])).get(userId) ?? DEFAULT_PREFERENCES
}

export async function readPreferencesFor(db: Db, userIds: string[]): Promise<Map<string, NotificationPreferences>> {
  const out = new Map<string, NotificationPreferences>()
  if (!userIds.length) return out
  const rows = await db.query<Row>(`SELECT ${COLUMNS} FROM notification_preferences WHERE user_id = ANY($1)`, [userIds])
  for (const { userId, ...preferences } of rows) out.set(userId, preferences)
  return out
}

export type PreferenceChange = Partial<NotificationPreferences>

const COLUMN_OF: Record<keyof NotificationPreferences, string> = {
  messages: 'messages', groupUpdates: 'group_updates', bookings: 'bookings', payments: 'payments', invites: 'invites',
  reminder24h: 'reminder_24h', reminder2h: 'reminder_2h', quietHours: 'quiet_hours', quietFrom: 'quiet_from', quietTo: 'quiet_to',
}

export async function writePreferences(db: Db, userId: string, change: PreferenceChange): Promise<NotificationPreferences> {
  const entries = (Object.keys(COLUMN_OF) as (keyof NotificationPreferences)[]).flatMap((key) => (change[key] === undefined ? [] : [[key, change[key]] as const]))
  if (entries.length) {
    const columns = entries.map(([key]) => COLUMN_OF[key])
    const values = entries.map(([, value]) => value)
    await db.query(
      `INSERT INTO notification_preferences (user_id, ${columns.join(', ')}) VALUES ($1, ${values.map((_, i) => `$${i + 2}`).join(', ')})
       ON CONFLICT (user_id) DO UPDATE SET ${columns.map((c) => `${c} = EXCLUDED.${c}`).join(', ')}, updated_at = now()`,
      [userId, ...values])
  }
  return readPreferences(db, userId)
}
