import { addDays, zonedParts } from '@/lib/time'

const MINUTE = 60_000
const WINDOW = 36 * 3_600_000

export const offsetAt = (instantMs: number, zone: string) => zonedParts(new Date(instantMs), zone).utcMsOfWallClock - instantMs

export function wallToInstant(date: string, time: string, zone: string): Date {
  const [y, m, d] = date.split('-').map(Number)
  const [hh, mm] = time.split(':').map(Number)
  const wall = Date.UTC(y, m - 1, d, hh, mm)
  const before = offsetAt(wall - WINDOW, zone)
  const after = offsetAt(wall + WINDOW, zone)
  const viaBefore = wall - before
  if (before === after) return new Date(viaBefore)
  const viaAfter = wall - after
  const beforeFits = offsetAt(viaBefore, zone) === before
  const afterFits = offsetAt(viaAfter, zone) === after
  if (beforeFits && afterFits) return new Date(Math.min(viaBefore, viaAfter))
  if (beforeFits) return new Date(viaBefore)
  if (afterFits) return new Date(viaAfter)
  let lo = Math.min(viaBefore, viaAfter)
  let hi = Math.max(viaBefore, viaAfter)
  while (hi - lo > MINUTE) {
    const mid = lo + Math.floor((hi - lo) / (2 * MINUTE)) * MINUTE
    if (offsetAt(mid, zone) === after) hi = mid
    else lo = mid
  }
  return new Date(hi)
}

export function dayBounds(date: string, zone: string): { startsAt: Date; endsAt: Date } {
  return { startsAt: wallToInstant(date, '00:00', zone), endsAt: wallToInstant(addDays(date, 1), '00:00', zone) }
}

export function ambiguousOffset(instantMs: number, zone: string): string | null {
  const wall = instantMs + offsetAt(instantMs, zone)
  const before = offsetAt(wall - WINDOW, zone)
  const after = offsetAt(wall + WINDOW, zone)
  if (before === after) return null
  const bothFit = offsetAt(wall - before, zone) === before && offsetAt(wall - after, zone) === after
  if (!bothFit) return null
  const offset = offsetAt(instantMs, zone)
  const sign = offset < 0 ? '-' : '+'
  const abs = Math.abs(offset) / MINUTE
  return `${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`
}
