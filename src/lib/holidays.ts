const pad = (n: number) => String(n).padStart(2, '0')
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`

function nthWeekday(year: number, month: number, weekday: number, n: number): string {
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay()
  return iso(year, month, 1 + ((weekday - first + 7) % 7) + (n - 1) * 7)
}

function lastWeekday(year: number, month: number, weekday: number): string {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const last = new Date(Date.UTC(year, month - 1, lastDay)).getUTCDay()
  return iso(year, month, lastDay - ((last - weekday + 7) % 7))
}

function usHolidays(year: number): Map<string, string> {
  return new Map([
    [iso(year, 1, 1), 'New Year’s Day'],
    [nthWeekday(year, 1, 1, 3), 'Martin Luther King Jr. Day'],
    [nthWeekday(year, 2, 1, 3), 'Presidents’ Day'],
    [lastWeekday(year, 5, 1), 'Memorial Day'],
    [iso(year, 6, 19), 'Juneteenth'],
    [iso(year, 7, 4), 'Independence Day'],
    [nthWeekday(year, 9, 1, 1), 'Labor Day'],
    [nthWeekday(year, 10, 1, 2), 'Columbus Day'],
    [iso(year, 11, 11), 'Veterans Day'],
    [nthWeekday(year, 11, 4, 4), 'Thanksgiving'],
    [iso(year, 12, 25), 'Christmas'],
  ])
}

export function holidayOn(date: string): string | null {
  return usHolidays(Number(date.slice(0, 4))).get(date) ?? null
}
