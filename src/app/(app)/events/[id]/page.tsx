import Link from 'next/link'
import { notFound } from 'next/navigation'
import { PageHeader, Section } from '@/components/page'
import { buttonVariants } from '@/components/ui/button'
import { ShareButton } from '@/components/share-button'
import { StartThreadButton } from '@/components/start-thread-button'
import { Avatar } from '@/components/avatar'
import { hideMessageGroup } from '@/lib/event-message-origin'
import { DIVISION_FORMAT_LABELS, DIVISION_GENDER_LABELS, EVENT_KIND_LABELS, EVENT_NOUNS, EVENT_OPTION_NOUNS, EVENT_STATUS_LABELS, HOSTS_COPY, ageRangeLabel, eventDateRange, shortDate } from '@/lib/events-format'
import { CoHostList, CoHostSearch, type CoHostRow } from '../cohost-shell'
import { EVENT_COPY, PAY_METHOD_LABELS, formatMoney, levelLimitLabel } from '@/lib/format'
import { BackLink } from '@/components/back-to-me'
import { lessonsBack, validLessonsOrigin } from '@/lib/lesson-filters'
import { knownOriginBack } from '@/lib/return-origin'
import { formatSessionRange } from '@/lib/time'
import { orNotFound, requireOnboarded } from '@/web/guards'
import { ask, everything } from '@/web/ask'
import { getHostedEvent, listEventRegistrations } from '@/api/sdk.gen'
import { CancelControls, Signups } from './signups'
import { DeleteEventButton, PublishButton, WaiverEditor } from '../event-actions'

export default async function ManageEventPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ from?: string }> }) {
  const [{ id }, { from }] = await Promise.all([params, searchParams])
  const back = validLessonsOrigin(from) ? lessonsBack(from) : knownOriginBack(from) ?? lessonsBack(undefined)
  await requireOnboarded()
  const d = await orNotFound(ask(getHostedEvent, { path: { eventId: id } }))
  const signups = d.permissions.canViewSignups ? await everything(listEventRegistrations, { path: { eventId: id }, query: {} }) : []
  const now = new Date()
  const upcomingDays = d.days.filter((day) => day.status === 'scheduled' && new Date(day.startsAt) > now)
  const { event: e, permissions: can } = d
  const level = e.level ? levelLimitLabel(e.level.system, e.level.min, e.level.max, e.level.tiers) : null
  if (d.myRole === 'invited' || (d.myRole as string) === 'pending_host_approval') notFound()
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <BackLink href={back.href} label={back.label} />
      <PageHeader title={e.title}
        description={`${EVENT_KIND_LABELS[e.kind]} · ${EVENT_STATUS_LABELS[e.status]}${e.startDate && e.endDate ? ` · ${eventDateRange(e.startDate, e.endDate)}` : ''}`}
        actions={
          <div className="flex flex-wrap gap-2">
            {can.canPublish && <PublishButton eventId={e.id} />}
            {can.canEditEvent && <Link href={`/events/${e.id}/edit`} className={buttonVariants({ variant: 'outline' })}>Edit</Link>}
            {e.status === 'published' && <ShareButton title={e.title} url={d.shareUrl} />}
            {e.status === 'published' && !d.permissions.canViewSignups && !hideMessageGroup(from) && <StartThreadButton target={{ eventId: e.id }} label={EVENT_COPY.messageGroup} />}
            {can.canDelete && <DeleteEventButton eventId={e.id} noun={EVENT_NOUNS[e.kind]} />}
          </div>
        } />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {([[EVENT_COPY.signedUp, String(d.counts.confirmed)], d.counts.held ? [EVENT_COPY.holding, String(d.counts.held)] : null, d.counts.waitlisted ? [EVENT_COPY.waitlist, String(d.counts.waitlisted)] : null,
          d.counts.owedCents ? [EVENT_COPY.notPaidTile, formatMoney(d.counts.owedCents)] : null].filter(Boolean) as [string, string][]).map(([label, value]) => (
          <div key={label} className="rounded-2xl border bg-white p-4"><div className="text-xs text-muted-foreground">{label}</div><div className="text-xl font-bold">{value}</div></div>
        ))}
      </div>
      <Section title={HOSTS_COPY.title}>
        <div className="space-y-4">
          {can.canManageHosts && <CoHostSearch eventId={e.id} />}
          <CoHostList eventId={e.id} hosts={(d.hosts ?? []) as CoHostRow[]} canManage={can.canManageHosts} />
        </div>
      </Section>
      {d.permissions.canViewSignups && (
        <Section id="playersSection" title="Sign-ups" description="Message families in the app; phone numbers and emails aren’t shown.">
          {e.kind === 'camp' && (
            <div className="mb-4">
              <div className="mb-2 flex gap-4 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1"><span aria-hidden className="h-2 w-2 rounded-full bg-emerald-pearl-emerald-green" />Paid</span>
                <span className="inline-flex items-center gap-1"><span aria-hidden className="h-2 w-2 rounded-full bg-[#D9730D]" />Owes</span>
              </div>
              <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
                {signups.filter((r) => !r.closed).map((r) => (
                  <div key={r.registrationId} className="flex flex-col items-center gap-1 text-center">
                    <span className="relative inline-block">
                      <Avatar name={r.playerName} photoUrl={r.photoUrl} size={40} />
                      <span role="img" aria-label={r.owedCents ? 'Owes' : 'Paid'} className={`absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full border border-white ${r.owedCents ? 'bg-[#D9730D]' : 'bg-emerald-pearl-emerald-green'}`} />
                    </span>
                    <small className="w-full truncate text-xs">{r.playerName.trim().split(/\s+/)[0] ?? r.playerName}</small>
                  </div>
                ))}
              </div>
            </div>
          )}
          <Signups eventId={e.id} optionNoun={EVENT_OPTION_NOUNS[e.kind]} rows={signups} canExport={can.canExport} canMessage={can.canMessage} timeZone={e.timezone} />
        </Section>
      )}
      <Section title={e.kind === 'match' ? 'Divisions' : 'Groups & prices'}>
        <ul className="divide-y text-sm">
          {d.options.map((o) => (
            <li key={o.id} className="flex justify-between gap-3 py-2">
              {o.division ? (
                <span>
                  {o.label} · {DIVISION_FORMAT_LABELS[o.division.format]} · {DIVISION_GENDER_LABELS[o.division.gender]}
                  {[ageRangeLabel(o.division.ageMin, o.division.ageMax), o.division.level ? levelLimitLabel(o.division.level.system, o.division.level.min, o.division.level.max, o.division.level.tiers) : null].filter(Boolean).map((x) => ` · ${x}`)}
                  <span className="block text-xs text-muted-foreground">
                    {o.division.entries} entered{o.division.unpaired ? ` · ${o.division.unpaired} without a partner` : ''}
                  </span>
                </span>
              ) : (
                <span>{o.line}</span>
              )}
              {o.division && <span>{!e.methods.length ? 'Free' : o.priceText} · {o.seatsText}</span>}
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-muted-foreground">{[e.methods.length ? e.methods.map((m) => PAY_METHOD_LABELS[m]).join(', ') : 'Free', ageRangeLabel(e.ageMin, e.ageMax), level, e.refundSummary].filter(Boolean).join(' · ')}</p>
      </Section>
      <Section title="Days">
        <ul className="divide-y text-sm">
          {d.days.map((day) => (
            <li key={day.id} className="flex justify-between gap-3 py-2">
              <span className={day.status === 'cancelled' ? 'line-through' : ''}>{formatSessionRange(day.startsAt, day.endsAt, e.timezone)}</span>
              <span className="text-muted-foreground">
                {day.status === 'cancelled' ? 'Cancelled' : `${day.seatsTaken} signed up`}
                {can.canAttendance && day.status === 'scheduled' && (new Date(day.startsAt) <= now
                  ? <Link className="ml-2 underline" href={`/events/${e.id}/days/${day.id}`}>Attendance</Link>
                  : <span className="ml-2 text-muted-foreground">Attendance opens {new Date(day.startsAt).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: e.timezone })}</span>)}
              </span>
            </li>
          ))}
        </ul>
      </Section>
      {can.canCancel && (
        <Section title="Cancel">
          <CancelControls eventId={e.id} noun={EVENT_NOUNS[e.kind]} days={upcomingDays.map((day) => ({ id: day.id, label: shortDate(day.date) }))} />
        </Section>
      )}
      {can.canEditWaiver ? (
        <Section title="Waiver" description={d.waiver ? `Version ${d.waiver.version}. Each edit is a new version; earlier sign-ups keep the one they agreed to.` : 'No waiver yet.'}>
          <WaiverEditor eventId={e.id} body={d.waiver?.body ?? ''} />
        </Section>
      ) : d.waiver && (
        <Section title={`Waiver (version ${d.waiver.version})`}><p className="whitespace-pre-line text-sm">{d.waiver.body}</p></Section>
      )}
    </div>
  )
}
