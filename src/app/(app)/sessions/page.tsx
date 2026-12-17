import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { Avatar } from '@/components/avatar'
import { EpBack } from '@/components/emerald/controls'
import { EmeraldPage } from '@/components/emerald/page'
import { EP, epChip } from '@/components/emerald/styles'
import { cn } from '@/lib/utils'
import { ME_TABS_COPY, SESSIONS_COPY as C, formatMoney } from '@/lib/format'
import { sessionRow, type HubRow } from '@/lib/sessions-hub'
import { businessNow } from '@/server/business-clock'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import type { SessionView } from '@/server/modules/schedule/sessions'
import type { OfferingKind } from '@/lib/format'

type Params = { filter?: string }
type OfferedRow = { id: string; offeringId: string; title: string; kind: OfferingKind; startsAt: Date; endsAt: Date; timezone: string; totalCents: number; counterpart: string | null; bookingAmountCents: number | null }
type MineItem = { id: string; sessionId: string; offeringId: string; priceCents: number; session: SessionView }

const FILTERS = ['all', 'offer', 'play'] as const
type Filter = (typeof FILTERS)[number]
const filterOf = (value: string | undefined): Filter => (FILTERS as readonly string[]).includes(value ?? '') ? (value as Filter) : 'all'

function Row({ row, filter }: { row: HubRow; filter: Filter }) {
  const href = row.side === 'offer'
    ? `/sessions/detail?side=offer&session=${row.sessionId}&filter=${filter}`
    : `/sessions/detail?side=play&session=${row.sessionId}&booking=${row.bookingId}&filter=${filter}`
  return (
    <li>
      <Link href={href} className={cn(EP.row, 'flex min-h-[62px] w-full items-center gap-3 px-1 py-2 text-left')}>
        <Avatar name={row.person} photoUrl={null} size={40} />
        <span className="min-w-0 flex-1">
          <span className={cn('block truncate text-[0.95rem] font-semibold', EP.text.title)}>{row.person}</span>
          <span className={cn('block truncate text-sm', EP.text.title)}>{row.kindLabel}</span>
          <span className={cn('block truncate text-[0.82rem]', EP.text.secondary)}>{row.when}</span>
        </span>
        {row.trail && <span aria-hidden className={cn('text-[0.95rem] font-bold', EP.text.link)}>{row.trail}</span>}
        <ChevronRight aria-hidden className={cn('h-5 w-5 shrink-0', EP.text.secondary)} />
      </Link>
    </li>
  )
}

function Section({ title, rows, filter }: { title: string; rows: HubRow[]; filter: Filter }) {
  if (!rows.length) return null
  return (
    <section aria-label={title}>
      <h2 className={EP.sectionHeading}>{title}</h2>
      <ul>{rows.map((r) => <Row key={r.key} row={r} filter={filter} />)}</ul>
    </section>
  )
}

export default async function SessionsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const actor = await requireOnboarded()
  const run = runAs(actor)
  const filter = filterOf((await searchParams).filter)
  const now = businessNow().getTime()

  const offer: HubRow[] = []
  if (actor.providerId) {
    const [offeredUp, offeredPast] = await Promise.all([
      run('sessions.offered', { scope: 'upcoming' }),
      run('sessions.offered', { scope: 'past' }),
    ])
    for (const r of [...(offeredUp as OfferedRow[]), ...(offeredPast as OfferedRow[])]) {
      const one = r.counterpart != null
      const cents = one ? (r.bookingAmountCents ?? 0) : r.totalCents
      const trail = cents > 0 ? (one ? formatMoney(cents) : `${formatMoney(cents)} total`) : null
      offer.push(sessionRow('offer', `offer:${r.id}`, one ? r.counterpart! : r.title, r.kind,
        { id: r.id, startsAt: r.startsAt, endsAt: r.endsAt, seatsTaken: 1, timezone: r.timezone }, trail, null, now))
    }
  }

  const [mineUp, minePast] = await Promise.all([run('bookings.mine', { scope: 'upcoming' }), run('bookings.mine', { scope: 'past' })])
  const play = [...(mineUp as MineItem[]), ...(minePast as MineItem[])].map((b) =>
    sessionRow('play', `play:${b.id}`, b.session.providerName, b.session.kind,
      { id: b.sessionId, startsAt: b.session.startsAt, endsAt: b.session.endsAt, seatsTaken: 1, timezone: b.session.timezone }, null, b.id, now))

  const showOffer = filter !== 'play'
  const showPlay = filter !== 'offer'
  const split = (rows: HubRow[]) => ({
    current: rows.filter((r) => r.current).sort((a, b) => a.at - b.at),
    past: rows.filter((r) => !r.current).sort((a, b) => b.at - a.at),
  })
  const offerSplit = split(showOffer ? offer : [])
  const playSplit = split(showPlay ? play : [])
  const chips = (
    <div className="flex gap-2" role="group" aria-label={C.title}>
      {FILTERS.filter((f) => f !== 'offer' || actor.providerId).map((f) => (
        <Link key={f} href={f === 'all' ? '/sessions' : `/sessions?filter=${f}`} aria-pressed={filter === f}
          className={epChip({ surface: 'green', selected: filter === f })}>
          {f === 'all' ? C.all : f === 'offer' ? C.offer : C.play}
        </Link>
      ))}
    </div>
  )
  return (
    <EmeraldPage title={C.title} size="default" titleSize="default" back={<EpBack href="/me" label={ME_TABS_COPY.me} />} controls={chips}>
      {filter === 'all' ? (
        <>
          <Section title={C.iOffer} rows={offerSplit.current} filter={filter} />
          <Section title={C.iPlay} rows={playSplit.current} filter={filter} />
          <Section title={C.past} rows={[...offerSplit.past, ...playSplit.past].sort((a, b) => b.at - a.at)} filter={filter} />
        </>
      ) : (
        <>
          <Section title={C.current} rows={[...offerSplit.current, ...playSplit.current].sort((a, b) => a.at - b.at)} filter={filter} />
          <Section title={C.past} rows={[...offerSplit.past, ...playSplit.past].sort((a, b) => b.at - a.at)} filter={filter} />
        </>
      )}
      {(filter === 'all' ? !offer.length && !play.length
        : filter === 'offer' ? !offerSplit.current.length && !offerSplit.past.length
        : !playSplit.current.length && !playSplit.past.length) && (
        <p className={cn('py-6 text-center text-sm', EP.text.secondary)}>{C.nothingYet}</p>
      )}
    </EmeraldPage>
  )
}
