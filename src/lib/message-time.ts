const clean = (s: string) => s.replace(/[\u202f\u00a0]/g, ' ')

const dayKey = (at: Date, zone: string) => {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at)
  const part = (type: string) => parts.find((p) => p.type === type)!.value
  return `${part('year')}-${part('month')}-${part('day')}`
}

export function civilDay(at: Date | string, zone: string): string {
  return dayKey(new Date(at), zone)
}

export function messageTime(at: Date | string, zone: string, now: Date = new Date()): string {
  const when = new Date(at)
  const time = clean(new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit' }).format(when))
  const day = dayKey(when, zone)
  const today = dayKey(now, zone)
  if (day === today) return time
  const date = clean(new Intl.DateTimeFormat('en-US', { timeZone: zone, month: 'short', day: 'numeric', ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }) }).format(when))
  return `${date}, ${time}`
}
