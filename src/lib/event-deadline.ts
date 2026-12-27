import { zonedParts, zonedToUtc } from './time'

export function deadlineField(saved: string | null | undefined, timeZone: string): string {
  if (!saved) return ''
  const wall = zonedParts(new Date(saved), timeZone)
  return `${wall.date}T${wall.time}`
}

export function deadlineInstant(field: string, saved: string | null | undefined, timeZone: string): string | null {
  if (field === '') return null
  if (saved && field === deadlineField(saved, timeZone)) return saved
  const [date, time] = field.split('T')
  return zonedToUtc(date, time.slice(0, 5), timeZone).toISOString()
}
