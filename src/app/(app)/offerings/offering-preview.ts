import type { OfferingKind } from '@/lib/format'
import { formatMoney } from '@/lib/format'
import { addDays, formatDateTime, timeRangeLabel, weekdayOf } from '@/lib/time'

export type PreviewInput = {
  kind: OfferingKind
  title: string
  startDate: string
  startTime: string
  durationMinutes: number
  repeat: 'once' | 'weekly' | 'slots'
  repeatWeekdays: number[]
  repeatEveryWeeks: number
  endDate: string
  capacity: number
  priceCents: number | null
  free: boolean
  where: string
  timeZone: string
  forLabel: string | null
}

export type OfferingPreview = {
  heading: string
  summary: string
}

export function nextWeeklyDates(startDate: string, repeatWeekdays: number[], repeatEveryWeeks: number, count: number, endDate = ''): string[] {
  const days = [...repeatWeekdays].sort((a, b) => a - b)
  const out: string[] = []
  let date = startDate
  let guard = 0
  while (out.length < count && guard < 366 && (!endDate || date <= endDate)) {
    guard += 1
    const weeksOut = Math.floor((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 604800000)
    if (weeksOut % Math.max(1, repeatEveryWeeks) === 0 && days.includes(weekdayOf(date))) out.push(date)
    date = addDays(date, 1)
  }
  return out
}

const LONG_WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const SHORT_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export { timeRangeLabel }

function firstName(label: string): string {
  return label.trim().split(/\s+/)[0] ?? label
}

export function previewHeading(forLabel: string | null): string {
  if (!forLabel) return 'Players will see'
  const parts = forLabel.split('·').map((p) => p.trim()).filter(Boolean)
  const who = parts.length > 1 ? parts[parts.length - 1] : parts[0]
  return `${firstName(who)} will see`
}

function shortDate(isoDate: string, timeZone: string): string {
  return formatDateTime(`${isoDate}T12:00:00Z`, timeZone, { weekday: undefined, hour: undefined, minute: undefined })
}

function longDate(isoDate: string, timeZone: string): string {
  return formatDateTime(`${isoDate}T12:00:00Z`, timeZone, { hour: undefined, minute: undefined })
}

function joinShortDays(days: number[]): string {
  const names = days.map((d) => SHORT_WEEKDAYS[d])
  if (names.length === 2) return `${names[0]} and ${names[1]}`
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

export function offeringPreview(input: PreviewInput): OfferingPreview {
  const range = timeRangeLabel(input.startTime, input.durationMinutes)
  const price = input.priceCents
  const kindPart =
    input.kind === 'group' || input.kind === 'semi_private'
      ? input.free || price === 0
        ? `up to ${input.capacity} players · Free`
        : price == null
          ? `up to ${input.capacity} players`
          : `up to ${input.capacity} players · ${formatMoney(price)} per player`
      : input.free || price === 0
        ? 'Free'
        : price == null
          ? ''
          : `${formatMoney(price)} for ${input.durationMinutes} min`
  if (input.repeat === 'once' || input.repeat === 'slots') {
    return {
      heading: previewHeading(input.forLabel),
      summary: [`${longDate(input.startDate, input.timeZone)}, ${range}`, input.where, kindPart].filter(Boolean).join(' · '),
    }
  }
  const days = [...input.repeatWeekdays].sort((a, b) => a - b)
  const every = days.length === 1 ? LONG_WEEKDAYS[days[0]] : joinShortDays(days)
  const next = nextWeeklyDates(input.startDate, input.repeatWeekdays, input.repeatEveryWeeks, 3, input.endDate)
  const end = input.endDate ? `Repeats until ${longDate(input.endDate, input.timeZone)}.` : 'Repeats until you stop it.'
  const head = [`Every ${every}, ${range}`, input.where, kindPart].filter(Boolean).join(' · ')
  return {
    heading: previewHeading(input.forLabel),
    summary: `${head}. ${next.length ? `Next: ${next.map((d) => shortDate(d, input.timeZone)).join(', ')}. ` : ''}${end}`,
  }
}
