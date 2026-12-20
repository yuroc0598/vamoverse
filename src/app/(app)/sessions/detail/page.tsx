import { Avatar } from '@/components/avatar'
import { EpBack } from '@/components/emerald/controls'
import { EmeraldPage } from '@/components/emerald/page'
import { EP } from '@/components/emerald/styles'
import { cn } from '@/lib/utils'
import { SESSIONS_COPY as C, PAY_COPY, formatMoney, type OfferingKind } from '@/lib/format'
import { formatDateTime } from '@/lib/time'
import { hubWhen } from '@/lib/sessions-hub'
import { orNotFound, requireOnboarded } from '@/server/auth/guards'
import { businessNow } from '@/server/business-clock'
import { runAs } from '@/server/commands/run'
import { notFound } from 'next/navigation'
type OfferedRow = { id: string; title: string; kind: string; startsAt: Date; endsAt: Date; timezone: string; totalCents: number; counterpart: string | null; bookingAmountCents: number | null }

type Params = { side?: string; session?: string; booking?: string; filter?: string }



function Fact({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={cn(EP.row, 'flex min-h-[52px] items-center justify-between gap-3 px-1 py-2.5')}>
      <span className={cn('text-[0.95rem]', EP.text.title)}>{label}</span>
      <span className={cn('text-right text-[0.95rem]', strong ? cn('font-bold', EP.text.link) : EP.text.title)}>{value}</span>
    </div>
  )
}

export default async function SessionDetailPage({ searchParams }: { searchParams: Promise<Params> }) {
  const actor = await requireOnboarded()
  const run = runAs(actor)
  const params = await searchParams
  const side = params.side === 'play' ? 'play' : 'offer'
  const filter = params.filter === 'offer' || params.filter === 'play' ? params.filter : 'all'
  const backHref = filter === 'all' ? '/sessions' : `/sessions?filter=${filter}`

  if (side === 'offer') {
    const sessionId = params.session ?? ''
    const [view, offeredUp, offeredPast] = await Promise.all([
      orNotFound(run('sessions.view', { sessionId })),
      run('sessions.offered', { scope: 'upcoming' }).catch(() => []),
      run('sessions.offered', { scope: 'past' }).catch(() => []),
    ])
    const session = (view as { session: { startsAt: Date; endsAt: Date; timezone: string; locationName: string | null } }).session
    const row = [...(offeredUp as OfferedRow[]), ...(offeredPast as OfferedRow[])].find((r) => r.id === sessionId)
    if (!row) notFound()
    const current = new Date(row.endsAt).getTime() > businessNow().getTime()
    const day = formatDateTime(row.startsAt, row.timezone, { weekday: 'short', month: 'short', day: 'numeric', hour: undefined, minute: undefined })
    const earn = (row.counterpart != null ? row.bookingAmountCents : row.totalCents) ?? 0
    const heading = row.counterpart != null
      ? (<span className="inline-flex items-center gap-2"><Avatar name={row.counterpart} photoUrl={null} size={28} />{row.counterpart}</span>)
      : `${row.title} · ${day}`
    return (
      <EmeraldPage title={heading} size="default" titleSize="default" back={<EpBack href={backHref} label={C.title} />}>
        <section aria-label={C.details}>
          <h2 className={EP.sectionHeading}>{C.details.toUpperCase()}</h2>
          <Fact label={C.date} value={formatDateTime(row.startsAt, row.timezone, { weekday: 'short', month: 'short', day: 'numeric', hour: undefined, minute: undefined })} />
          <Fact label={C.time} value={hubWhen(row.startsAt, row.endsAt, row.timezone).split('·')[1].trim()} />
          {session.locationName && <Fact label={C.location} value={session.locationName} />}
          <Fact label={current ? C.youEarn : C.youEarned} value={formatMoney(earn)} strong />
        </section>
      </EmeraldPage>
    )
  }

  const detail = await orNotFound(run('bookings.get', { bookingId: params.booking ?? '' })) as unknown as {
    booking: { priceCents: number; paymentStatus: string; payMethod: string | null }; session: { providerName: string; startsAt: Date; endsAt: Date; timezone: string; locationName: string | null }
    paymentReview?: { status: 'pending' | 'resolved'; transferred?: boolean } | null
  }
  const playCurrent = new Date(detail.session.endsAt).getTime() > businessNow().getTime()
  const reviewHeld = detail.paymentReview?.status === 'pending'
  // CTO copy: never claim "funds held" when the money already moved
  // (captured pre-block, or paid outside the app).
  const moved = detail.paymentReview?.transferred === true || detail.booking.paymentStatus === 'paid_external'
  const heldLabel = moved ? PAY_COPY.paymentReviewTransferred : PAY_COPY.paymentHeld
  const heldDetail = moved ? PAY_COPY.paymentReviewTransferredDetail : PAY_COPY.paymentHeldDetail
  return (
    <EmeraldPage title={detail.session.providerName} size="default" titleSize="default" back={<EpBack href={backHref} label={C.title} />}>
      <section aria-label={C.details}>
        <h2 className={EP.sectionHeading}>{C.details.toUpperCase()}</h2>
        <Fact label={C.date} value={formatDateTime(detail.session.startsAt, detail.session.timezone, { weekday: 'short', month: 'short', day: 'numeric', hour: undefined, minute: undefined })} />
        <Fact label={C.time} value={hubWhen(detail.session.startsAt, detail.session.endsAt, detail.session.timezone).split('·')[1].trim()} />
        {detail.session.locationName && <Fact label={C.location} value={detail.session.locationName} />}
        <Fact label={playCurrent ? C.youPay : C.youPaid} value={formatMoney(detail.booking.priceCents)} />
        {reviewHeld && <Fact label={heldLabel} value={heldDetail} />}
      </section>
    </EmeraldPage>
  )
}
