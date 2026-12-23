import { sessionRow, playHubRow, type HubRow } from '@/lib/sessions-hub'
import { businessNow } from '@/web/config'
import { requireOnboarded } from '@/web/guards'
import { everything } from '@/web/ask'
import { listBookings, listOfferedSessions } from '@/api/sdk.gen'
import { formatMoney } from '@/lib/format'
import { PastSessionsView } from './past-sessions-view'

export default async function SessionsPage() {
  const actor = await requireOnboarded()
  const now = businessNow().getTime()

  const offer: HubRow[] = []
  if (actor.providerId) {
    const offeredPast = await everything(listOfferedSessions, { query: { scope: 'past' } })
    for (const r of offeredPast) {
      const one = r.counterpart != null
      const cents = one ? (r.bookingAmountCents ?? 0) : r.totalCents
      const trail = cents > 0 ? (one ? formatMoney(cents) : `${formatMoney(cents)} total`) : null
      offer.push(sessionRow('offer', `offer:${r.id}`, one && r.counterpart ? r.counterpart : r.title, r.kind,
        { id: r.id, startsAt: r.startsAt, endsAt: r.endsAt, seatsTaken: 1, timezone: r.timezone }, trail, null, now,
        { cancelled: r.status === 'cancelled', flow: cents > 0 ? 'in' : null, due: cents > 0 && r.unsettled }))
    }
  }

  const minePast = await everything(listBookings, { query: { scope: 'past' } })
  const play = minePast.map((b) => playHubRow(b, now))

  const rows = [...offer, ...play].filter((r) => !r.current).sort((a, b) => b.at - a.at)
  const kids = [...new Map(minePast.map((b) => [b.playerId ?? b.playerName, b.playerName] as const)).entries()]
    .flatMap(([key, label]) => key !== null ? [{ key, label }] : [])
  return <PastSessionsView rows={rows} kids={kids} />
}
