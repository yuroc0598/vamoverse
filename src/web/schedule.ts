import { addDays, weekdayOf } from '@/lib/time'

export function weekRangeText(start: string, end: string): string {
  const d = (s: string) => { const [y, m, day] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, day)) }
  const month = (date: Date) => date.toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short' })
  const a = d(start)
  const b = d(end)
  return a.getUTCMonth() === b.getUTCMonth() ? `${month(a)} ${a.getUTCDate()} – ${b.getUTCDate()}` : `${month(a)} ${a.getUTCDate()} – ${month(b)} ${b.getUTCDate()}`
}

export const weekStartOf = (date: string, weekStart: number) => addDays(date, -((weekdayOf(date) - weekStart + 7) % 7))
