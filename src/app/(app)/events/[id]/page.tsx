import Link from 'next/link'
import { PageHeader, Section } from '@/components/page'
import { buttonVariants } from '@/components/ui/button'
import { ShareButton } from '@/components/share-button'
import { DIVISION_FORMAT_LABELS, DIVISION_GENDER_LABELS, DRAW_STATUS_LABELS, EVENT_KIND_LABELS, EVENT_STATUS_LABELS, ageRangeLabel, eventDateRange, shortDate } from '@/lib/events-format'
import { formatMoney, levelLimitLabel } from '@/lib/format'
import { formatSessionRange } from '@/lib/time'
import { orNotFound, requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { CancelControls, Signups } from './signups'
import { DeleteEventButton, HostInviteActions, InviteHostForm, LeaveEventButton, PublishButton, RemoveHostButton, WaiverEditor } from '../event-actions'

export default async function ManageEventPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const actor = await requireOnboarded()
  const run = runAs(actor)
  const d = await orNotFound(run('events.get', { eventId: id }))
  const signups = d.permissions.canViewSignups ? await run('events.registrations', { eventId: id }) : []
  const now = new Date()
  const upcomingDays = d.days.filter((day) => day.status === 'scheduled' && new Date(day.startsAt) > now)
  const { event: e, permissions: can } = d
  const level = e.level ? levelLimitLabel(e.level.system, e.level.min, e.level.max, e.level.tiers) : null
  if (d.myRole === 'invited') {
    return (
      <div className="mx-auto max-w-3xl space-y-6">
        <PageHeader title={e.title} description={`${d.hosts[0]?.name} invited you to co-host.`} />
        <HostInviteActions eventId={e.id} />
      </div>
    )
  }
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader title={e.title}
        description={`${EVENT_KIND_LABELS[e.kind]} · ${EVENT_STATUS_LABELS[e.status]}${e.startDate && e.endDate ? ` · ${eventDateRange(e.startDate, e.endDate)}` : ''}`}
        actions={
          <div className="flex flex-wrap gap-2">
            {can.canPublish && <PublishButton eventId={e.id} />}
            {can.canEditEvent && <Link href={`/events/${e.id}/edit`} className={buttonVariants({ variant: 'outline' })}>Edit</Link>}
            {e.status === 'published' && <ShareButton title={e.title} url={d.shareUrl} />}
            {can.canDelete && <DeleteEventButton eventId={e.id} />}
            {d.myRole === 'cohost' && <LeaveEventButton eventId={e.id} />}
          </div>
        } />
      <div className="grid grid-cols-3 gap-3">
        {[['Signed up', d.counts.confirmed], ['Paying or offered', d.counts.held], ['Waitlist', d.counts.waitlisted]].map(([label, n]) => (
          <div key={label} className="rounded-2xl border bg-white p-4"><div className="text-xs text-muted-foreground">{label}</div><div className="text-xl font-bold">{n}</div></div>
        ))}
      </div>
      {d.permissions.canViewSignups && (
        <Section title="Sign-ups" description="Message families in the app; phone numbers and emails aren’t shown.">
          <Signups eventId={e.id} rows={signups} canExport={can.canExport} canMessage={can.canMessage} timeZone={e.timezone} />
        </Section>
      )}
      <Section title={e.kind === 'match' ? 'Divisions' : 'Options'}>
        <ul className="divide-y text-sm">
          {d.options.map((o) => (
            <li key={o.id} className="flex justify-between gap-3 py-2">
              {o.division ? (
                <span>
                  {o.label} · {DIVISION_FORMAT_LABELS[o.division.format]} · {DIVISION_GENDER_LABELS[o.division.gender]}
                  {[ageRangeLabel(o.division.ageMin, o.division.ageMax), o.division.level ? levelLimitLabel(o.division.level.system, o.division.level.min, o.division.level.max, o.division.level.tiers) : null].filter(Boolean).map((x) => ` · ${x}`)}
                  <span className="block text-xs text-muted-foreground">
                    {o.division.entries} entered{o.division.unpaired ? ` · ${o.division.unpaired} without a partner` : ''} · {DRAW_STATUS_LABELS[o.division.drawStatus]}
                    {(can.canRunDraw || o.division.drawStatus === 'published') && <Link className="ml-2 underline" href={`/e/${e.id}/draws/${o.id}`}>{can.canRunDraw ? 'Run the draw' : 'Draw'}</Link>}
                  </span>
                </span>
              ) : (
                <span>{o.label} · {o.dayIds.length} day{o.dayIds.length === 1 ? '' : 's'}{o.earlyUntil && o.earlyPriceCents ? ` · early bird ${formatMoney(o.earlyPriceCents)} until ${shortDate(o.earlyUntil)}` : ''}</span>
              )}
              <span>{!e.methods.length ? 'Free' : formatMoney(o.currentPriceCents)} · {o.seatsLeft} left{o.waitlistCount ? ` · ${o.waitlistCount} waiting` : ''}</span>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-muted-foreground">{[ageRangeLabel(e.ageMin, e.ageMax), level, e.refundSummary].filter(Boolean).join(' · ')}</p>
      </Section>
      <Section title="Days">
        <ul className="divide-y text-sm">
          {d.days.map((day) => (
            <li key={day.id} className="flex justify-between gap-3 py-2">
              <span className={day.status === 'cancelled' ? 'line-through' : ''}>{formatSessionRange(day.startsAt, day.endsAt, e.timezone)}</span>
              <span className="text-muted-foreground">
                {day.status === 'cancelled' ? 'Cancelled' : `${day.seatsTaken} signed up`}
                {can.canAttendance && day.status === 'scheduled' && <Link className="ml-2 underline" href={`/events/${e.id}/days/${day.id}`}>Attendance</Link>}
              </span>
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Hosts" description="Co-hosts help run sign-ups and the event days; money and changes to the event stay with the organizer.">
        <ul className="mb-4 divide-y text-sm">
          {d.hosts.map((h) => (
            <li key={h.hostId} className="flex items-center justify-between gap-3 py-2">
              <span>{h.name} · {h.role === 'creator' ? 'Organizer' : h.status === 'invited' ? 'Invited' : 'Co-host'}</span>
              {can.canManageHosts && h.role === 'cohost' && <RemoveHostButton eventId={e.id} hostId={h.hostId} />}
            </li>
          ))}
        </ul>
        {can.canManageHosts && <InviteHostForm eventId={e.id} />}
      </Section>
      {can.canCancel && (
        <Section title="Cancel" description="Everyone signed up is told. A cancelled day refunds that day’s share; cancelling the event refunds everyone in full.">
          <CancelControls eventId={e.id} days={upcomingDays.map((day) => ({ id: day.id, label: shortDate(day.date) }))} />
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
