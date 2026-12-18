import { sessionRow, playHubRow, type HubRow } from '@/lib/sessions-hub'
import { businessNow } from '@/server/business-clock'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import type { SessionView } from '@/server/modules/schedule/sessions'
import type { OfferingKind } from '@/lib/format'
import { formatMoney } from '@/lib/format'
import { PastSessionsView } from './past-sessions-view'

type OfferedRow = { id: string; offeringId: string | null; eventId: string | null; title: string; kind: OfferingKind | 'camp' | 'tournament'; startsAt: Date; endsAt: Date; timezone: string; status: string; totalCents: number; counterpart: string | null; bookingAmountCents: number | null; unsettled: boolean }
type MineItem = { id: string; sessionId: string; offeringId: string; priceCents: number; status: string; playerId: string | null; playerName: string; orderStatus: { state: string } | null; session: SessionView }

export default async function SessionsPage() {
  const actor = await requireOnboarded()
  const run = runAs(actor)
  const now = businessNow().getTime()

  const offer: HubRow[] = []
  if (actor.providerId) {
    const offeredPast = await run('sessions.offered', { scope: 'past' })
    for (const r of [...(offeredPast as OfferedRow[])]) {
      const one = r.counterpart != null
      const cents = one ? (r.bookingAmountCents ?? 0) : r.totalCents
      const trail = cents > 0 ? (one ? formatMoney(cents) : `${formatMoney(cents)} total`) : null
      offer.push(sessionRow('offer', `offer:${r.id}`, one ? r.counterpart! : r.title, r.kind,
        { id: r.id, startsAt: r.startsAt, endsAt: r.endsAt, seatsTaken: 1, timezone: r.timezone }, trail, null, now,
        { cancelled: r.status === 'cancelled', flow: cents > 0 ? 'in' : null, due: cents > 0 && r.unsettled }))
    }
  }

  const minePast = await run('bookings.mine', { scope: 'past' })
  const play = [...(minePast as MineItem[])].map((b) => playHubRow(b, now))

  const rows = [...offer, ...play].filter((r) => !r.current).sort((a, b) => b.at - a.at)
  const kids = [...new Map((minePast as MineItem[]).map((b) => [(b.playerId ?? b.playerName) as string, b.playerName] as const)).entries()]
    .map(([key, label]) => ({ key, label }))
  return <PastSessionsView rows={rows} kids={kids} />
}
