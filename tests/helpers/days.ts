import { addDays, todayIn } from '@/lib/time'

export function daysFromToday(days: number, timeZone = 'America/Los_Angeles'): string {
  return addDays(todayIn(timeZone), days)
}
