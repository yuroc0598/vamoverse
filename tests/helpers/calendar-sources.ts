import type { ProviderActor } from '@/server/commands/define'
import { calendarItemHref } from '@/components/calendar-card'
import type { SourceDay } from '@/lib/calendar-grid/read'
import { as } from './run'

export async function sourcesFor(c: ProviderActor, dates: string[]): Promise<SourceDay[]> {
  const { days } = await as(c)('calendar.days', { from: dates[0], to: dates[dates.length - 1] })
  return days.map((d) => ({
    date: d.date, title: d.title, isToday: d.isToday,
    items: d.items.map((i) => ({ id: i.id, kind: i.kind, title: i.title, startsAt: i.startsAt, endsAt: i.endsAt, cancelled: i.cancelled, statusLabel: i.statusLabel, href: calendarItemHref(i) })),
  }))
}
