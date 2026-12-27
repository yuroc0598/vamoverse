// These are scheduled civil days, not instants. Never interpret them in the viewer's zone.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function civilDay(value: string) {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!parts) return null
  const year = Number(parts[1])
  const month = Number(parts[2])
  const day = Number(parts[3])
  const label = MONTHS[month - 1]
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const days = month === 2 ? (leap ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31
  return label && year > 0 && day > 0 && day <= days ? { year, month, day, label: `${label} ${day}` } : null
}

export function chatEventDayList(dates: string[]): string | null {
  const days = [...new Set(dates)].map(civilDay).filter((d): d is NonNullable<typeof d> => d !== null)
  if (!days.length) return null
  days.sort((a, b) => a.year - b.year || a.month - b.month || a.day - b.day)
  const parts: string[] = []
  let group: typeof days = []
  const flush = () => {
    if (!group.length) return
    const head = `${MONTHS[group[0].month - 1]} `
    const runs: string[] = []
    let start = group[0].day
    let prev = start
    for (const d of group.slice(1)) {
      if (d.day === prev + 1) prev = d.day
      else {
        runs.push(start === prev ? `${start}` : `${start}–${prev}`)
        start = d.day
        prev = d.day
      }
    }
    runs.push(start === prev ? `${start}` : `${start}–${prev}`)
    parts.push(head + runs.join(', '))
  }
  for (const d of days) {
    const last = group[group.length - 1]
    if (last && (d.year !== last.year || d.month !== last.month)) {
      flush()
      group = []
    }
    group.push(d)
  }
  flush()
  return parts.join(', ')
}

export function chatEventDates({ startDate, endDate }: { startDate: string; endDate: string }): string | null {
  const start = civilDay(startDate)
  const end = civilDay(endDate)
  if (!start || !end || startDate > endDate) return null
  if (startDate === endDate) return start.label
  if (start.year !== end.year) return `${start.label}, ${start.year}–${end.label}, ${end.year}`
  return `${start.label}–${start.month === end.month ? end.day : end.label}`
}
