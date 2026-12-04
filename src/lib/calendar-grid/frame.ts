import { addDays, formatDateTime, formatTime, zonedParts, zonedToUtc } from '@/lib/time'
import { isCalendarDate, parseInstant } from './instant'

export interface DayFrame {
  date: string
  timeZone: string
  startMs: number
  endMs: number
  lengthMin: number
  supported: boolean
}

const wallMinuteOfHour = (ms: number, timeZone: string): number => Number(zonedParts(new Date(ms), timeZone).time.split(':')[1])

function aligned(date: string, startMs: number, endMs: number, lengthMin: number, timeZone: string): boolean {
  if (lengthMin < 23 * 60 || lengthMin > 25 * 60 || lengthMin % 60 !== 0) return false
  if (zonedParts(new Date(startMs), timeZone).date !== date) return false
  if (zonedParts(new Date(endMs - 60_000), timeZone).date !== date) return false
  for (let m = 0; m <= lengthMin; m += 60) if (wallMinuteOfHour(startMs + m * 60_000, timeZone) !== 0) return false
  return true
}

const UNSUPPORTED = (date: string, timeZone: string): DayFrame => ({ date, timeZone, startMs: 0, endMs: 0, lengthMin: 0, supported: false })

export function dayFrame(date: string, timeZone: string): DayFrame {
  if (!isCalendarDate(date)) return UNSUPPORTED(date, timeZone)
  try {
    const startMs = zonedToUtc(date, '00:00', timeZone).getTime()
    const endMs = zonedToUtc(addDays(date, 1), '00:00', timeZone).getTime()
    const lengthMin = Math.round((endMs - startMs) / 60_000)
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || !aligned(date, startMs, endMs, lengthMin, timeZone)) return UNSUPPORTED(date, timeZone)
    return { date, timeZone, startMs, endMs, lengthMin, supported: true }
  } catch {
    return UNSUPPORTED(date, timeZone)
  }
}

export interface RepeatedHour {
  firstFromMin: number
  secondFromMin: number
  lengthMin: number
}

export function repeatedHours(frame: DayFrame): RepeatedHour[] {
  if (!frame.supported) return []
  const out: RepeatedHour[] = []
  const wall = (m: number) => {
    const [h, mi] = zonedParts(new Date(frame.startMs + m * 60_000), frame.timeZone).time.split(':').map(Number)
    return h * 60 + mi
  }
  for (let m = 0; m + 15 <= frame.lengthMin; m += 15) {
    const delta = ((wall(m + 15) - wall(m) + 1440) % 1440)
    if (delta !== 15 && delta > 1440 - 180) {
      const back = 15 - (delta - 1440)
      out.push({ firstFromMin: m + 15 - back, secondFromMin: m + 15, lengthMin: back })
    }
  }
  return out
}

export function passOf(frame: DayFrame, atMin: number): 1 | 2 | null {
  for (const r of repeatedHours(frame)) {
    if (atMin >= r.firstFromMin && atMin < r.secondFromMin) return 1
    if (atMin >= r.secondFromMin && atMin < r.secondFromMin + r.lengthMin) return 2
  }
  return null
}

export const toMs = (instant: unknown): number => parseInstant(instant) ?? Number.NaN

export function elapsedMin(frame: DayFrame, instant: unknown): number {
  return (toMs(instant) - frame.startMs) / 60_000
}

export function elapsedOfWall(frame: DayFrame, time: string): number {
  return Math.min(frame.lengthMin, Math.max(0, elapsedMin(frame, zonedToUtc(frame.date, time, frame.timeZone))))
}

const plain = (text: string) => text.replace(/[\u202f\u00a0]/g, ' ')

const wholeHourless = (text: string) => text.replace(/:00 (AM|PM)$/, ' $1')

export function gmtOffsetLabel(offsetSeconds: number): string {
  if (!Number.isFinite(offsetSeconds) || offsetSeconds === 0) return 'GMT'
  const sign = offsetSeconds < 0 ? '\u2212' : '+'
  const totalMinutes = Math.round(Math.abs(offsetSeconds) / 60)
  const minutes = totalMinutes % 60
  return `GMT${sign}${Math.floor(totalMinutes / 60)}${minutes ? `:${String(minutes).padStart(2, '0')}` : ''}`
}

function offsetLabel(frame: DayFrame, atElapsedMin: number): string {
  const ms = frame.startMs + atElapsedMin * 60_000
  return gmtOffsetLabel((zonedParts(new Date(ms), frame.timeZone).utcMsOfWallClock - Math.floor(ms / 1000) * 1000) / 1000)
}

export function isAmbiguous(frame: DayFrame, atElapsedMin: number): boolean {
  return passOf(frame, atElapsedMin) !== null
}

export function clockLabel(frame: DayFrame, atElapsedMin: number): string {
  const base = wholeHourless(plain(formatTime(new Date(frame.startMs + atElapsedMin * 60_000), frame.timeZone)))
  return isAmbiguous(frame, atElapsedMin) ? `${base} ${offsetLabel(frame, atElapsedMin)}` : base
}

export function hourLabel(frame: DayFrame, atElapsedMin: number): string {
  return clockLabel(frame, atElapsedMin)
}

export function rangeLabel(frame: DayFrame, fromMin: number, toMin: number): string {
  const a = clockLabel(frame, fromMin)
  const b = clockLabel(frame, toMin)
  if (a.includes('GMT') || b.includes('GMT')) return `${a} – ${b}`
  return a.slice(-2) === b.slice(-2) ? `${a.slice(0, -3)}–${b}` : `${a}–${b}`
}

export function dateLabel(frame: DayFrame): string {
  if (!frame.supported) return frame.date
  return plain(formatDateTime(new Date(frame.startMs + 12 * 3_600_000), frame.timeZone, { hour: undefined, minute: undefined }))
}

export function splitOffset(label: string): { clock: string; offset: string | null } {
  const at = label.indexOf(' GMT')
  return at === -1 ? { clock: label, offset: null } : { clock: label.slice(0, at), offset: label.slice(at + 1) }
}

export function rangeParts(frame: DayFrame, fromMin: number, toMin: number): { start: string; end: string; ambiguous: boolean } {
  const start = clockLabel(frame, fromMin)
  const end = clockLabel(frame, toMin)
  return { start, end, ambiguous: start.includes('GMT') || end.includes('GMT') }
}

export interface HourLine {
  atMin: number
  label: string
  key: string
}

export function hourLines(frame: DayFrame, fromMin: number, toMin: number): HourLine[] {
  const out: HourLine[] = []
  for (let m = Math.ceil(fromMin / 60) * 60; m <= toMin; m += 60) {
    if (m > frame.lengthMin) break
    out.push({ atMin: m, label: m < toMin ? hourLabel(frame, m) : '', key: `h${m}` })
  }
  return out
}
