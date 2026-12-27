export const DEFAULT_TIME_ZONE = 'America/Los_Angeles'

const partsFormatters = new Map<string, Intl.DateTimeFormat>()

function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  let f = partsFormatters.get(timeZone)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short',
    })
    partsFormatters.set(timeZone, f)
  }
  return f
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function isValidTimeZone(timeZone: string): boolean {
  try {
    partsFormatter(timeZone)
    return true
  } catch {
    return false
  }
}

export function zonedParts(instant: Date, timeZone: string) {
  const p = Object.fromEntries(partsFormatter(timeZone).formatToParts(instant).map((x) => [x.type, x.value]))
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    time: `${p.hour}:${p.minute}`,
    weekday: WEEKDAYS.indexOf(p.weekday),
    utcMsOfWallClock: Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second),
  }
}

export function timePart24(instant: Date | string, timeZone: string): string {
  const p = Object.fromEntries(partsFormatter(timeZone).formatToParts(new Date(instant)).map((x) => [x.type, x.value]))
  return `${p.hour}:${p.minute}`
}

export function gmtOffsetText(seconds: number): string {
  if (seconds === 0) return 'GMT'
  const abs = Math.abs(seconds)
  const minutes = Math.floor((abs % 3600) / 60)
  return `GMT${seconds < 0 ? '−' : '+'}${Math.floor(abs / 3600)}${minutes ? `:${String(minutes).padStart(2, '0')}` : ''}`
}

export function ambiguousOffsetText(instant: Date | string, timeZone: string): string | null {
  const at = new Date(instant)
  const wall = zonedParts(at, timeZone)
  const repeated = [-3600, -1800, 1800, 3600].some((shift) => {
    const other = zonedParts(new Date(at.getTime() + shift * 1000), timeZone)
    return other.date === wall.date && other.time === wall.time
  })
  return repeated ? gmtOffsetText(Math.round(offsetMs(at, timeZone) / 1000)) : null
}

function offsetMs(instant: Date, timeZone: string): number {
  return zonedParts(instant, timeZone).utcMsOfWallClock - Math.floor(instant.getTime() / 1000) * 1000
}

export function zonedToUtc(date: string, time: string, timeZone: string): Date {
  const [y, m, d] = date.split('-').map(Number)
  const [hh, mm] = time.split(':').map(Number)
  const wall = Date.UTC(y, m - 1, d, hh, mm)
  const first = wall - offsetMs(new Date(wall), timeZone)
  return new Date(wall - offsetMs(new Date(first), timeZone))
}

export function laterDate(date: string | undefined, earliest: string): string | undefined {
  return date && /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(`${date}T00:00:00Z`)) && date > earliest ? date : undefined
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

export function weekdayOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

export function nowMinutesIn(timeZone: string, now = new Date()): number {
  const [h, m] = zonedParts(now, timeZone).time.split(':').map(Number)
  return h * 60 + m
}

export function todayIn(timeZone: string, now = new Date()): string {
  return zonedParts(now, timeZone).date
}

export function daysFromToday(days: number, timeZone = DEFAULT_TIME_ZONE): string {
  return addDays(todayIn(timeZone), days)
}

export function addMinutesToTime(time: string, minutes: number): string {
  const [h, m] = time.split(':').map(Number)
  const total = h * 60 + m + minutes
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

export function formatDateTime(instant: Date | string, timeZone: string, options: Intl.DateTimeFormatOptions = {}): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', ...options,
  }).formatToParts(new Date(instant)).map((p) => (p.type !== 'literal' ? p.value : p.value.trim() === 'at' ? ', ' : p.value.replace(/[\u202f\u00a0]/g, ' '))).join('')
}

export function formatTime(instant: Date | string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(new Date(instant))
}

export function formatDayHeading(instant: Date | string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'long', month: 'long', day: 'numeric' }).format(new Date(instant))
}

export function formatSessionRange(startsAt: Date | string, endsAt: Date | string, timeZone: string): string {
  return `${formatDateTime(startsAt, timeZone, { hour: undefined, minute: undefined })} · ${formatTime(startsAt, timeZone)} – ${formatTime(endsAt, timeZone)}`
}

function clockParts(instant: Date, timeZone: string): { hour: string; minute: string; period: string } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit', hour12: true }).formatToParts(instant).map((x) => [x.type, x.value]))
  return { hour: p.hour, minute: p.minute, period: String(p.dayPeriod).toUpperCase() }
}

const compactClock = (c: { hour: string; minute: string }): string => (c.minute === '00' ? c.hour : `${c.hour}:${c.minute}`)

export function formatOccurrence(startsAt: Date | string, endsAt: Date | string | null | undefined, timeZone: string): string | null {
  if (endsAt === null || endsAt === undefined) return null
  const start = new Date(startsAt)
  const end = new Date(endsAt)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null
  const day = (at: Date) => formatDateTime(at, timeZone, { hour: undefined, minute: undefined })
  const s = clockParts(start, timeZone)
  const e = clockParts(end, timeZone)
  const startOffset = ambiguousOffsetText(start, timeZone)
  const endOffset = ambiguousOffsetText(end, timeZone)
  const withOffset = (c: ReturnType<typeof clockParts>, offset: string | null) => `${compactClock(c)} ${c.period}${offset ? ` ${offset}` : ''}`
  if (end.getTime() <= start.getTime()) return `${day(start)} · ${withOffset(s, startOffset)}`
  const sameDay = zonedParts(start, timeZone).date === zonedParts(end, timeZone).date
  if (!sameDay) return `${day(start)} · ${withOffset(s, startOffset)} – ${day(end)} · ${withOffset(e, endOffset)}`
  if (startOffset || endOffset) return `${day(start)} · ${withOffset(s, startOffset)} – ${withOffset(e, endOffset)}`
  return s.period === e.period
    ? `${day(start)} · ${compactClock(s)}–${compactClock(e)} ${e.period}`
    : `${day(start)} · ${compactClock(s)} ${s.period}–${compactClock(e)} ${e.period}`
}

export const US_TIME_ZONES = [
  { value: 'America/New_York', label: 'Eastern' },
  { value: 'America/Chicago', label: 'Central' },
  { value: 'America/Denver', label: 'Mountain' },
  { value: 'America/Phoenix', label: 'Arizona' },
  { value: 'America/Los_Angeles', label: 'Pacific' },
  { value: 'America/Anchorage', label: 'Alaska' },
  { value: 'Pacific/Honolulu', label: 'Hawaii' },
]

export function timeZoneText(timeZone: string): string {
  const name = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longGeneric' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value ?? timeZone
  return name.replace(/ Standard Time$/, ' time').replace(/ Time$/, ' time')
}

function thanksgiving(year: number): string {
  const first = new Date(Date.UTC(year, 10, 1)).getUTCDay()
  const day = 1 + ((4 - first + 7) % 7) + 21
  return `${year}-11-${String(day).padStart(2, '0')}`
}

const holidaysOf = (year: number) => [`${year}-01-01`, `${year}-07-04`, thanksgiving(year), `${year}-12-25`]

export function defaultCampWeek(today: string): { startDate: string; endDate: string } {
  let start = addDays(today, 14)
  start = addDays(start, (8 - weekdayOf(start)) % 7)
  for (let i = 0; i < 10; i++) {
    const end = addDays(start, 4)
    const years = [Number(start.slice(0, 4)), Number(end.slice(0, 4))]
    if (!years.flatMap(holidaysOf).some((h) => h >= start && h <= end)) return { startDate: start, endDate: end }
    start = addDays(start, 7)
  }
  return { startDate: start, endDate: addDays(start, 4) }
}

export function datesList(dates: (Date | string)[], timeZone: string): string {
  const sorted = [...dates].map((d) => new Date(d)).sort((a, b) => a.getTime() - b.getTime())
  const month = (d: Date) => new Intl.DateTimeFormat('en-US', { timeZone, month: 'short' }).format(d)
  const day = (d: Date) => new Intl.DateTimeFormat('en-US', { timeZone, day: 'numeric' }).format(d)
  const parts: string[] = []
  let last = ''
  for (const d of sorted) {
    const m = month(d)
    parts.push(m === last ? day(d) : `${m} ${day(d)}`)
    last = m
  }
  return parts.join(', ')
}

export function chatTime(instant: Date | string, timeZone: string, now: Date): string {
  const at = new Date(instant)
  const day = zonedParts(at, timeZone).date
  const today = zonedParts(now, timeZone).date
  if (day === today) return formatDateTime(at, timeZone, { weekday: undefined, month: undefined, day: undefined })
  if (day > addDays(today, -7)) return formatDateTime(at, timeZone, { month: undefined, day: undefined })
  return formatDateTime(at, timeZone, { weekday: undefined, hour: undefined, minute: undefined })
}

function clockRangePart(minutes: number): { text: string; period: string } {
  const h24 = Math.floor(minutes / 60) % 24
  const minute = minutes % 60
  const period = h24 < 12 ? 'AM' : 'PM'
  const h = h24 % 12 === 0 ? 12 : h24 % 12
  return { text: minute === 0 ? String(h) : `${h}:${String(minute).padStart(2, '0')}`, period }
}

export function timeRangeLabel(startTime: string, durationMinutes: number): string {
  const [h, m] = startTime.split(':').map(Number)
  const start = clockRangePart(h * 60 + m)
  const end = clockRangePart(h * 60 + m + durationMinutes)
  if (start.period === end.period) return `${start.text}–${end.text} ${end.period}`
  return `${start.text} ${start.period}–${end.text} ${end.period}`
}

export function timeRangeBetween(startsAt: Date | string, endsAt: Date | string, timeZone: string): string {
  const start = new Date(startsAt)
  const wall = zonedParts(start, timeZone).time
  return timeRangeLabel(wall, Math.round((new Date(endsAt).getTime() - start.getTime()) / 60000))
}
