import { addDays, todayIn, zonedToUtc } from '@/lib/time'

export function daysFromToday(days: number, timeZone = 'America/Los_Angeles'): string {
  return addDays(todayIn(timeZone), days)
}

export function nextFallBack(timeZone = 'America/Los_Angeles'): string {
  const starts = (days: number) => zonedToUtc(daysFromToday(days, timeZone), '00:00', timeZone).getTime()
  let days = 1
  while (starts(days + 1) - starts(days) !== 25 * 3_600_000) days += 1
  return daysFromToday(days, timeZone)
}
