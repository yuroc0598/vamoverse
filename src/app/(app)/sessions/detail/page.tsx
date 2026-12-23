import { Avatar } from '@/components/avatar'
import { EpBack } from '@/components/emerald/controls'
import { EmeraldPage } from '@/components/emerald/page'
import { EP } from '@/components/emerald/styles'
import { cn } from '@/lib/utils'
import { SESSIONS_COPY as C, PAY_COPY, formatMoney } from '@/lib/format'
import { formatDateTime } from '@/lib/time'
import { hubWhen } from '@/lib/sessions-hub'
import { orNotFound, requireOnboarded } from '@/web/guards'
import { businessNow } from '@/web/config'
import { ask, everything } from '@/web/ask'
import { getBooking, getSession, listOfferedSessions } from '@/api/sdk.gen'
import { notFound } from 'next/navigation'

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
  await requireOnboarded()
  const params = await searchParams
  const side = params.side === 'play' ? 'play' : 'offer'
  const filter = params.filter === 'offer' || params.filter === 'play' ? params.filter : 'all'
  const backHref = filter === 'all' ? '/sessions' : `/sessions?filter=${filter}`

  if (side === 'offer') {
    const sessionId = params.session ?? ''
    const [view, offeredUp, offeredPast] = await Promise.all([
      orNotFound(ask(getSession, { path: { sessionId } })),
      everything(listOfferedSessions, { query: { scope: 'upcoming' } }).catch(() => []),
      everything(listOfferedSessions, { query: { scope: 'past' } }).catch(() => []),
    ])
    const session = view.session
    const row = [...offeredUp, ...offeredPast].find((r) => r.id === sessionId)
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

  const detail = await orNotFound(ask(getBooking, { path: { bookingId: params.booking ?? '' } }))
  const playCurrent = new Date(detail.session.endsAt).getTime() > businessNow().getTime()
  const reviewHeld = detail.paymentReview?.status === 'pending'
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
