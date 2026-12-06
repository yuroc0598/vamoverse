import { COACH_CALENDAR_COPY } from '@/lib/calendar-format'
import { addDays } from '@/lib/time'
import type { ScopeItem } from '@/lib/calendar-scope'

const AGENDA_DAYS = 21
const AGENDA_LATER = 4
export const AGENDA_SPAN = 92

export interface AgendaDay { date: string; title: string; items: ScopeItem[]; emptyToday: boolean }

const dateLabel = (date: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(`${date}T00:00:00Z`))

export function agendaTitle(date: string, today: string): string {
  const label = dateLabel(date)
  return date === today ? COACH_CALENDAR_COPY.today.replace('{date}', label) : date === addDays(today, 1) ? COACH_CALENDAR_COPY.tomorrow.replace('{date}', label) : label
}

export function buildAgenda(items: ScopeItem[], today: string): AgendaDay[] {
  const days: AgendaDay[] = []
  for (let i = 0; i < AGENDA_DAYS; i++) {
    const date = addDays(today, i)
    const day = items.filter((x) => x.date === date)
    if (!day.length && i > 0) continue
    days.push({ date, title: agendaTitle(date, today), items: day, emptyToday: !day.length })
  }
  const end = addDays(today, AGENDA_DAYS - 1)
  const later = items.filter((x) => x.date > end && x.status?.key !== 'cancelled').slice(0, AGENDA_LATER)
  for (const item of later) {
    const last = days[days.length - 1]
    if (last && last.date === item.date) last.items.push(item)
    else days.push({ date: item.date, title: agendaTitle(item.date, today), items: [item], emptyToday: false })
  }
  return days
}

const WHOSE_COLORS = [
  { fill: 'bg-[#dcefe3]', ink: 'text-[#14532d]', edge: 'border-[#14532d]' },
  { fill: 'bg-[#dbe8fb]', ink: 'text-[#1e3a8a]', edge: 'border-[#1e3a8a]' },
  { fill: 'bg-[#efe1fb]', ink: 'text-[#581c87]', edge: 'border-[#581c87]' },
  { fill: 'bg-[#fdecc8]', ink: 'text-[#7c2d12]', edge: 'border-[#7c2d12]' },
] as const

export const whoseColor = (color: number) => WHOSE_COLORS[color < 2 ? color : 2 + ((color - 2) % 2)]

const DASHED = new Set(['invited', 'requested', 'waitlisted', 'offered', 'held'])
export const isDashed = (item: ScopeItem) => DASHED.has(item.status?.key ?? '')
