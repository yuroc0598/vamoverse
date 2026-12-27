import { addDays, weekdayOf } from '@/lib/time'
import type { ScopeItem } from '@/lib/calendar-scope'
import { movesTime } from '@/lib/calendar-scope'

interface MonthCell { date: string; day: number; isToday: boolean; marks: ScopeItem['kind'][]; hollow: ScopeItem['kind'][]; items: number }
export interface MonthModel { title: string; first: string; last: string; weeks: (MonthCell | null)[][] }

const MAX_MARKS = 3
export const monthStart = (date: string) => `${date.slice(0, 7)}-01`

export function monthEnd(date: string): string {
  const [y, m] = date.split('-').map(Number)
  return `${date.slice(0, 7)}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`
}

export const prevMonth = (date: string) => monthStart(addDays(monthStart(date), -1))
export const nextMonth = (date: string) => addDays(monthEnd(date), 1)

const monthTitle = (date: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(`${monthStart(date)}T00:00:00Z`))

export function monthModel(date: string, today: string, items: ScopeItem[]): MonthModel {
  const first = monthStart(date)
  const last = monthEnd(date)
  const shown = items.filter((i) => i.status?.key !== 'cancelled')
  const cells: (MonthCell | null)[] = Array.from({ length: weekdayOf(first) }, () => null)
  for (let d = first; d <= last; d = addDays(d, 1)) {
    const day = shown.filter((i) => i.date === d)
    const hollow = [...new Set(day.filter((i) => movesTime(i.pendingMove)).map((i) => i.kind))]
    const solid = [...new Set(day.filter((i) => !movesTime(i.pendingMove)).map((i) => i.kind))].filter((k) => !hollow.includes(k))
    const marks = [...hollow, ...solid].slice(0, MAX_MARKS)
    cells.push({ date: d, day: Number(d.slice(8)), isToday: d === today, marks, hollow: hollow.filter((k) => marks.includes(k)), items: day.length })
  }
  while (cells.length % 7) cells.push(null)
  const weeks: (MonthCell | null)[][] = []
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7))
  return { title: monthTitle(date), first, last, weeks }
}
