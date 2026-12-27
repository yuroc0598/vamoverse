import Link from 'next/link'
import { Bandage, Briefcase, ChevronRight, CloudRain, Landmark, MoreHorizontal, Thermometer } from 'lucide-react'
import { BackLink } from '@/components/back-to-me'
import { Section } from '@/components/page'
import { EventColorCard, EventPeopleCard, clashOf, type PricePillTone } from '@/components/event-cards'
import { ShareButton } from '@/components/share-button'
import { AllCameButton } from '@/components/all-came-button'
import { ClassWaitlistRow, PlayersListHead } from '@/components/class-waitlist'
import { OFFERING_FACT_COPY, OFFERING_NOUNS, SESSION_PLAYERS_TITLE, askingText, formatHeldUntil, formatMoney, mixedPriceSuffix, policyLabel } from '@/lib/format'
import { coachDirectBackLine, coachReportedBackLine, notChargedNoDayLine } from '@/lib/move-format'
import { formatCancelReasonKey } from '@/lib/cancel-reasons'
import { formatDateTime, timeRangeBetween, zonedParts } from '@/lib/time'
import type { ClassPlayer } from '@/lib/waitlist-types'
import { appUrl } from '@/web/config'
import type { ManagedSession, PaymentStatus, RosterEntry } from '@/api/types.gen'
import { AddStudent, AnnounceRow, CancelledRoster, DayCancelFlow, MessageButton, MoveAnswerSection, MoveButton, Roster, SessionCancelFlow, SessionInvite } from './session-manage'

const REASON_ICONS: [string, typeof Landmark][] = [
  ['Court availability', Landmark],
  ['Weather', CloudRain],
  ['Sick', Thermometer],
  ['Injury', Bandage],
  ['Work or school', Briefcase],
  ['Other', MoreHorizontal],
]

type WaitlistFields = {
  position?: number | null
  heldUntil?: string | Date | null
  admitPreview?: { wouldMake: number; priceCents: number } | null
  version?: string | null
  allowed?: ClassPlayer['allowed']
}

const hasWaitlistFields = (e: RosterEntry): e is RosterEntry & Required<WaitlistFields> =>
  Array.isArray((e as WaitlistFields).allowed)

function paidOf(e: RosterEntry): ClassPlayer['paid'] {
  if (e.sentClaim) return 'reported'
  const s: PaymentStatus = e.paymentStatus
  if (s === 'paid' || s === 'paid_external' || s === 'credit') return 'paid'
  if (s === 'due' || s === 'charging') return 'not_paid'
  return null
}

function playerOf(e: RosterEntry & Required<WaitlistFields>): ClassPlayer {
  const state = e.status === 'offered' ? 'offered' : e.status === 'invited' ? 'invited' : 'waiting'
  return {
    bookingId: e.bookingId,
    playerId: e.playerId ?? '',
    name: e.playerName,
    state,
    position: e.position,
    heldUntil: e.heldUntil instanceof Date ? e.heldUntil.toISOString() : e.heldUntil,
    paid: paidOf(e),
    admitPreview: e.admitPreview,
    version: e.version,
    allowed: e.allowed,
  }
}

const firstWord = (name: string) => name.trim().split(/\s+/)[0] ?? name

export function SessionManageBody({ session, roster, known, studentIds, lastDate, back }: {
  session: ManagedSession
  roster: RosterEntry[]
  known: { id: string; name: string }[]
  studentIds: string[]
  lastDate: boolean
  back: { href: string; label: string }
}) {
  const gone = ['cancelled', 'late_cancelled', 'declined']
  const live = roster.filter((e) => !gone.includes(e.status))
  const liveIds = new Set(live.map((e) => e.playerId).filter((id): id is string => id != null))
  const seenGone = new Set<string>()
  const goneNewest: RosterEntry[] = []
  for (let i = roster.length - 1; i >= 0; i--) {
    const e = roster[i]
    if (!gone.includes(e.status)) continue
    if (e.playerId == null) { goneNewest.unshift(e); continue }
    if (liveIds.has(e.playerId) || seenGone.has(e.playerId)) continue
    seenGone.add(e.playerId)
    goneNewest.unshift(e)
  }
  const goneRows = goneNewest
  const waitlisted = live.filter((e): e is RosterEntry & Required<WaitlistFields> =>
    (e.status === 'waitlisted' || e.status === 'offered' || e.status === 'invited') && hasWaitlistFields(e))
  const rows = live.filter((e) => !waitlisted.some((w) => w.bookingId === e.bookingId))
  const waiting = roster.filter((e) => e.status === 'waitlisted').length
  const offered = roster.filter((e) => e.status === 'offered').length
  const bookedCount = roster.filter((e) => e.status === 'confirmed' || e.status === 'held' || e.status === 'attended').length
  const offeredNames = roster.filter((e) => e.status === 'offered').map((e) => e.playerName)
  const invited = live.filter((e) => e.status === 'invited')
  const inviteNames = invited.map((e) => firstWord(e.playerName)).filter(Boolean)
  const inviteNameText = inviteNames.length > 1 ? `${inviteNames.slice(0, -1).join(', ')} and ${inviteNames[inviteNames.length - 1]}` : inviteNames[0] ?? ''
  const inviteHeld = invited[0]?.heldUntil ? formatHeldUntil(invited[0].heldUntil instanceof Date ? invited[0].heldUntil.toISOString() : invited[0].heldUntil, session.timezone) : null
  const cancelled = session.status === 'cancelled'
  const onNow = session.started && !session.ended && session.status === 'scheduled'
  const showEditMove = !cancelled && !session.ended && !onNow && session.actions.change
  const isClass = session.kind === 'group' || session.kind === 'semi_private'
  const booked = live.find((e) => e.playerId && (e.status === 'confirmed' || e.status === 'held' || e.status === 'attended')) ?? live.find((e) => e.playerId)
  const message = isClass
    ? { target: session.oneTime ? { offeringId: session.offeringId } : { sessionId: session.id }, label: 'Message group' }
    : booked?.playerId
      ? { target: { playerId: booked.playerId }, label: booked.junior ? `Message ${firstWord(booked.contactName)}` : `Message ${firstWord(booked.playerName)}` }
      : null
  const cancelDisplay = session.cancelReason ?? (session.cancelReasonKey ? formatCancelReasonKey(session.cancelReasonKey, session.cancelNote) : null)
  const reasonIcon = cancelled && cancelDisplay ? REASON_ICONS.find(([label]) => cancelDisplay.startsWith(label))?.[1] : null
  const ReasonIcon = reasonIcon
  const goneEntry = !cancelled && !isClass && live.length === 0 ? roster.find((e) => e.status === 'cancelled' || e.status === 'late_cancelled') ?? null : null
  const goneReason = goneEntry?.cancelReasonKey ? formatCancelReasonKey(goneEntry.cancelReasonKey, goneEntry.cancelNote) : null
  const GoneReasonIcon = goneReason ? REASON_ICONS.find(([label]) => goneReason.startsWith(label))?.[1] ?? null : null
  const goneLate = goneEntry?.status === 'late_cancelled'
  const goneMoney = goneEntry?.refundDirect && !goneEntry?.refundSent && !goneLate ? coachDirectBackLine(firstWord(goneEntry.playerName), goneEntry.refundDirect.amountCents, goneEntry.refundDirect.method) : null
  const goneReported = goneEntry?.sentClaim && !goneEntry?.refundDirect && !goneLate ? coachReportedBackLine(firstWord(goneEntry.junior ? goneEntry.contactName : goneEntry.playerName), goneEntry.sentClaim.amountCents) : null
  const goneOwed = goneEntry && !goneMoney && !goneReported && (goneEntry.paymentStatus === 'due' || goneEntry.paymentStatus === 'none') && !goneEntry.refundDirect && !goneEntry.refundSent && !goneEntry.sentClaim && goneEntry.owedCents === 0 ? (goneEntry.payMethod === 'card' && !goneLate ? notChargedNoDayLine() : 'Nothing is owed.') : null
  const goneNoun = session.kind === 'hitting' ? 'session' : 'lesson'
  const moveOpen = session.moveRequest != null && session.moveRequest.state === 'open'
  const dayLabel = formatDateTime(session.startsAt, session.timezone, { hour: undefined, minute: undefined })
  const timeLabel = timeRangeBetween(session.startsAt, session.endsAt, session.timezone)
  const dayDate = zonedParts(session.startsAt, session.timezone).date
  const moveTarget = { sessionId: session.id, repeats: !session.oneTime, lastDate, sessionKind: session.kind, current: { startsAt: session.startsAt.toISOString(), endsAt: session.endsAt.toISOString(), place: session.locationName ?? '', timezone: session.timezone } }
  const level = session.levelSystem && (session.levelMin != null || session.levelMax != null)
    ? `Level · ${session.levelSystem.toUpperCase()}${session.levelMin != null && session.levelMax != null ? ` ${session.levelMin}–${session.levelMax}` : session.levelMin != null ? ` ${session.levelMin}+` : ` up to ${session.levelMax}`}`
    : session.levelSystem
      ? `Level · ${session.levelSystem.toUpperCase()}`
      : null
  const mapsQuery = encodeURIComponent([session.locationName, session.locationAddress].filter(Boolean).join(', '))
  const placeLines = [
    session.locationAddress,
    session.locationNote,
    session.courtStatus === 'booked' ? `Court booked${session.courtConfirmation ? ` · #${session.courtConfirmation}` : ''}` : null,
    session.courtStatus === 'walk_up' ? 'First-come courts: arrive a few minutes early.' : null,
  ].filter((l): l is string => l !== null && l !== '')
  const pill: { text: string; tone: PricePillTone } | null = cancelled || isClass ? null
    : !booked ? { text: 'Not booked', tone: 'other' }
    : booked.status === 'invited' ? null
    : booked.sentClaim ? { text: `${firstWord(booked.junior ? booked.contactName : booked.playerName)} says they paid ${formatMoney(booked.sentClaim.amountCents)}`, tone: 'other' }
    : booked.paymentStatus === 'paid' || booked.paymentStatus === 'paid_external' ? { text: 'Paid', tone: 'paid' }
    : booked.paymentStatus === 'credit' ? { text: 'Prepaid', tone: 'paid' }
    : booked.paymentStatus === 'due' || booked.paymentStatus === 'charging' ? { text: 'Not paid', tone: 'unpaid' }
    : null
  const whitePrice = cancelled ? null : isClass
    ? OFFERING_FACT_COPY.perPlayer.replace('{price}', formatMoney(session.priceCents)) + mixedPriceSuffix(roster.filter((e) => ['confirmed', 'held', 'attended'].includes(e.status)).map((e) => e.priceCents), session.priceCents)
    : session.priceCents > 0 ? formatMoney(session.priceCents) : null
  const whiteRows = !isClass && booked ? [{ label: 'Player', names: [{ name: booked.playerName, photoUrl: booked.photoUrl }], href: booked.playerId && studentIds.includes(booked.playerId) ? `/people/${booked.playerId}?from=${encodeURIComponent(`/sessions/${session.id}`)}` : null }] : []
  return (
    <>
      <div className="rounded-2xl bg-[#F1F6F3] p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <BackLink href={back.href} label={back.label} round />
            <h1 className="text-lg font-bold text-[#172327]">Event details</h1>
          </div>
          {showEditMove && (
            <Link href={`/sessions/${session.id}/edit`} className="flex h-11 items-center rounded-full bg-white px-4 text-sm font-semibold text-[#335C4A]">Edit</Link>
          )}
        </div>
      </div>
      {cancelled && (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-5">
          <p className="font-semibold text-red-900">Cancelled. Everyone involved was told.</p>
          {cancelDisplay && (
            <p className="mt-1 flex items-center gap-2 text-sm text-red-900">
              {ReasonIcon && <ReasonIcon className="h-4 w-4" aria-hidden />}
              {cancelDisplay}
            </p>
          )}
        </div>
      )}
      {goneEntry && (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-5">
          <p className="font-semibold text-red-900">{firstWord(goneEntry.playerName)} cancelled this {goneNoun}.{goneMoney ? ` ${goneMoney} Record it in Money when you send it.` : goneReported ? ` ${goneReported}` : goneOwed ? ` ${goneOwed}` : ''}</p>
          {goneReason && (
            <p className="mt-1 flex items-center gap-2 text-sm text-red-900">
              {GoneReasonIcon && <GoneReasonIcon className="h-4 w-4" aria-hidden />}
              Reason · {goneReason}
            </p>
          )}
        </div>
      )}
      <EventColorCard kind={session.kind} startsAt={session.startsAt.toISOString()} endsAt={session.endsAt.toISOString()} timeZone={session.timezone}
        title={session.title} place={session.locationName ?? ''} placeLines={placeLines} mapHref={session.locationName ? `https://maps.google.com/?q=${mapsQuery}` : null} clash={clashOf(session)} />
      {!isClass && inviteNameText && (
        <p className="text-sm font-medium">Invite sent to {inviteNameText}.{inviteHeld ? ` Waiting for an answer until ${inviteHeld}.` : ''}</p>
      )}
      {(whiteRows.length > 0 || whitePrice !== null) && (
        <EventPeopleCard rows={whiteRows} priceText={whitePrice} pill={pill} />
      )}
      {session.moveRequest && (
        <MoveAnswerSection card={session.moveRequest} sessionKind={session.kind} target={moveTarget} />
      )}
      {session.oneTime && live.length === 0 && !cancelled && (
        <div className="rounded-2xl border border-green-200 bg-[#E6F5EB] p-5">
          <p className="font-semibold text-[#295D47]">Saved. Anyone can book it.</p>
        </div>
      )}
      {!cancelled && (
      <div className="flex gap-2">
        {message
          ? <MessageButton target={message.target} label={message.label} wide={!showEditMove} />
          : session.actions.addStudent
            ? <MessageButton target={null} label={session.kind === 'hitting' ? 'Add player' : 'Add student'} wide={!showEditMove} />
            : null}
        {showEditMove && !moveOpen && (
          <MoveButton target={moveTarget} wide={!message && !session.actions.addStudent} />
        )}
      </div>
      )}
      {level && <p className="text-sm font-medium">{level}</p>}
      {(session.note || session.description) && (
        <div className="space-y-1 text-sm text-muted-foreground">
          {session.note && <p>{session.note}</p>}
          {session.description && <p>{session.description}</p>}
        </div>
      )}
      {!cancelled && isClass && (
        <AnnounceRow target={session.oneTime ? { offeringId: session.offeringId } : { sessionId: session.id }} sessionId={session.id} />
      )}
      {!cancelled && (isClass ? (
        <Section title={session.offeringStatus !== 'active' ? `${SESSION_PLAYERS_TITLE} · ${session.seatsText}` : SESSION_PLAYERS_TITLE}
          description={[session.inviteText, askingText(session.requestedCount)].filter(Boolean).join(' · ') || undefined}
          actions={session.started && session.status !== 'cancelled' && roster.some((r) => r.status === 'confirmed') ? <AllCameButton target={{ sessionId: session.id }} /> : undefined}>
          <PlayersListHead taken={session.seatsTaken} capacity={session.capacity} waiting={waiting} offered={offered} booked={bookedCount} keptFor={session.capacity === 1 && bookedCount === 0 && invited.length === 1 ? inviteNameText : null} />
          <Roster entries={[...rows, ...goneRows]} started={session.started} timeZone={session.timezone} noun={OFFERING_NOUNS[session.kind]} hitting={session.kind === 'hitting'} studentIds={studentIds} from={`/sessions/${session.id}`} sessionTitle={session.title} dayLabel={dayLabel} invitedCount={invited.length} />
          {waitlisted.length > 0 && (
            <ul className="mb-4 divide-y rounded-xl border">
              {waitlisted.map((e) => (
                <ClassWaitlistRow key={e.bookingId} player={playerOf(e)} sessionTitle={session.title}
                  startsAt={session.startsAt.toISOString()} endsAt={session.endsAt.toISOString()} timeZone={session.timezone}
                  taken={session.seatsTaken} capacity={session.capacity} heldOfferHolders={offeredNames.length ? offeredNames : null} />
              ))}
            </ul>
          )}
          {session.actions.addStudent && (
            <div id="add-student" className="scroll-mt-4">
              <AddStudent sessionId={session.id} hitting={session.kind === 'hitting'} everyWeek={session.actions.addEveryWeek} clients={known} />
            </div>
          )}
          <div className="mt-4">
            <SessionInvite sessionId={session.id} eventTitle={session.title} spotsLeft={session.capacity - session.seatsTaken} waitlistCount={waiting} known={known} />
          </div>
        </Section>
      ) : (
        <>
          {session.actions.addStudent && (
            <div id="add-student" className="scroll-mt-4">
              <AddStudent sessionId={session.id} hitting={session.kind === 'hitting'} everyWeek={session.actions.addEveryWeek} clients={known} />
            </div>
          )}
          <SessionInvite sessionId={session.id} eventTitle={session.title} spotsLeft={session.capacity - session.seatsTaken} waitlistCount={waiting} known={known} />
        </>
      ))}
      {!session.oneTime && (
        <div className="rounded-2xl border bg-white px-5 py-1 shadow-sm">
          <Link href={`/offerings/${session.offeringId}`} className="relative flex w-full items-center justify-between py-2 text-sm text-muted-foreground after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 after:content-['']">
            Series details
            <ChevronRight className="h-4 w-4" aria-hidden />
          </Link>
        </div>
      )}
      {cancelled && isClass && (
        <Section title="Cancelled">
          <CancelledRoster entries={roster} studentIds={studentIds} from={`/sessions/${session.id}`} />
        </Section>
      )}
      {!cancelled && (
      <div className="rounded-2xl border bg-white px-5 py-1 shadow-sm">
        <ShareButton title={session.title} url={`${appUrl()}/s/${session.id}`} label="Share" className="w-full justify-start border-0 pl-0 text-muted-foreground shadow-none" />
      </div>
      )}
      {!cancelled && !session.ended && (session.actions.cancel || session.actions.rainOut) && (
        <details className="rounded-2xl border bg-white p-5 shadow-sm">
          <summary className="relative cursor-pointer font-semibold after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 after:content-['']">Cancellation options</summary>
          <div className="mt-4 space-y-4">
            <p className="text-sm text-muted-foreground">{policyLabel(session.cancelWindowHours, session.lateCancelFeePct, session.noShowFeePct)}</p>
            {session.actions.cancel && (
              <SessionCancelFlow sessionId={session.id} title={session.title} dayLabel={dayLabel} timeLabel={timeLabel} />
            )}
            {session.actions.rainOut && (
              <DayCancelFlow date={dayDate} dayLabel={dayLabel} timeZone={session.timezone} />
            )}
          </div>
        </details>
      )}
    </>
  )
}
