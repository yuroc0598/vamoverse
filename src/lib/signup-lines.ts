import { formatMoney } from './format'
import { atText, monthDay, rangePart } from './move-format'

export interface SignupLineDay { id?: string; startsAt: string | Date; endsAt: string | Date }
export interface SignupLineChild { first: string; optionId: string; groupLabel: string; priceCents: number; days: SignupLineDay[] }
export interface SignupLineOption { label: string; currentPriceCents: number; full: boolean }
export interface SignupLineMember { guardianUserId: string | null }

const iso = (value: string | Date): string => (value instanceof Date ? value.toISOString() : value)

export function joinFirsts(firsts: string[]): string {
  if (firsts.length <= 2) return firsts.join(' and ')
  return `${firsts.slice(0, -1).join(', ')} and ${firsts[firsts.length - 1]}`
}

export function signupOptionLabel(option: SignupLineOption, free: boolean, optionNoun: string, member: SignupLineMember): string {
  const suffix = optionNoun === 'division' ? (member.guardianUserId ? ' per child' : ' per player') : ''
  return `${option.label}${free ? '' : ` · ${formatMoney(option.currentPriceCents)}${suffix}`}${option.full ? ' · waitlist' : ''}`
}

function noonRange(startsAt: string, endsAt: string, timeZone: string): string {
  const end = new Date(endsAt)
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: 'numeric', hour12: false }).formatToParts(end)
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0')
  if (hour === 12 && minute === 0) {
    const range = rangePart(startsAt, endsAt, timeZone)
    return range.replace(/–12 PM$/, '–noon')
  }
  return rangePart(startsAt, endsAt, timeZone)
}

export function signupDatesText(days: SignupLineDay[], timeZone: string): string {
  const instants = days.map((d) => iso(d.startsAt))
  if (instants.length === 1) return monthDay(instants[0], timeZone)
  const dates = instants.map((s) => monthDay(s, timeZone))
  const consecutive = instants.every((s, i) => i === 0 || Math.round((Date.parse(s) - Date.parse(instants[i - 1])) / 86400000) === 1)
  if (consecutive) {
    const first = dates[0].split(' ')
    const last = dates[dates.length - 1].split(' ')
    return first[0] === last[0] ? `${first[0]} ${first[1]}–${last[1]}` : `${dates[0]}–${dates[dates.length - 1]}`
  }
  if (dates.length === 2) return dates.join(' and ')
  return `${dates.slice(0, -1).join(', ')} and ${dates[dates.length - 1]}`
}

export function daysOfGroup<Day extends SignupLineDay>(dayIds: readonly string[] | undefined, days: readonly Day[]): Day[] {
  if (!dayIds?.length) return [...days]
  return days.filter((d) => d.id !== undefined && dayIds.includes(d.id))
}

export function campDaysText(days: SignupLineDay[], timeZone: string): string {
  const byDate = new Map<string, SignupLineDay[]>()
  for (const d of [...days].sort((a, b) => Date.parse(iso(a.startsAt)) - Date.parse(iso(b.startsAt)))) {
    const date = monthDay(iso(d.startsAt), timeZone)
    byDate.set(date, [...(byDate.get(date) ?? []), d])
  }
  const times = [...byDate.values()].map((sessions) => sessions.map((d) => noonRange(iso(d.startsAt), iso(d.endsAt), timeZone)).join(' and '))
  if (new Set(times).size === 1) return `${signupDatesText([...byDate.values()].map((sessions) => sessions[0]), timeZone)} · ${times[0]}`
  return [...byDate.keys()].map((date, i) => `${date} · ${times[i]}`).join(', ')
}

export function signupHeaderLines({ kind, timeZone, children }: {
  kind: string; timeZone: string; children: SignupLineChild[]
}): string[] {
  if (children.length === 0 || children.some((c) => c.days.length === 0)) return []
  const days = children[0].days
  const groups = new Set(children.map((c) => c.optionId))
  if (groups.size > 1) return children.map((c) => `${c.first} · ${c.groupLabel} · ${formatMoney(c.priceCents)}`)
  const firsts = joinFirsts(children.map((c) => c.first))
  const sum = children.length > 1 ? ` · ${children.length} × ${formatMoney(children[0].priceCents)}` : ''
  if (kind === 'tournament') {
    const when = days.length === 1 ? atText(iso(days[0].startsAt), timeZone) : signupDatesText(days, timeZone)
    return [`${firsts} · ${when}${sum}`]
  }
  return [`${firsts} · ${campDaysText(days, timeZone)}${sum}`]
}
