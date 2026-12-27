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
import { getBooking, getLesson, getRoster, getSession, getSessionAttendance, listOfferedSessions } from '@/api/sdk.gen'
import { notFound } from 'next/navigation'
import { PastOfferDetail } from './past-offer-detail'
import { PastPlayDetail } from './past-play-detail'

type Params = { side?: string; session?: string; booking?: string; filter?: string; kid?: string; type?: string; year?: string; month?: string }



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
  const backQuery = new URLSearchParams()
  if (filter !== 'all') backQuery.set('filter', filter)
  for (const k of ['kid', 'type', 'year', 'month'] as const) if (params[k]) backQuery.set(k, params[k]!)
  const backText = backQuery.toString()
  const backHref = backText ? `/sessions?${backText}` : '/sessions'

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
    if (!current && (row.kind === 'private' || row.kind === 'semi_private' || row.kind === 'group' || row.kind === 'hitting')) {
      const roster = await ask(getRoster, { path: { sessionId } }).catch(() => null)
      const facts = await ask(getSessionAttendance, { path: { sessionId } }).catch(() => null)
      const absent = new Map((facts?.players ?? []).map((p) => [p.bookingId, p.ifAbsent?.text ?? null]))
      const countable = (roster?.items ?? []).filter((e) => e.status === 'confirmed' || e.status === 'attended' || e.status === 'no_show')
      const players = countable.map((e) => ({
        bookingId: e.bookingId, playerId: e.playerId, playerName: e.playerName, guardianName: e.guardianName, photoUrl: e.photoUrl,
        paid: e.paymentStatus === 'paid' || e.paymentStatus === 'paid_external' || e.paymentStatus === 'credit',
        prepaid: e.paymentStatus === 'credit',
        reminded: e.remindedText != null, mayGotIt: e.actions.markPaid,
        reported: e.sentClaim != null, gotItCents: e.gotItCents, seenCents: e.seenCents,
        attendance: (e.status === 'attended' ? 'attended' : e.status === 'no_show' ? 'no_show' : null) as 'attended' | 'no_show' | null,
        priceCents: e.priceCents,
        ifAbsentText: absent.get(e.bookingId) ?? null,
      }))
      const paidPrices = players.filter((p) => p.paid).map((p) => p.priceCents)
      const perPlayer = paidPrices.length ? [...new Set(paidPrices)].length === 1 ? paidPrices[0] : Math.round(paidPrices.reduce((a, c) => a + c, 0) / paidPrices.length) : null
      const layout = row.kind === 'private' ? 'oneToOne' : row.kind === 'hitting' ? 'hitting' : 'class'
      const first = players[0] ?? null
      const lesson = row.kind !== 'hitting' && first?.playerId
        ? await ask(getLesson, { path: { sessionId, playerId: first.playerId } }).catch(() => null)
        : null
      const day = formatDateTime(row.startsAt, row.timezone, { weekday: 'short', month: 'short', day: 'numeric', hour: undefined, minute: undefined })
      const mins = Math.max(1, Math.round((new Date(row.endsAt).getTime() - new Date(row.startsAt).getTime()) / 60000))
      return (
        <PastOfferDetail backHref={backHref} sessionId={sessionId} kind={row.kind === 'private' ? 'private' : row.kind === 'hitting' ? 'hitting' : 'group'} layout={layout}
          title={row.title} day={day} time={hubWhen(row.startsAt, row.endsAt, row.timezone).split('·')[1].trim()} mins={mins} place={session.locationName}
          offeringId={session.offeringId} editHref={`/sessions/${sessionId}`}
          oneToOne={layout === 'class' || !first ? null : { playerId: first.playerId, playerName: first.playerName, photoUrl: first.photoUrl, priceCents: first.priceCents, paid: first.paid, prepaid: first.prepaid }}
          receipts={players} totals={players.length === 1 && first ? [{ label: C.price, cents: first.priceCents }] : [{ label: C.received, cents: row.receivedCents }, ...(perPlayer !== null ? [{ label: C.perPlayer, cents: perPlayer }] : [])]}
          attendance={players} attendanceVersion={facts?.version ?? null}
          lesson={lesson ? { skills: lesson.workedOn?.skills ?? [], note: lesson.note ?? null, noteMax: lesson.noteMax, mayEdit: lesson.mayEdit, levels: (lesson.levels?.axes ?? []).map((a) => ({ skill: a.skill, tier: a.tier })) } : { skills: [], note: null, noteMax: null, mayEdit: true, levels: [] }}
          writePlayerIds={players.flatMap((p) => (p.playerId ? [p.playerId] : []))}
          capacity={session.capacity} booked={players.length}
          playersLabel={layout === 'hitting' ? C.participants : C.players}
          showSkillsNotes={row.kind !== 'hitting'} />
      )
    }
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
  if (!playCurrent) {
    const actor = await requireOnboarded()
    const lesson = detail.session.kind === 'private' && actor.providerId && detail.booking.playerId
      ? await ask(getLesson, { path: { sessionId: detail.session.id, playerId: detail.booking.playerId } }).catch(() => null)
      : null
    return <PastPlayDetail detail={detail} backHref={backHref} lesson={lesson ? { skills: lesson.workedOn?.skills ?? [], note: lesson.note ?? null } : null} showLesson={detail.session.kind === 'private' && actor.providerId != null} />
  }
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
