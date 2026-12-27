import { formatMoney } from '@/lib/format'
import { startText } from '@/lib/move-format'

export function eventDayButtonLabel(startsAt: string | Date, timeZone: string, withTime = false, movedFrom?: string | Date | null, gone = false): string {
  const instant = startsAt instanceof Date ? startsAt.toISOString() : startsAt
  const date = new Date(instant)
  const base = `${date.toLocaleDateString('en-US', { weekday: 'short', timeZone })} ${date.toLocaleDateString('en-US', { day: 'numeric', timeZone })}`
  const middle = gone ? 'cancelled' : movedFrom ? `was ${eventDayButtonLabel(movedFrom, timeZone)}` : null
  const time = withTime ? startText(instant, timeZone) : null
  return [base, middle, time].filter(Boolean).join(' · ')
}

export function campDayKey(startsAt: string | Date, timeZone: string): string {
  const date = new Date(startsAt instanceof Date ? startsAt.toISOString() : startsAt)
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date).map((x) => [x.type, x.value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}

export function campSharedDays(days: { startsAt: string | Date; status?: string }[], timeZone: string): Set<string> {
  const counts = new Map<string, number>()
  for (const d of days) {
    if (d.status !== undefined && d.status !== 'scheduled') continue
    const key = campDayKey(d.startsAt, timeZone)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return new Set([...counts].filter(([, n]) => n > 1).map(([key]) => key))
}

export function campSameDateDays(days: { startsAt: string | Date }[], timeZone: string): Set<string> {
  const counts = new Map<string, number>()
  for (const d of days) {
    const key = campDayKey(d.startsAt, timeZone)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return new Set([...counts].filter(([, n]) => n > 1).map(([key]) => key))
}

export function defaultEventDayId(days: { id: string; startsAt: string | Date; status: string }[], now: Date): string | null {
  if (!days.length) return null
  const time = (day: { startsAt: string | Date }) => new Date(day.startsAt instanceof Date ? day.startsAt.toISOString() : day.startsAt).getTime()
  const scheduled = days.filter((day) => day.status === 'scheduled')
  return (scheduled.find((day) => time(day) > now.getTime()) ?? scheduled[0] ?? days[0]).id
}

export function campDaysPriced(days: { status: string; startsAt: string | Date; endsAt: string | Date }[], now: Date): number {
  const scheduled = days.filter((day) => day.status === 'scheduled')
  const underway = scheduled.some((day) => new Date(day.endsAt) > now)
  return underway ? scheduled.length : scheduled.filter((day) => new Date(day.startsAt) > now).length
}

export function campPriceText(perDayCents: number, scheduled: number, total: number, sharedDay = false): string {
  if (sharedDay && scheduled > 1) return `${formatMoney(perDayCents * scheduled)} for the ${scheduled} sessions${scheduled === total ? '' : ' left'}`
  if (scheduled === 1) return `${formatMoney(perDayCents)} for the day${scheduled === total ? '' : ' left'}`
  const noun = scheduled === 1 ? 'day' : 'days'
  const span = scheduled === total ? `for all ${scheduled} ${noun}` : `for the ${scheduled} ${noun} left`
  return `${formatMoney(perDayCents * scheduled)} ${span}`
}

export function flatCampPriceSuffix(scheduledNow: number, total: number, sharedDay = false): string {
  if (total <= 1 || scheduledNow <= 0) return ''
  if (sharedDay && scheduledNow > 1) return ` for the ${scheduledNow} sessions${scheduledNow === total ? '' : ' left'}`
  if (scheduledNow === 1) return ' for the day left'
  if (scheduledNow === total) return ` for all ${total} days`
  return ` for the ${scheduledNow} day${scheduledNow === 1 ? '' : 's'} left`
}

export function tournamentPriceText(optionCount: number, singleCents: number, fromCents: number): string | null {
  if (optionCount === 1) return singleCents > 0 ? formatMoney(singleCents) : null
  return fromCents > 0 ? `from ${formatMoney(fromCents)}` : null
}

export function coachEventPriceText(
  event: { status: string; methods: unknown[] },
  detail: {
    days: { status: string }[]
    options: { dayIds: string[]; perDayCents: number; currentPriceCents: number; dayCount?: number | null }[]
    priceFromCents: number
  },
  isCamp: boolean,
  scheduledNow: number,
  sharedDay = false,
): string | null {
  if (event.status === 'cancelled') return null
  if (!event.methods.length) return 'Free'
  if (isCamp) {
    if (detail.days.length > 0 && !detail.days.some((d) => d.status === 'scheduled')) return null
    const priceOption = detail.options.find((o) => o.dayIds.length > 0 && o.dayIds.length === detail.days.length) ?? detail.options[0] ?? null
    if (priceOption && priceOption.perDayCents > 0) return campPriceText(priceOption.perDayCents, scheduledNow, detail.days.length, sharedDay)
    return detail.priceFromCents > 0 ? `${formatMoney(detail.priceFromCents)}${flatCampPriceSuffix(scheduledNow, detail.days.length, sharedDay)}` : null
  }
  if (detail.options.length === 1) return tournamentPriceText(1, detail.options[0].currentPriceCents, detail.priceFromCents)
  if (detail.options.length > 1) return tournamentPriceText(detail.options.length, 0, detail.priceFromCents)
  return null
}

export function eventSpotsText(capacity: number, confirmed: number, holding: number): string {
  const left = Math.max(0, capacity - confirmed - holding)
  const free = `${left} ${left === 1 ? 'spot' : 'spots'} left`
  return holding ? `${free} · ${holding} held` : free
}

export function signupDot(row: { status: string; statusLabel: string; owedCents: number }): { label: string; tone: 'paid' | 'owes' | 'open' } {
  if (row.status !== 'confirmed') return { label: row.statusLabel, tone: 'open' }
  return row.owedCents ? { label: 'Owes', tone: 'owes' } : { label: 'Paid', tone: 'paid' }
}

export function eventWaitlistText(count: number): string {
  return `${count} waitlist`
}
