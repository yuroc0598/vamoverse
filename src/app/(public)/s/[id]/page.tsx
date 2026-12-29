import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { withFrom, backTo } from '@/lib/back'
import { businessNow } from '@/web/config'
import { ChevronRight, Clock, CreditCard, MapPin, Users } from 'lucide-react'
import { BackLink } from '@/components/back-to-me'
import { Avatar } from '@/components/avatar'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { formatDateTime, timeRangeBetween } from '@/lib/time'
import { bookingPath } from '@/web/links'
import { OPEN_STATUSES } from '@/web/money'
import { isPerLesson } from '@/web/money'
import { orNotFound, currentVisitor } from '@/web/guards'
import { ask } from '@/web/ask'
import { getCoach, getJoinQuote, getJoinRequest, getSeries, getSession, listBookings } from '@/api/sdk.gen'
import type { HowToPay } from '@/api/types.gen'
import { AppError } from '@/web/errors'
import { BookingSheetOpener } from './booking-sheet'
import { askDateStatusOf, askQuoteOf, checkingBookingOf, dateNoteOf, keepsSpot, levelLabel, pastSessionKept, resolveDateTarget, seriesFirstPickable, seriesPatternLine, sheetFamilyOf, titleWithAges, whoInLine, yourDateRight, yourDateStateOf } from './which-date'
import { FIND_ORIGIN } from '@/lib/find-r4'
import { spotOpenedLabel } from '@/lib/session-child'
import { BOOKING_COPY, CHECKING_COPY, HOLD_COPY, KIND_LABELS, OFFERING_NOUNS, ERROR_REASONS, CLASS_WAITLIST_COPY, JOIN_REQUEST_COPY, ME_TABS_COPY, OFFER_COPY, SESSION_DETAILS_COPY, TO_PAY_COPY, formatHeldUntil, formatMoney, seatsLabel } from '@/lib/format'
import { HoldNotice } from '@/components/hold-notice'
import { checkoutNoticeOf } from '@/app/pay/return/return-state'
import type { AskDateState } from '@/components/ask-to-join'
import { isCivilDate } from '@/lib/calendar-origin'

async function load(id: string) {
  const actor = await currentVisitor()
  try {
    return { actor, view: await orNotFound(ask(getSession, { path: { sessionId: id } })), blocked: null }
  } catch (error) {
    if (error instanceof AppError && error.code === 'forbidden') return { actor, view: null, blocked: error.message }
    throw error
  }
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { view } = await load((await params).id).catch(() => ({ view: null }))
  if (!view) return { title: 'Tennis lesson' }
  const { session } = view
  const title = `${session.title} · ${session.providerName}`
  const description = `${formatDateTime(session.startsAt, session.timezone)}${session.locationName ? ` at ${session.locationName}` : ''}. Book in seconds; no app needed.`
  return { title, description, openGraph: { title, description } }
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name

export default async function SessionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ cancelled?: string; checkout?: string; players?: string; from?: string | string[]; date?: string; for?: string; sheet?: string }> }) {
  const { id } = await params
  const query = await searchParams
  const day = typeof query.date === 'string' && isCivilDate(query.date) ? query.date : null
  const here = day ? `/s/${id}?date=${day}` : `/s/${id}`
  const { actor, view, blocked } = await load(id)
  if (!view) {
    return (
      <section className="rounded-2xl border bg-white p-6">
        <h1 className="text-lg font-semibold">{blocked ?? 'This lesson isn’t available.'}</h1>
        {!actor ? (
          <Link href={`/login?next=${encodeURIComponent(here)}`} className="mt-4 block rounded-xl border bg-white p-4 text-center font-medium hover:border-clay-500">Sign in to see it</Link>
        ) : (
          <Link href={FIND_ORIGIN} className="mt-4 block rounded-xl border bg-white p-4 text-center font-medium hover:border-clay-500">Find a coach</Link>
        )}
      </section>
    )
  }
  const { session } = view
  const signedIn = Boolean(actor)
  const series = session.offeringId ? await ask(getSeries, { path: { offeringId: session.offeringId } }).catch(() => null) : null
  const dates = series?.sessions ?? []
  if (dates.length) {
    const target = resolveDateTarget(dates, typeof query.date === 'string' ? query.date : undefined, id, session.timezone)
    if (target !== id) {
      const kept = new URLSearchParams()
      if (typeof query.players === 'string' && query.players) kept.set('players', query.players)
      if (typeof query.from === 'string' && query.from) kept.set('from', query.from)
      if (typeof query.for === 'string' && query.for) kept.set('for', query.for)
      redirect(kept.toString() ? `/s/${target}?${kept.toString()}` : `/s/${target}`)
    }
  }
  const weekly = dates.length >= 2
  const row = series?.series ?? null
  const pattern = row?.repeatWeekdays?.[0] != null && row.startTime ? { weekday: row.repeatWeekdays[0], startTime: row.startTime } : null
  const openBookings = view.bookings.filter((b) => OPEN_STATUSES.some((s) => s === b.status))
  const hitting = session.kind === 'hitting'
  const isClass = session.kind === 'group' || session.kind === 'semi_private'
  const full = session.seatsTaken >= session.capacity
  const bookedHereIds = openBookings.filter((b) => b.status !== 'requested').map((b) => b.playerId)
  const invites = view.invitedPlayers.map((p) => ({ playerId: p.playerId, line: p.holdUntil ? JOIN_REQUEST_COPY.invitedHeld.replace('{when}', formatHeldUntil(p.holdUntil, session.timezone)) : CLASS_WAITLIST_COPY.invitedBadge, inviteLink: p.inviteLink }))
  const sheetFamily = sheetFamilyOf(view.family, bookedHereIds, hitting, Object.fromEntries(invites.map((i) => [i.playerId, i.line])))
  const hereOpen = !signedIn || sheetFamily.some((p) => !p.blocked)
  const memberIds = sheetFamily.map((p) => p.id)
  const checkingBooking = checkingBookingOf(openBookings)
  const notice = checkoutNoticeOf({ checkout: typeof query.checkout === 'string' ? query.checkout : undefined, cancelled: query.cancelled })
  const checking = notice === 'cancelled' ? undefined : checkingBooking
  const [mineUpcoming, minePast, coachPage] = signedIn ? await Promise.all([
    ask(listBookings, { query: { scope: 'upcoming' } }).then((p) => { const now = new Date(); return p.items.filter((b) => b.offeringId === session.offeringId && b.status !== 'cancelled' && b.status !== 'late_cancelled' && new Date(b.session.endsAt).getTime() > now.getTime()) }, () => []),
    ask(listBookings, { query: { scope: 'past' } }).then((p) => { const now = new Date(); return p.items.filter((b) => b.offeringId === session.offeringId && pastSessionKept(b, now)) }, () => []),
    ask(getCoach, { path: { slug: session.providerSlug } }).catch(() => null),
  ]) : [[], [], null]
  const firstFree = signedIn ? seriesFirstPickable(dates, mineUpcoming, memberIds) : null
  const heldMine = checkingBooking && notice === 'cancelled' ? mineUpcoming.find((b) => b.id === checkingBooking.id && b.holdExpiresAt) : undefined
  const showPanel = view.bookable
  const dateNotes = Object.fromEntries(dates.map((d) => [d.id, signedIn ? dateNoteOf(d.id, mineUpcoming, memberIds, firstName(session.providerName)) : { grey: false, note: null }]))
  const variant = isClass && mineUpcoming.length > 0
  const level = levelLabel(session.levelSystem, session.levelMin, session.levelMax)
  const open = sheetFamily.filter((p) => !p.blocked)
  const needy = open.filter((p) => p.needsApproval)
  const fetchAsk = signedIn && !view.isOwner && session.levelSystem != null && !full && needy.length > 0
  let askDates: AskDateState[] = []
  if (fetchAsk && needy[0]) {
    const askerIds = new Set(needy.map((p) => p.id))
    const asker = needy[0]
    const quotes = await Promise.all(dates.map(async (s) => {
      const req = mineUpcoming.find((b) => b.sessionId === s.id && b.playerId === asker.id && b.status === 'requested')
      const [q, card] = await Promise.all([
        ask(getJoinQuote, { path: { sessionId: s.id }, query: { playerId: asker.id } }).catch(() => null),
        req ? ask(getJoinRequest, { path: { bookingId: req.id } }).catch(() => null) : null,
      ])
      if (!q) return null
      const again = card && card.changed && card.changed.length > 0
        ? { playerId: asker.id, requestId: card.requestId, note: card.changedNote, changed: card.changed }
        : null
      return { ...askDateStatusOf(s.id, mineUpcoming, askerIds), quote: askQuoteOf(q), askAgain: again } as AskDateState
    }))
    askDates = quotes.filter((q): q is AskDateState => q !== null)
  }
  const askProps = fetchAsk && needy[0] && askDates.length ? {
    coachFirst: firstName(session.providerName),
    playerName: needy[0].name,
    timeZone: session.timezone,
    dates: askDates,
    initialSessionId: session.id,
    playerIds: needy.map((p) => p.id),
    cancelSentence: null,
    token: null,
  } : null
  const displayedBookings = !variant ? (hitting ? openBookings : openBookings.slice(0, 1)).filter((b) => b.id !== checkingBooking?.id && b.status !== 'invited') : []
  const rows = (
    <dl className="space-y-3 text-sm">
      <div className="flex justify-between gap-4"><dt className="text-muted-foreground">{SESSION_DETAILS_COPY.when}</dt><dd className="text-right font-medium">{formatDateTime(session.startsAt, session.timezone, { hour: undefined, minute: undefined })} · {timeRangeBetween(session.startsAt, session.endsAt, session.timezone)}</dd></div>
      <div className="flex items-center justify-between gap-4"><dt className="text-muted-foreground">{SESSION_DETAILS_COPY.with}</dt><dd><Link href={withFrom(`/p/${session.providerSlug}`, `/s/${session.id}`)} className="flex items-center gap-2 font-medium hover:underline"><Avatar name={session.providerName} photoUrl={coachPage?.provider.avatarUrl} size={28} />{session.providerName}</Link></dd></div>
      {session.locationName && (
        <div className="flex justify-between gap-4"><dt className="text-muted-foreground">{SESSION_DETAILS_COPY.place}</dt><dd className="text-right"><p className="font-medium">{session.locationName}</p>
          {session.note && <p className="text-muted-foreground">{session.note}</p>}
          {session.description && session.description !== session.note && <p className="text-muted-foreground">{session.description}</p>}
          {level && <p className="text-muted-foreground">Level {level}</p>}
          {session.locationAddress && <p className="text-muted-foreground">{session.locationAddress}</p>}
        </dd></div>
      )}
      <div className="flex justify-between gap-4"><dt className="text-muted-foreground">{SESSION_DETAILS_COPY.price}</dt><dd className="font-medium">{formatMoney(session.priceCents)} per player</dd></div>
      {isClass && (
        <div className="flex justify-between gap-4"><dt className="text-muted-foreground">{SESSION_DETAILS_COPY.spotsOn.replace('{date}', formatDateTime(session.startsAt, session.timezone, { hour: undefined, minute: undefined }))}</dt><dd className="font-medium">{view.invited ? CLASS_WAITLIST_COPY.invitedBadge : seatsLabel(session.seatsTaken, session.capacity)}</dd></div>
      )}
    </dl>
  )
  const coachFirst = firstName(session.providerName)
  const dateLine = (startsAt: Date | string, endsAt: Date | string) => `${formatDateTime(startsAt, session.timezone, { hour: undefined, minute: undefined })} · ${timeRangeBetween(startsAt, endsAt, session.timezone)}`
  const bookingsList = (items: typeof mineUpcoming, dir: 'asc' | 'desc') => (
    <ul className="divide-y rounded-xl border bg-white">
      {[...items].sort((a, b) => dir === 'asc'
        ? new Date(a.session.startsAt).getTime() - new Date(b.session.startsAt).getTime()
        : new Date(b.session.startsAt).getTime() - new Date(a.session.startsAt).getTime()).map((b) => {
        const state = yourDateStateOf(b.status)
        const note = state && state !== 'booked' ? yourDateRight(state, coachFirst, b.position ?? null, b.offerExpiresAt ? formatHeldUntil(b.offerExpiresAt, session.timezone) : null) : null
        return (
          <li key={b.id}>
            <Link href={withFrom(bookingPath(b.id), `/s/${session.id}`)} className="flex items-center justify-between gap-3 p-4 hover:bg-gray-50">
              <span className="flex items-center gap-3">
                <Avatar name={b.playerName} size={34} />
                <span><span className="block text-sm font-medium">{dateLine(b.session.startsAt, b.session.endsAt)}</span>
                  <span className="block text-sm text-muted-foreground">{state === 'opened' ? `${firstName(b.playerName)} · ${note}` : firstName(b.playerName)}</span></span>
              </span>
              <span className="flex items-center gap-2">
                {note && state !== 'opened' && <span className="shrink-0 text-sm text-muted-foreground">{note}</span>}
                <ChevronRight className="h-5 w-5 text-muted-foreground" aria-hidden />
              </span>
            </Link>
          </li>
        )
      })}
    </ul>
  )
  const back = backTo(typeof query.from === 'string' ? query.from : undefined, { href: FIND_ORIGIN, label: ME_TABS_COPY.find })
  const cardPattern = seriesPatternLine(row?.repeatWeekdays ?? [], row?.startTime ?? null, session.startsAt, session.endsAt, session.timezone)
  const mapHref = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([session.locationName, session.locationAddress].filter(Boolean).join(', '))}`
  const inHere = mineUpcoming.filter((b) => b.sessionId === session.id && (b.status === 'confirmed' || b.status === 'held' || b.status === 'attended'))
  const openedHere = mineUpcoming.filter((b) => b.sessionId === session.id && b.status === 'offered')
  const children = new Set(view.family.filter((p) => p.guardianUserId).map((p) => p.id))
  const spotsValue = openedHere.length
    ? spotOpenedLabel(openedHere.filter((b) => b.playerId && children.has(b.playerId)).map((b) => firstName(b.playerName)))
    : inHere.length ? whoInLine(inHere.map((b) => firstName(b.playerName))) : seatsLabel(session.seatsTaken, session.capacity)
  const cardNote = [session.note, session.description && session.description !== session.note ? session.description : null, level ? `Level ${level}` : null].filter(Boolean).join(' · ')
  return (
    <div className="space-y-6 pb-[var(--tab-bar-height,calc(62px+env(safe-area-inset-bottom)))] md:pb-0">
      <div className="rounded-2xl bg-[#F1F6F3] p-4">
        <div className="flex items-center gap-3">
          <BackLink href={back.href} label={back.label} round />
          <h1 className="text-lg font-bold">{variant ? SESSION_DETAILS_COPY.eventTitle : SESSION_DETAILS_COPY.title}</h1>
        </div>
      </div>
      {session.status === 'cancelled' && <Badge variant="error">Cancelled{session.cancelReason ? `: ${session.cancelReason}` : ''}</Badge>}
      {variant ? (
        <>
          <section className="relative overflow-hidden rounded-[20px] p-4" style={{ backgroundColor: '#F0EAFA' }}>
            <svg aria-hidden className="pointer-events-none absolute -right-6 -top-8 h-40 w-40" viewBox="0 0 100 100" style={{ transform: 'rotate(32deg)', opacity: 0.085, color: '#6B3FA0' }}>
              <g fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="10" y="10" width="80" height="80" />
                <line x1="10" y1="50" x2="90" y2="50" />
                <line x1="50" y1="10" x2="50" y2="90" />
              </g>
            </svg>
            <p className="flex items-center gap-1.5 text-sm font-semibold" style={{ color: '#6B3FA0' }}><Users className="h-[21px] w-[21px]" aria-hidden />{`${KIND_LABELS[session.kind]}s`}</p>
            <p className="mt-1 text-[23px] font-bold leading-tight md:text-[26px]" style={{ color: '#172327' }}>{titleWithAges(session.title, session.ageMin, session.ageMax)}</p>
            <p className="mt-1 flex items-center gap-1.5 text-base font-semibold" style={{ color: '#6B3FA0' }}><Clock className="h-4 w-4" aria-hidden />{cardPattern}</p>
            {session.locationName && (
              <Link href={mapHref} target="_blank" rel="noreferrer" className="mt-2 flex min-h-11 items-center justify-between gap-2 border-t pt-2 text-[15px] font-medium" style={{ borderColor: 'rgba(107,63,160,0.25)', color: '#172327' }}>
                <span className="flex items-center gap-1.5"><MapPin className="h-4 w-4 shrink-0" aria-hidden style={{ color: '#6B3FA0' }} />{session.locationName}</span>
                <ChevronRight className="h-4 w-4 shrink-0" aria-hidden style={{ color: '#6B3FA0' }} />
              </Link>
            )}
          </section>
          <section className="rounded-[15px] border bg-white" style={{ borderColor: '#E0E8E4' }}>
            <Link href={withFrom(`/p/${session.providerSlug}`, `/s/${session.id}`)} className="flex h-[54px] items-center gap-3 px-4 hover:bg-gray-50">
              <Avatar name={session.providerName} photoUrl={coachPage?.provider.avatarUrl} size={34} />
              <span><span className="block text-xs" style={{ color: '#566761' }}>{SESSION_DETAILS_COPY.coach}</span>
                <span className="block text-[15px] font-semibold">{session.providerName}</span></span>
            </Link>
            <div className="flex h-[54px] items-center gap-3 border-t px-4" style={{ borderColor: '#E0E8E4' }}>
              <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-gray-100"><CreditCard className="h-5 w-5 text-muted-foreground" aria-hidden /></span>
              <span><span className="block text-xs" style={{ color: '#566761' }}>{SESSION_DETAILS_COPY.price}</span>
                <span className="block text-[15px] font-semibold">{formatMoney(session.priceCents)}</span></span>
            </div>
            <div className="flex h-[54px] items-center gap-3 border-t px-4" style={{ borderColor: '#E0E8E4' }}>
              <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-gray-100"><Users className="h-5 w-5 text-muted-foreground" aria-hidden /></span>
              <span><span className="block text-xs" style={{ color: '#566761' }}>{SESSION_DETAILS_COPY.spotsOn.replace('{date}', formatDateTime(session.startsAt, session.timezone, { hour: undefined, minute: undefined }))}</span>
                <span className="block text-[15px] font-semibold">{spotsValue}</span></span>
            </div>
          </section>
          {cardNote && <p className="text-sm" style={{ color: '#43564E' }}>{cardNote}</p>}
          <div>
            <h2 className="mb-2 text-sm font-semibold">{SESSION_DETAILS_COPY.yourBookings}</h2>
            {bookingsList(mineUpcoming, 'asc')}
          </div>
          {minePast.length > 0 && (
            <div>
              <h2 className="mb-2 text-sm font-semibold">{SESSION_DETAILS_COPY.pastSessions}</h2>
              {bookingsList(minePast, 'desc')}
            </div>
          )}
        </>
      ) : (
        <section>
          <h2 className="mb-2 text-sm font-semibold">{titleWithAges(session.title, session.ageMin, session.ageMax)}</h2>
          <div className="rounded-2xl border bg-white p-6">{rows}</div>
        </section>
      )}
      {view.invitedPlayers.length > 0 && (
        <div className="mt-4 space-y-2">
          {view.invitedPlayers.map((p) => (
            <Link key={p.playerId} href={p.inviteLink} className="flex items-center justify-between gap-3 rounded-xl border bg-white p-4 hover:border-clay-500">
              <span className="text-sm font-medium">{formatDateTime(session.startsAt, session.timezone, { hour: undefined, minute: undefined })} · {timeRangeBetween(session.startsAt, session.endsAt, session.timezone)}{p.holdUntil ? ` · ${TO_PAY_COPY.heldUntil.replace('{time}', formatHeldUntil(p.holdUntil, session.timezone))}` : ''}</span>
              <span className="shrink-0 text-sm font-semibold text-emerald-pearl-emerald-green">{OFFER_COPY.reviewInvite}</span>
              <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
            </Link>
          ))}
        </div>
      )}

      {view.isOwner ? (
        <div className="space-y-2">
          <p className="text-center text-sm text-muted-foreground">{ERROR_REASONS.own_session}</p>
          <Link href={withFrom(`/sessions/${session.id}`, `/s/${session.id}`)} className="block rounded-xl border bg-white p-4 text-center font-medium hover:border-clay-500">{`Manage this ${OFFERING_NOUNS[session.kind]}`}</Link>
        </div>
      ) : (
        <>
          {checking && (
            <Link href={withFrom(bookingPath(checking.id), `/s/${session.id}`)} className="block rounded-xl border bg-white p-4 text-center hover:border-clay-500">
              <p className="font-medium">{CHECKING_COPY.title}</p>
              <p className="mt-1 text-sm text-muted-foreground">{CHECKING_COPY.body}</p>
            </Link>
          )}
          {notice === 'cancelled' && (heldMine?.holdExpiresAt ? (
            <HoldNotice hold={{ text: HOLD_COPY.held.replace('{time}', formatHeldUntil(heldMine.holdExpiresAt, session.timezone)), payLabel: HOLD_COPY.payNow, letGoLabel: HOLD_COPY.letGo }} target={{ bookingId: heldMine.id }} token={null} />
          ) : signedIn && !keepsSpot(mineUpcoming, session.id) && (
            <p className="rounded-xl bg-gray-100 p-4 text-sm">{HOLD_COPY.notHeld}</p>
          ))}
          {displayedBookings.map((b) => {
            const player = hitting ? view.family.find((p) => p.id === b.playerId) : null
            return <Link key={b.id} href={withFrom(bookingPath(b.id), `/s/${session.id}`)} className="block rounded-xl border bg-white p-4 text-center font-medium hover:border-clay-500">
              {player?.guardianUserId ? `${player.displayName} has` : 'You have'} a booking here ({b.status}). View or change it →
            </Link>
          })}
          {showPanel && signedIn && (
            <div className="sticky bottom-[calc(var(--tab-bar-height,0px)+0.75rem)] z-10">
            {!hereOpen && firstFree != null && firstFree !== session.id ? (
              <Button className="w-full bg-[#406B59] text-white hover:bg-[#406B59] hover:text-white" asChild><Link href={`/s/${firstFree}?sheet=1`}>{SESSION_DETAILS_COPY.seeOptions}</Link></Button>
            ) : (
            <BookingSheetOpener title={session.title} ask={askProps} startOpen={query.sheet === '1'}
              session={session} sessions={dates} pickedId={session.id} weekly={weekly} pattern={pattern} signedIn
              family={sheetFamily} picked={(typeof query.players === 'string' ? query.players : '').split(',').filter(Boolean)}
              noun={OFFERING_NOUNS[session.kind]} credits={view.credits} full={full} payOptions={session.payOptions}
              suggestedMethod={view.suggestedMethod} perLesson={isPerLesson(session)} dateNotes={dateNotes}
              sessionHow={(view as typeof view & { howToPay?: HowToPay | null }).howToPay ?? null}
              invites={invites}
              nowMs={businessNow().getTime()}
              query={{ players: typeof query.players === 'string' ? query.players : undefined, from: typeof query.from === 'string' ? query.from : undefined, for: typeof query.for === 'string' ? query.for : undefined }} />
            )}
            </div>
          )}
          {showPanel && !signedIn && (
            <div className="sticky bottom-[calc(var(--tab-bar-height,0px)+0.75rem)] z-10">
            <Link href={`/login?next=${encodeURIComponent(`/s/${session.id}`)}`}
              className="flex h-11 w-full items-center justify-center rounded-xl bg-clay-500 text-sm font-semibold text-white hover:bg-clay-600">{BOOKING_COPY.signInButton}</Link>
            </div>
          )}
          {!showPanel && !variant && !displayedBookings.length && !checking && notice !== 'cancelled' && (
            <p className="text-center text-sm text-muted-foreground">{view.busyText ?? `This ${OFFERING_NOUNS[session.kind]} is no longer open for booking.`}</p>
          )}
        </>
      )}
    </div>
  )
}
