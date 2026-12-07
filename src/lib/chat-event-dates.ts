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

export function chatEventDates({ startDate, endDate }: { startDate: string; endDate: string }): string | null {
  const start = civilDay(startDate)
  const end = civilDay(endDate)
  if (!start || !end || startDate > endDate) return null
  if (startDate === endDate) return start.label
  if (start.year !== end.year) return `${start.label}, ${start.year}–${end.label}, ${end.year}`
  return `${start.label}–${start.month === end.month ? end.day : end.label}`
}
