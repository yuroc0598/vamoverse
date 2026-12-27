import type { HourBlock, SavedHour } from '@/api/types.gen'

export const GRID_START = 6
export const GRID_END = 21
export const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const
const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export const cellKey = (weekday: number, hour: number): string => `${weekday}:${hour}`

function minutesOf(time: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time)
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  if (h > 23 || min > 59) return null
  return h * 60 + min
}

export function blocksToCells(hours: SavedHour[]): { cells: Set<string>; outside: SavedHour[] } {
  const cells = new Set<string>()
  const outside: SavedHour[] = []
  for (const h of hours) {
    const start = minutesOf(h.startTime)
    const end = minutesOf(h.endTime)
    if (start === null || end === null || end <= start) { outside.push(h); continue }
    if (start < GRID_START * 60 || end > GRID_END * 60 || start % 60 !== 0 || end % 60 !== 0) { outside.push(h); continue }
    for (let hour = start / 60; hour < end / 60; hour++) cells.add(cellKey(h.weekday, hour))
  }
  return { cells, outside }
}

export function cellsToBlocks(cells: Set<string>, courtId: string | null): HourBlock[] {
  const byDay = new Map<number, number[]>()
  for (const cell of cells) {
    const [day, hour] = cell.split(':').map(Number)
    if (!Number.isInteger(day) || !Number.isInteger(hour)) continue
    const list = byDay.get(day) ?? []
    list.push(hour)
    byDay.set(day, list)
  }
  const pad = (n: number): string => String(n).padStart(2, '0')
  const blocks: HourBlock[] = []
  for (const [day, hours] of [...byDay].sort((a, b) => a[0] - b[0])) {
    const sorted = [...new Set(hours)].sort((a, b) => a - b)
    let start = sorted[0]
    let prev = sorted[0]
    for (const hour of sorted.slice(1)) {
      if (hour === prev + 1) { prev = hour; continue }
      blocks.push({ weekday: day, startTime: `${pad(start)}:00`, endTime: `${pad(prev + 1)}:00`, courtId })
      start = hour
      prev = hour
    }
    blocks.push({ weekday: day, startTime: `${pad(start)}:00`, endTime: `${pad(prev + 1)}:00`, courtId })
  }
  return blocks
}

function hourLabel(hour: number): { text: string; meridiem: string } {
  const meridiem = hour < 12 ? 'AM' : 'PM'
  const h = hour % 12 === 0 ? 12 : hour % 12
  return { text: String(h), meridiem }
}

function rangeLabel(start: number, end: number): string {
  const a = hourLabel(start)
  const b = hourLabel(end)
  return a.meridiem === b.meridiem ? `${a.text}–${b.text} ${b.meridiem}` : `${a.text} ${a.meridiem}–${b.text} ${b.meridiem}`
}

export function hoursWords(cells: Set<string>): string {
  const byDay = new Map<number, number[]>()
  for (const cell of cells) {
    const [day, hour] = cell.split(':').map(Number)
    if (!Number.isInteger(day) || !Number.isInteger(hour)) continue
    const list = byDay.get(day) ?? []
    list.push(hour)
    byDay.set(day, list)
  }
  const dayRange = (day: number): string | null => {
    const hours = [...new Set(byDay.get(day) ?? [])].sort((a, b) => a - b)
    if (hours.length === 0) return null
    const runs: [number, number][] = []
    let start = hours[0]
    let prev = hours[0]
    for (const hour of hours.slice(1)) {
      if (hour === prev + 1) { prev = hour; continue }
      runs.push([start, prev + 1])
      start = hour
      prev = hour
    }
    runs.push([start, prev + 1])
    return runs.map(([s, e]) => rangeLabel(s, e)).join(', ')
  }
  const parts: string[] = []
  let run: number[] = []
  const flush = () => {
    if (run.length === 0) return
    const label = dayRange(run[0])
    if (label) parts.push(run.length === 1 ? `${DAY_SHORT[run[0]]} ${label}` : `${DAY_SHORT[run[0]]}–${DAY_SHORT[run[run.length - 1]]} ${label}`)
    run = []
  }
  for (const day of DAY_ORDER) {
    const label = dayRange(day)
    if (!label) { flush(); continue }
    if (run.length > 0 && dayRange(run[0]) !== label) flush()
    run.push(day)
  }
  flush()
  return parts.join(', ')
}

export function presetCells(weekdays: number[], start: number, end: number): Set<string> {
  const cells = new Set<string>()
  for (const day of weekdays) for (let hour = start; hour < end; hour++) cells.add(cellKey(day, hour))
  return cells
}
