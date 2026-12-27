import { firstName, hubWhen, sessionRow, playHubRows, playRegHubRows, type HubRow } from '@/lib/sessions-hub'
import type { CalendarTypeKey } from '@/lib/calendar-scope'
import { businessNow } from '@/web/config'
import { requireOnboarded } from '@/web/guards'
import { ask, everything } from '@/web/ask'
import { listBookings, listOfferedSessions, listPlayers, listRegistrations } from '@/api/sdk.gen'
import { SESSIONS_COPY, formatMoney } from '@/lib/format'
import { PastSessionsView } from './past-sessions-view'

type Params = { kid?: string; type?: string; year?: string; month?: string }

const TYPES: readonly CalendarTypeKey[] = ['all', 'private', 'group', 'hitting', 'camp', 'tournament']

const monthLabel = (year: number, month: number): string =>
  `${new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, 1)))} ${year}`

export default async function SessionsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const actor = await requireOnboarded()
  const params = await searchParams
  const now = businessNow().getTime()

  const offer: HubRow[] = []
  const offerMonths: { year: number; month: number }[] = []
  if (actor.providerId) {
    const offeredPast = await everything(listOfferedSessions, { query: { scope: 'past' } })
    offerMonths.push(...await ask(listOfferedSessions, { query: { scope: 'past', limit: 1 } }).then((p) => (p && 'months' in p ? p.months : [])).catch((): never[] => []))
    for (const r of offeredPast) {
      const one = r.counterpart != null
      const cents = one ? (r.bookingAmountCents ?? 0) : r.totalCents
      const trail = cents > 0 ? (one ? formatMoney(cents) : `${formatMoney(cents)} total`) : null
      const when = hubWhen(r.startsAt, r.endsAt, r.timezone)
      const title = one && r.counterpart
        ? (r.kind === 'hitting' ? SESSIONS_COPY.hittingWith.replace('{name}', firstName(r.counterpart)) : r.kind === 'private' ? SESSIONS_COPY.privateFor.replace('{name}', firstName(r.counterpart)) : r.title)
        : r.title
      offer.push(sessionRow('offer', `offer:${r.id}`, one && r.counterpart ? r.counterpart : r.title, r.kind,
        { id: r.id, startsAt: r.startsAt, endsAt: r.endsAt, seatsTaken: 1, timezone: r.timezone }, trail, null, now,
        { cancelled: r.status === 'cancelled', flow: cents > 0 ? 'in' : null, due: cents > 0 && r.unsettled, title, sub: when }))
    }
  }

  const [minePast, regsPast, family, mineMonths, regMonths] = await Promise.all([
    everything(listBookings, { query: { scope: 'past' } }),
    everything(listRegistrations, { query: { scope: 'past' } }),
    ask(listPlayers, {}),
    ask(listBookings, { query: { scope: 'past', limit: 1 } }).then((p) => (p && 'months' in p ? p.months : [])).catch((): never[] => []),
    ask(listRegistrations, { query: { scope: 'past', limit: 1 } }).then((p) => (p && 'months' in p ? p.months : [])).catch((): never[] => []),
  ])
  const play = [...playHubRows(minePast, now), ...playRegHubRows(regsPast, now)]

  const rows = [...offer, ...play].filter((r) => !r.current).sort((a, b) => b.at - a.at)
  const kids = family.items.filter((p) => p.guardianUserId != null).map((p) => ({ key: p.id, label: firstName(p.displayName) }))
  const kid = params.kid && kids.some((k) => k.key === params.kid) ? params.kid : 'all'
  const type: CalendarTypeKey = TYPES.includes(params.type as CalendarTypeKey) ? params.type as CalendarTypeKey : 'all'
  const year = params.year && /^\d{4}$/.test(params.year) ? params.year : 'all'
  const month = params.month && /^\d{4}-\d{2}$/.test(params.month) ? params.month : 'all'
  const serverMonths = [...offerMonths, ...mineMonths, ...regMonths]
  const months = serverMonths.length
    ? [...new Map(serverMonths.map((m) => [`${m.year}-${String(m.month).padStart(2, '0')}`, monthLabel(m.year, m.month)] as const)).entries()].map(([key, label]) => ({ key, label }))
    : [...new Map(rows.map((r) => [r.monthKey, r.monthLabel] as const)).entries()]
      .sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([key, label]) => ({ key, label }))
  const years = [...new Set(months.map((m) => m.key.slice(0, 4)))].sort().reverse().map((key) => ({ key, label: key }))
  return <PastSessionsView rows={rows} kids={kids} months={months} years={years} initial={{ kid, type, year, month }} fresh={rows.length === 0} coach={actor.providerId != null} />
}
