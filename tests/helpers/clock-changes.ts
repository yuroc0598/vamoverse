import { addDays, daysFromToday, weekdayOf } from '@/lib/time'

function nextSunday(month: string, nth: number): string {
  const year = Number(daysFromToday(0).slice(0, 4))
  const [this_, next] = [year, year + 1].map((y) => addDays(`${y}-${month}-01`, ((7 - weekdayOf(`${y}-${month}-01`)) % 7) + 7 * (nth - 1)))
  return this_ > daysFromToday(15) ? this_ : next
}

export const nextSpringForward = (): string => nextSunday('03', 2)
export const nextFallBack = (): string => nextSunday('11', 1)
