import { formatDateTime } from '@/lib/time'

export interface RosterEntry {
  playerId: string
  name: string
  status: 'active' | 'archived'
  nextAt: string | null
  lastAt: string | null
}

export const hasNextLesson = (entry: RosterEntry): boolean => entry.status !== 'archived' && entry.nextAt !== null

const byName = (a: RosterEntry, b: RosterEntry): number =>
  a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || (a.playerId < b.playerId ? -1 : a.playerId > b.playerId ? 1 : 0)

const time = (iso: string): number => new Date(iso).getTime()

const shortClock = (when: string): string => when.replace(/:00( [AP]M)$/, '$1')

export function orderRoster<T extends RosterEntry>(entries: T[]): T[] {
  const upcoming = entries.filter(hasNextLesson).sort((a, b) => time(a.nextAt!) - time(b.nextAt!) || byName(a, b))
  const past = entries.filter((entry) => !hasNextLesson(entry)).sort((a, b) => {
    if (a.lastAt && b.lastAt) return time(b.lastAt) - time(a.lastAt) || byName(a, b)
    if (a.lastAt || b.lastAt) return a.lastAt ? -1 : 1
    return byName(a, b)
  })
  return [...upcoming, ...past]
}

export function rosterFact(entry: RosterEntry, timeZone: string, copy: { next: string; last: string }): string | null {
  if (hasNextLesson(entry)) return copy.next.replace('{when}', shortClock(formatDateTime(entry.nextAt!, timeZone, { month: undefined, day: undefined })))
  if (entry.lastAt) return copy.last.replace('{date}', formatDateTime(entry.lastAt, timeZone, { weekday: undefined, hour: undefined, minute: undefined }))
  return null
}
