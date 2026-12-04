const ISO = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-](\d{2}):?(\d{2}))$/

export function isCalendarDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false
  const parsed = new Date(`${date}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date
}

export function parseInstant(value: unknown): number | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.getTime()
  if (typeof value !== 'string') return null
  const m = ISO.exec(value)
  if (!m) return null
  const [, y, mo, d, hh, mi, ss = '00', frac = '', zone, oh, om] = m
  if (!isCalendarDate(`${y}-${mo}-${d}`)) return null
  if (Number(hh) > 23 || Number(mi) > 59 || Number(ss) > 59) return null
  if (zone !== 'Z' && (Number(oh) > 23 || Number(om) > 59)) return null
  const offset = zone === 'Z' ? 'Z' : `${zone[0]}${oh}:${om}`
  const ms = Date.parse(`${y}-${mo}-${d}T${hh}:${mi}:${ss}.${(frac + '000').slice(0, 3)}${offset}`)
  return Number.isNaN(ms) ? null : ms
}
