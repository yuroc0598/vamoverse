import { formatTimeRange } from '@/lib/format'

export interface CampDayFacts { id: string; startsAt: Date | string; endsAt: Date | string; status: string; cancelReason?: string | null; sessionLabel?: string | null }

export function chosenDayFacts(day: CampDayFacts | undefined, timeZone: string): { day: string; status: string } | null {
  if (!day) return null
  const hours = formatTimeRange(day.startsAt, day.endsAt, timeZone)
  return {
    day: new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(day.startsAt)),
    status: day.status === 'cancelled' ? ['Cancelled', day.sessionLabel ? hours : null, day.cancelReason].filter(Boolean).join(' · ') : hours,
  }
}
