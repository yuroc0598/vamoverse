import Link from 'next/link'
import { CalendarCheck, ChevronRight } from 'lucide-react'
import { Section } from '@/components/page'
import { ShareButton } from '@/components/share-button'
import { Avatar } from '@/components/avatar'
import { EventColorCard, EventPeopleCard } from '@/components/event-cards'
import { hideMessageGroup } from '@/lib/event-message-origin'
import { DIVISION_FORMAT_LABELS, DIVISION_GENDER_LABELS, EVENT_NOUNS, EVENT_OPTION_NOUNS, HOSTS_COPY, ageRangeLabel, eventYear, shortDate } from '@/lib/events-format'
import { CoHostList, CoHostSearch, type CoHostRow } from '../cohost-shell'
import { ME_TABS_COPY, PAY_METHOD_LABELS, formatMoney, levelLimitLabel } from '@/lib/format'
import { BackLink } from '@/components/back-to-me'
import { lessonsBack, validLessonsOrigin } from '@/lib/lesson-filters'
import { originBack } from '@/lib/return-origin'
import { formatSessionRange } from '@/lib/time'
import { dayText } from '@/lib/move-format'
import { detailsDaysText } from '@/lib/payment-details'
import { campDayKey, campDaysPriced, campSameDateDays, campSharedDays, coachEventPriceText, defaultEventDayId, eventDayButtonLabel, eventSpotsText, eventWaitlistText, signupDot } from '@/lib/event-page'
import { orNull, requireOnboarded } from '@/web/guards'
import { ask, everything } from '@/web/ask'
import { getHostedEvent, listEventRegistrations } from '@/api/sdk.gen'
import { MessageButton, MoveAnswerSection } from '../../sessions/[id]/session-manage'
import { DayMoveButton } from './days/[dayId]/day-move-button'
import { CancelControls, RemindAllButton, Signups } from './signups'
import { HOST_INVITE_CLOSED, hostInvitePermLines } from '@/lib/host-invite'
import { cohostWhen } from '@/lib/cohost-invite'
import { HostInviteAnswer } from './host-invite'
import { campDayNumberOf } from '@/lib/cancel-question'
import { DeleteEventButton, PublishButton, WaiverEditor } from '../event-actions'

const DOTS = { paid: 'bg-emerald-pearl-emerald-green', owes: 'bg-[#D9730D]', open: 'bg-[#9AA3A0]' }

export default async function ManageEventPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ from?: string; day?: string }> }) {
  const [{ id }, { from, day: dayParam }] = await Promise.all([params, searchParams])
  const back = validLessonsOrigin(from) ? lessonsBack(from) : originBack(from, lessonsBack(undefined))
  const actor = await requireOnboarded()
  const d = await orNull(ask(getHostedEvent, { path: { eventId: id } }))
  if (!d) {
    return (
      <div className="mx-auto max-w-3xl space-y-6">
        <div className="flex items-center gap-3">
          <BackLink href={back.href} label={back.label} round />
          <h1 className="text-lg font-bold text-[#172327]">Event invitation</h1>
        </div>
        <p className="text-[15px]">{HOST_INVITE_CLOSED}</p>
        <Link href="/messages" className="text-sm font-medium underline">{ME_TABS_COPY.chat}</Link>
      </div>
    )
  }
  const invited = d.myRole === 'invited'
  const pendingApproval = (d.myRole as string) === 'pending_host_approval'
  const signups = !invited && !pendingApproval && d.permissions.canViewSignups ? await everything(listEventRegistrations, { path: { eventId: id }, query: {} }) : []
  const now = new Date()
  const upcomingDays = d.days.filter((day) => day.status === 'scheduled' && new Date(day.startsAt) > now)
  const { event: e, permissions: can } = d
  const isCamp = e.kind === 'camp'
  const level = e.level ? levelLimitLabel(e.level.system, e.level.min, e.level.max, e.level.tiers) : null
  const ages = ageRangeLabel(e.ageMin, e.ageMax)
  if (invited) {
    const inviter = d.hosts.find((h) => h.role === 'creator') ?? d.hosts[0] ?? null
    const lines = hostInvitePermLines(d.permissions as unknown as Record<string, boolean>)
    const when = cohostWhen(d.days.map((day) => ({ startsAt: new Date(day.startsAt).toISOString(), endsAt: new Date(day.endsAt).toISOString() })), e.timezone)
    const where = e.locationName ?? ''
    return (
      <div className="mx-auto max-w-3xl space-y-6">
        <div className="flex items-center gap-3">
          <BackLink href={back.href} label={back.label} round />
          <h1 className="text-lg font-bold text-[#172327]">Event invitation</h1>
        </div>
        <p className="text-[17px] font-semibold">{inviter ? `${inviter.name} invited you to co-host ${e.title}` : `You're invited to co-host ${e.title}`}</p>
        {[when, where].filter(Boolean).length > 0 && (
          <p className="text-sm text-muted-foreground">{[when, where].filter(Boolean).join(' · ')}</p>
        )}
        {e.status === 'cancelled' && (
          <p className="text-sm text-muted-foreground">This event was cancelled.</p>
        )}
        {d.powersText ? (
          <p className="text-[15px]">{d.powersText}</p>
        ) : lines.length > 0 && (
          <div className="space-y-2">
            <h2 className="font-semibold">As a co-host you can</h2>
            <ul className="list-disc space-y-1 pl-5 text-[15px]">
              {lines.map((line) => <li key={line}>{line}</li>)}
            </ul>
          </div>
        )}
        <HostInviteAnswer eventId={e.id} eventTitle={e.title} backHref={back.href} backLabel={back.label} />
      </div>
    )
  }
  if (pendingApproval) {
    const creator = d.hosts.find((h) => h.role === 'creator') ?? d.hosts[0] ?? null
    return (
      <div className="mx-auto max-w-3xl space-y-6">
        <div className="flex items-center gap-3">
          <BackLink href={back.href} label={back.label} round />
          <h1 className="text-lg font-bold text-[#172327]">Event invitation</h1>
        </div>
        <p className="text-[15px]">{creator ? `${creator.name} was told you accepted. You'll manage ${e.title} once they allow you.` : `You accepted. You'll manage ${e.title} once the coach allows you.`}</p>
        <Link href={back.href} className="text-sm font-medium underline">{back.label}</Link>
      </div>
    )
  }
  const selectedId = dayParam && d.days.some((day) => day.id === dayParam) ? dayParam : defaultEventDayId(d.days, now)
  const selected = d.days.find((day) => day.id === selectedId) ?? d.days[0] ?? null
  const daySignups = d.permissions.canViewSignups && selectedId ? await everything(listEventRegistrations, { path: { eventId: id }, query: { dayId: selectedId } as unknown as { optionId?: string; limit?: number; cursor?: string } }) : signups
  const cardDay = isCamp ? selected : (d.days[0] ?? null)
  const sharedDays = campSharedDays(d.days, e.timezone)
  const datedDays = campSameDateDays(d.days, e.timezone)
  const priceText = coachEventPriceText(e, d, isCamp, campDaysPriced(d.days, now), sharedDays.size > 0)
  const coach = d.hosts.find((h) => h.role === 'creator') ?? d.hosts[0] ?? null
  const coachSelf = coach && actor.userId === coach.userId
  const holding = signups.filter((r) => ['held', 'offered', 'invited'].includes(r.status)).length
  const faces = daySignups.filter((r) => !r.closed).map((r) => ({ r, dot: signupDot(r) }))
  const remindTargets = signups.filter((r) => !r.closed && r.owedCents > 0 && r.actions.remind).map((r) => r.registrationId)
  const dayHref = (dayId: string) => `/events/${e.id}?day=${dayId}${from ? `&from=${encodeURIComponent(from)}` : ''}`
  const cancelled = e.status === 'cancelled'
  const showMessage = can.canMessage && !hideMessageGroup(from) && e.status !== 'draft'
  const asked = isCamp && selected?.moveRequest?.state === 'open' ? selected.moveRequest : null
  const showMove = isCamp && can.canMove && !asked && selected !== null && selected.status === 'scheduled' && new Date(selected.startsAt) > now
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="rounded-2xl bg-[#F1F6F3] p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <BackLink href={back.href} label={back.label} round />
            <h1 className="text-lg font-bold text-[#172327]">Event details</h1>
          </div>
          {can.canEditEvent && (e.kind !== 'match' || e.status === 'draft') && (
            <Link href={`/events/${e.id}/edit`} className="relative flex h-10 items-center rounded-full bg-white px-4 text-sm font-semibold text-[#335C4A] after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 after:content-['']">Edit</Link>
          )}
        </div>
      </div>
      {e.status === 'draft' && (
        <p className="-mt-4 text-sm text-muted-foreground">Draft · not visible to {isCamp ? 'families' : 'players'}</p>
      )}
      {cancelled && (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-5">
          <p className="font-semibold text-red-900">Cancelled. Everyone involved was told.</p>
          {e.cancelReason && <p className="mt-1 text-sm text-red-900">{e.cancelReason}</p>}
        </div>
      )}
      {(can.canPublish || can.canDelete || e.status === 'published') && (
        <div className="flex flex-wrap gap-2">
          {can.canPublish && <PublishButton eventId={e.id} blockMessage={e.kind === 'match' && !d.options.some((o) => o.division) ? 'Add a division name.' : null} />}
          {e.status === 'published' && <ShareButton title={e.title} url={d.shareUrl} />}
          {can.canDelete && <DeleteEventButton eventId={e.id} noun={EVENT_NOUNS[e.kind]} />}
        </div>
      )}
      {cardDay && (
        <EventColorCard
          kind={e.kind === 'match' ? 'tournament' : e.kind}
          startsAt={cardDay.startsAt.toISOString()} endsAt={cardDay.endsAt.toISOString()} timeZone={e.timezone}
          title={e.title} place={e.locationName ?? ''} />
      )}
      {e.locationNote && <p className="-mt-4 text-sm text-muted-foreground">{e.locationNote}</p>}
      {isCamp && (
        <div className="space-y-3">
          {[ages, d.days.length ? detailsDaysText(d.days, e.timezone) : null].filter(Boolean).length > 0 && (
            <p className="text-sm text-muted-foreground">{[ages, d.days.length ? detailsDaysText(d.days, e.timezone) : null].filter(Boolean).join(' · ')}</p>
          )}
          {d.days.length > 1 && (
            <div className="flex flex-wrap gap-2">
              {d.days.map((day) => {
                const active = day.id === selected?.id
                const gone = day.status === 'cancelled'
                return (
                  <Link
                    key={day.id} href={dayHref(day.id)} aria-pressed={active}
                    className={`flex min-h-11 flex-col items-center justify-center rounded-xl px-3 py-1 text-sm font-semibold ${active ? 'bg-[#4F7463] text-white' : gone ? 'bg-[#EFF2F4] text-muted-foreground' : 'border bg-white'}`}>
                    <span className={gone ? 'line-through' : ''}>{eventDayButtonLabel(day.startsAt, e.timezone, datedDays.has(campDayKey(day.startsAt, e.timezone)), day.movedFrom?.startsAt ?? null, gone)}</span>
                  </Link>
                )
              })}
            </div>
          )}
          {selected && selected.status === 'cancelled' && (
            <p className="text-sm text-muted-foreground">{selected.cancelReason ? `Cancelled because of ${selected.cancelReason.slice(0, 1).toLowerCase()}${selected.cancelReason.slice(1)}.` : 'Cancelled.'}</p>
          )}
        </div>
      )}
      <EventPeopleCard rows={[]} priceText={priceText} />
      {asked && selected && (
        <MoveAnswerSection key={asked.changeId} card={asked} sessionKind="camp"
          target={{ eventId: e.id, dayId: selected.id, sessionKind: 'camp', current: { startsAt: selected.startsAt.toISOString(), endsAt: selected.endsAt.toISOString(), place: e.locationName ?? '', timezone: e.timezone }, repeats: false }} />
      )}
      {showMessage && showMove && selected ? (
        <div className="grid grid-cols-2 gap-2">
          <MessageButton target={{ eventId: e.id } as unknown as { offeringId: string }} label="Message group" wide />
          <div className="[&>button]:w-full">
            <DayMoveButton eventId={e.id} dayId={selected.id} startsAt={selected.startsAt} endsAt={selected.endsAt} place={e.locationName ?? ''} timezone={e.timezone} />
          </div>
        </div>
      ) : showMessage ? (
        <MessageButton target={{ eventId: e.id } as unknown as { offeringId: string }} label="Message group" wide />
      ) : showMove && selected ? (
        <DayMoveButton eventId={e.id} dayId={selected.id} startsAt={selected.startsAt} endsAt={selected.endsAt} place={e.locationName ?? ''} timezone={e.timezone} />
      ) : null}
      {isCamp && coach && (
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground">Coach</span>
          {coachSelf ? (
            <Link href="/me" className="relative flex items-center gap-1 font-medium after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 after:content-['']">{coach.name}<ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden /></Link>
          ) : (
            <span className="font-medium">{coach.name}</span>
          )}
        </div>
      )}
      {isCamp && (
        <div className={`grid gap-2 text-center ${selected?.status === 'cancelled' ? 'grid-cols-2' : 'grid-cols-3'}`}>
          <div>
            <p className="text-lg font-bold">{e.capacity != null ? `${d.counts.confirmed}/${e.capacity}` : String(d.counts.confirmed)}</p>
            <p className="text-xs text-muted-foreground">signed up</p>
          </div>
          {selected?.status !== 'cancelled' && (
            <div>
              {d.counts.owedCents > 0 ? (
                <>
                  <p className="text-lg font-bold">{formatMoney(d.counts.owedCents)}</p>
                  <p className="text-xs text-muted-foreground">unpaid</p>
                  <RemindAllButton targets={remindTargets} />
                </>
              ) : (
                <p className="text-lg font-bold">All paid</p>
              )}
            </div>
          )}
          <div>
            <p className="text-lg font-bold">{d.counts.waitlisted}</p>
            <p className="text-xs text-muted-foreground">{eventWaitlistText(d.counts.waitlisted)}</p>
          </div>
        </div>
      )}
      {isCamp && ages && (
        <div className="flex items-center justify-between text-sm">
          <span>Level</span>
          <span className="font-medium">{ages}</span>
        </div>
      )}
      {isCamp && selected && selected.status === 'scheduled' && can.canAttendance && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <CalendarCheck className="h-4 w-4" aria-hidden />
          {new Date(selected.startsAt) <= now
            ? <Link className="underline" href={`/events/${e.id}/days/${selected.id}`}>Attendance</Link>
            : `Attendance opens ${dayText(selected.startsAt.toISOString(), e.timezone)}`}
        </p>
      )}
      {isCamp && selected && selected.status === 'scheduled' && (selected.skills.length > 0 || selected.planSkills.length > 0) && (
        <div className="space-y-2">
          <h2 className="font-semibold">Plan</h2>
          <div className="flex flex-wrap gap-2">
            {(selected.skills.length ? selected.skills : selected.planSkills).map((skill) => (
              selected.planSkills.includes(skill)
                ? <span key={skill} className="flex h-10 items-center rounded-[10px] bg-[#4F7463] px-3 text-[13px] font-bold text-white">{skill.slice(0, 1).toUpperCase()}{skill.slice(1)}</span>
                : <span key={skill} className="flex h-10 items-center rounded-[10px] bg-white px-3 text-[13px] font-semibold text-[#1D2124]">{skill.slice(0, 1).toUpperCase()}{skill.slice(1)}</span>
            ))}
          </div>
        </div>
      )}
      {d.permissions.canViewSignups && (
        <div id="playersSection" className="space-y-3">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="font-semibold">Players</h2>
            {e.capacity != null && <span className="text-xs text-muted-foreground">{d.counts.confirmed} of {e.capacity} booked</span>}
          </div>
          {e.capacity != null && e.capacity > 0 && (
            <>
              <div className="flex gap-[3px]" aria-hidden="true">
                {Array.from({ length: e.capacity }, (_, i) => (
                  <span key={i} className={`h-2 flex-1 rounded-full ${i < Math.min(d.counts.confirmed, e.capacity!) ? 'bg-[#4F7463]' : 'bg-[#E4E8E6]'}`} />
                ))}
              </div>
              <p className="text-xs text-muted-foreground">{eventSpotsText(e.capacity, d.counts.confirmed, holding)}</p>
            </>
          )}
          {e.kind === 'camp' && (
            <div className="mb-4">
              <div className="mb-2 flex gap-4 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1"><span aria-hidden className="h-2 w-2 rounded-full bg-emerald-pearl-emerald-green" />Paid</span>
                <span className="inline-flex items-center gap-1"><span aria-hidden className="h-2 w-2 rounded-full bg-[#D9730D]" />Owes</span>
                {faces.some(({ dot }) => dot.tone === 'open') && <span className="inline-flex items-center gap-1"><span aria-hidden className="h-2 w-2 rounded-full bg-[#9AA3A0]" />Not in yet</span>}
              </div>
              <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
                {faces.map(({ r, dot }) => (
                  <div key={r.registrationId} className="flex flex-col items-center gap-1 text-center">
                    <span className="relative inline-block">
                      <Avatar name={r.playerName} photoUrl={r.photoUrl} size={40} />
                      <span role="img" aria-label={dot.label} className={`absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full border border-white ${DOTS[dot.tone]}`} />
                    </span>
                    <small className="w-full truncate text-xs">{r.playerName.trim().split(/\s+/)[0] ?? r.playerName}</small>
                  </div>
                ))}
              </div>
            </div>
          )}
          <Signups eventId={e.id} optionNoun={EVENT_OPTION_NOUNS[e.kind]} rows={daySignups} canExport={can.canExport} canMessage={can.canMessage} timeZone={e.timezone} eventKind={e.kind} eventYear={eventYear(e.startDate)} topMessage={false} isDraft={e.status === 'draft'} isCamp={isCamp} campTitle={e.title} dayId={selected?.id ?? null} optionDays={isCamp ? Object.fromEntries(d.options.map((o) => [o.id, o.dayIds.length])) : undefined} />
        </div>
      )}
      {d.permissions.canViewSignups && (
        <Section title="Manage">
          <Link href={`/events/${e.id}/signups`} className="flex items-center justify-between gap-3">
            <span>
              <span className="block text-sm font-medium">Sign-ups & exports</span>
              <span className="block text-sm text-muted-foreground">Full sign-up list, CSV export, partner pairing and refunds</span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          </Link>
        </Section>
      )}
      {isCamp && (
        <a href="#camp-details" className="flex min-h-11 items-center justify-center rounded-2xl border bg-white text-sm font-semibold shadow-sm">Camp details</a>
      )}
      <Section title={HOSTS_COPY.title}>
        <div className="space-y-4">
          {can.canManageHosts && <CoHostSearch eventId={e.id} />}
          <CoHostList eventId={e.id} hosts={(d.hosts ?? []) as CoHostRow[]} canManage={can.canManageHosts} />
        </div>
      </Section>
      <Section id={isCamp ? 'camp-details' : undefined} title={e.kind === 'match' ? 'Divisions' : 'Groups & prices'} actions={!isCamp && can.canEditEvent ? <Link href={`/events/${e.id}/edit`} className="text-sm font-medium underline underline-offset-2">Edit</Link> : undefined}>
        {isCamp && e.description && <p className="mb-2 text-sm text-muted-foreground">{e.description}</p>}
        <ul className="divide-y text-sm">
          {d.options.map((o) => {
            const off = o.dayIds.length > 0 && o.dayIds.every((id) => d.days.find((day) => day.id === id)?.status === 'cancelled')
            return (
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
                <span className={off ? 'line-through' : ''}>{off ? o.label : o.line}</span>
              )}
              {o.division ? <span>{!e.methods.length ? 'Free' : o.priceText} · {o.seatsText}</span> : off ? <span className="text-muted-foreground">Cancelled</span> : null}
            </li>
            )
          })}
        </ul>
        <p className="mt-2 text-xs text-muted-foreground">{[e.methods.length ? e.methods.map((m) => PAY_METHOD_LABELS[m]).join(', ') : 'Free', ageRangeLabel(e.ageMin, e.ageMax), level, e.refundSummary].filter(Boolean).join(' · ')}</p>
      </Section>
      {e.bring && (
        <Section title="What to bring">
          <p className="whitespace-pre-line text-sm">{e.bring}</p>
        </Section>
      )}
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
        <details className="rounded-2xl border bg-white p-5 shadow-sm">
          <summary className="cursor-pointer font-semibold">Cancellation options</summary>
          <div className="mt-4">
            <CancelControls eventId={e.id} noun={EVENT_NOUNS[e.kind]} days={upcomingDays.map((day) => ({ id: day.id, label: shortDate(day.date), n: campDayNumberOf(d.days, day.id, e.timezone) }))} title={e.title} timeZone={e.timezone} sharedDays={sharedDays} selected={selected && selected.status === 'scheduled' ? { id: selected.id, date: selected.date, startsAt: selected.startsAt, n: campDayNumberOf(d.days, selected.id, e.timezone) } : null} />
          </div>
        </details>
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
