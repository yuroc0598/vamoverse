import Link from 'next/link'
import { redirect } from 'next/navigation'
import { PageHeader, Section } from '@/components/page'
import { SessionDetails } from '@/components/session-details'
import { ShareButton } from '@/components/share-button'
import { StartThreadButton } from '@/components/start-thread-button'
import { COACH_LESSON_COPY, ME_TABS_COPY, OFFERING_NOUNS, SERIES_GAP_COPY, SESSION_PLAYERS_TITLE } from '@/lib/format'
import { SESSION_SCOPE_COPY, scopeDateLabel } from '@/lib/session-scope'
import { BackLink } from '@/components/back-to-me'
import { hideMessageGroup } from '@/lib/event-message-origin'
import { originBack } from '@/lib/return-origin'
import { zonedParts } from '@/lib/time'
import { orNotFound, requireProviderPage } from '@/web/guards'
import { ask, everything } from '@/web/ask'
import { appUrl } from '@/web/config'
import { AddStudent, CancelSession, EditSession, MoveSession, Roster, SessionChangeCounts } from './session-manage'
import { AllCameButton } from '@/components/all-came-button'
import { studentOptions } from '@/lib/student-label'
import { getCoachSession, getOffering, getRoster, searchClients } from '@/api/sdk.gen'

export default async function ManageSessionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ from?: string }> }) {
  const { from } = await searchParams
  const back = originBack(from, { href: '/calendar', label: ME_TABS_COPY.calendar })
  await requireProviderPage()
  const { id } = await params
  const session = await orNotFound(ask(getCoachSession, { path: { sessionId: id } }))
  if (id.startsWith('evd_')) redirect(`/events/${session.offeringId}/days/${id}`)
  const [{ items: roster }, clients] = await Promise.all([orNotFound(ask(getRoster, { path: { sessionId: id } })), everything(searchClients, { body: {} })])
  // Scope sheet needs to know the last date (there "this and future" == "this date only").
  const upcoming = !session.oneTime && session.actions.change
    ? (await ask(getOffering, { path: { offeringId: session.offeringId } }).catch(() => null))?.upcoming ?? []
    : []
  const lastDate = session.oneTime || !upcoming.some((u) => new Date(u.startsAt).getTime() > new Date(session.startsAt).getTime() && u.status === 'scheduled')
  const local = zonedParts(new Date(session.startsAt), session.timezone)
  const duration = Math.round((new Date(session.endsAt).getTime() - new Date(session.startsAt).getTime()) / 60_000)
  const bookedIds = new Set(roster.filter((r) => !['cancelled', 'late_cancelled', 'declined'].includes(r.status)).map((r) => r.playerId))
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <BackLink href={back.href} label={back.label} />
      <PageHeader title={session.title}
        description={session.actions.editSeries ? <Link className="mb-2 flex min-h-11 w-fit items-center pr-3 text-court-500 hover:underline" href={`/offerings/${session.offeringId}`}>{session.oneTime ? 'Edit details' : 'Edit the whole series'}</Link> : SERIES_GAP_COPY.stopped}
        actions={<>
          {!hideMessageGroup(from) && <StartThreadButton target={{ offeringId: session.offeringId }} label="Message players" />}
          <ShareButton title={session.title} url={`${appUrl()}/s/${session.id}`} />
        </>} />
      <Section title="Details"><SessionDetails session={session} coach /></Section>
      <Section title={`${SESSION_PLAYERS_TITLE} · ${session.seatsText}`}
        description={[session.inviteText, session.queueText].filter(Boolean).join(' · ') || undefined}
        actions={session.started && session.status !== 'cancelled' && roster.some((r) => r.status === 'confirmed') ? <AllCameButton target={{ sessionId: session.id }} /> : undefined}>
        <SessionChangeCounts counts={session.changeCounts} />
        <Roster entries={roster} started={session.started} timeZone={session.timezone} noun={OFFERING_NOUNS[session.kind]} hitting={session.kind === 'hitting'} studentIds={clients.map((c) => c.playerId)} from={`/sessions/${id}`} />
        {session.actions.addStudent && <AddStudent sessionId={session.id} hitting={session.kind === 'hitting'} everyWeek={session.actions.addEveryWeek} clients={studentOptions(clients.filter((c) => !bookedIds.has(c.playerId) && (session.audience === 'juniors' ? c.junior : session.audience === 'adults' ? !c.junior : true)))} />}
      </Section>
      {session.actions.change && (
        <Section title={COACH_LESSON_COPY.moveTitle}>
          <MoveSession sessionId={session.id} date={local.date} time={local.time} duration={duration} offeringId={session.oneTime ? null : session.offeringId} lastDate={lastDate} scopeTitle={SESSION_SCOPE_COPY.changeTimeOn(scopeDateLabel(session.startsAt, session.timezone))} />
        </Section>
      )}
      {session.actions.change && (
        <Section title={COACH_LESSON_COPY.editTitle}>
          <EditSession sessionId={session.id} capacity={session.capacity}
            note={session.note ?? ''} courtStatus={session.courtStatus} courtConfirmation={session.courtConfirmation ?? ''}
            courtBookingUrl={session.courtBookingUrl} courtBookingNote={session.courtBookingNote} />
        </Section>
      )}
      {(session.actions.cancel || session.actions.rainOut) && (
        <Section title={COACH_LESSON_COPY.cancelTitle}>
          <CancelSession sessionId={session.id} date={local.date} canCancel={session.actions.cancel} canRainOut={session.actions.rainOut} noun={OFFERING_NOUNS[session.kind]} cancelConfirm={session.cancelConfirm} />
        </Section>
      )}
    </div>
  )
}
