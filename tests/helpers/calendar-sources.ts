import { getCoachDays } from '@/api/sdk.gen'
import type { ProviderActor } from './factories'
import { calendarItemHref } from '@/components/calendar-card'
import type { CalendarItem } from '@/api/types.gen'
import type { SourceDay } from '@/lib/calendar-grid/read'
import { as } from './run'

export async function sourcesFor(c: ProviderActor, dates: string[]): Promise<SourceDay[]> {
  const { days } = await as(c)(getCoachDays, { query: { from: dates[0], to: dates[dates.length - 1] } })
  return days.map((d) => ({
    date: d.date, title: d.title, isToday: d.isToday,
    items: d.items.map((i) => ({ id: i.id, kind: i.kind, title: i.title, startsAt: i.startsAt, endsAt: i.endsAt, cancelled: i.cancelled, statusLabel: i.statusLabel, href: calendarItemHref(i as unknown as CalendarItem) })),
  }))
}
