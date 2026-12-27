import type { Metadata } from 'next'
import Link from 'next/link'
import { DIVISION_FORMAT_LABELS, DIVISION_GENDER_LABELS, EVENT_KIND_LABELS, EVENT_OPTION_NOUNS, ageRangeLabel, eventDateRange, eventOptionPrice } from '@/lib/events-format'
import { EVENT_COPY, JOIN_REQUEST_COPY, OFFER_COPY, PAY_METHOD_LABELS, formatHeldUntil, levelLimitLabel, signUpDaysLabel } from '@/lib/format'
import { formatSessionRange } from '@/lib/time'
import { orNotFound } from '@/web/guards'
import { ask } from '@/web/ask'
import { getEvent } from '@/api/sdk.gen'
import { SignupForm } from './signup-form'
import { campCancelSentence } from '@/lib/camp-cancel-sentence'
import { campSignupCancelSentence } from '@/lib/pay-quote'
import { firstName } from '@/lib/move-format'
import { pickedOf } from '@/lib/signup-link'
import { InviteAnswerBox } from './invite-answer-box'
import { ShareButton } from '@/components/share-button'
import { buttonVariants } from '@/components/ui/button'
import { appUrl } from '@/web/config'

async function load(id: string, partner: string | null) {
  return orNotFound(ask(getEvent, { path: { eventId: id }, query: { partner: partner ?? undefined } }))
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const page = await orNotFound(ask(getEvent, { path: { eventId: (await params).id }, query: {} })).catch(() => null)
  return page ? { title: `${page.event.title} · Vamoverse`, description: page.event.description ?? undefined } : {}
}

export default async function EventPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ partner?: string; players?: string; nopick?: string; option?: string }> }) {
  const query = await searchParams
  const partner = query.partner ?? null
  const page = await load((await params).id, partner)
  const invite = page.partnerInvite
  const { event: e } = page
  const invited = page.myRegistrations.filter((r) => r.status === 'invited' && r.playerId)
  const picked = pickedOf(query, page.myRegistrations)
  const pickedOptions: Record<string, string> = Object.fromEntries(invited.flatMap((r) => r.playerId ? [[r.playerId, query.option ?? r.optionId]] : []))
  const level = e.level ? levelLimitLabel(e.level.system, e.level.min, e.level.max, e.level.tiers) : null
  const liveDays = page.days.filter((d) => d.status === 'scheduled')
  const firstStart = liveDays.length ? new Date(Math.min(...liveDays.map((d) => new Date(d.startsAt).getTime()))) : null
  const coachFirst = firstName(page.hosts[0]?.name ?? '')
  const inviteOpen = page.family.some((m) => m.options.some((o) => o.inviteOpen))
  const pageRule = e.kind === 'camp' && e.methods.length ? (campSignupCancelSentence({
    firstStart,
    fullRefundDaysBefore: e.refund.fullRefundDaysBefore, lateRefundPct: e.refund.lateRefundPct,
    timeZone: e.timezone ?? 'UTC', priceCents: 0, coachFirst, cardFeeCents: 0, method: null, waitlist: false,
    underway: inviteOpen && liveDays.some((d) => new Date(d.endsAt) > new Date()),
  }) ?? campCancelSentence(e.refund)) : null
  return (
    <div className="space-y-6">
      <section className="rounded-2xl border bg-white p-6">
        <p className="text-sm text-muted-foreground">{EVENT_KIND_LABELS[e.kind]} · {page.hosts.map((h, i) => (
          <span key={h.name}>{i > 0 && ', '}{h.slug ? <Link className="relative hover:underline after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 after:content-['']" href={`/p/${h.slug}`}>{h.name}</Link> : h.name}</span>
        ))}</p>
        <div className="flex items-start justify-between gap-3">
          <h1 className="text-2xl font-bold">{e.title}</h1>
          <ShareButton title={e.title} url={`${appUrl()}/e/${e.id}`} />
        </div>
        <p className="text-sm text-muted-foreground">{e.daysLabel ?? (e.startDate && e.endDate ? eventDateRange(e.startDate, e.endDate) : '')}{e.locationName ? ` · ${e.locationName}` : ''}</p>
        {e.locationNote && <p className="mt-1 text-sm text-muted-foreground">{e.locationNote}</p>}
        {(ageRangeLabel(e.ageMin, e.ageMax) || level) && <p className="mt-3 text-sm font-medium">{[ageRangeLabel(e.ageMin, e.ageMax), level].filter(Boolean).join(' · ')}</p>}
        {e.description && <p className="mt-4 whitespace-pre-line text-sm">{e.description}</p>}
      </section>
      <section className="rounded-2xl border bg-white p-6">
        <h2 className="mb-2 font-semibold">{e.kind === 'match' ? 'Divisions' : 'Groups & prices'}</h2>
        <ul className="divide-y text-sm">
          {page.options.map((o) => {
            const d = o.division
            const limits = d ? [DIVISION_FORMAT_LABELS[d.format], DIVISION_GENDER_LABELS[d.gender], ageRangeLabel(d.ageMin, d.ageMax),
              d.level ? levelLimitLabel(d.level.system, d.level.min, d.level.max, d.level.tiers) : null].filter(Boolean).join(' · ') : null
            const price = d ? eventOptionPrice(e.methods, o.priceText, d.format, e.status) : null
            const state = d ? (d.drawStatus !== 'none' ? 'entries closed' : o.full ? 'Full, join the waitlist' : o.seatsText) : null
            return (
              <li key={o.id} className="flex justify-between gap-3 py-2">
                <span>
                  {d ? o.label : o.publicLine}
                  {limits && <span className="block text-xs text-muted-foreground">{limits}</span>}
                </span>
                {d && <span>{[price, state].filter(Boolean).join(' · ')}</span>}
              </li>
            )
          })}
        </ul>
        <p className="mt-2 text-xs text-muted-foreground">{e.methods.length ? e.methods.map((m) => PAY_METHOD_LABELS[m]).join(', ') : 'Free'} · {e.kind === 'camp' ? (pageRule ?? campCancelSentence(e.refund)) : e.refundSummary}</p>
      </section>
      {e.bring && (
        <section className="rounded-2xl border bg-white p-6">
          <h2 className="mb-2 font-semibold">What to bring</h2>
          <p className="whitespace-pre-line text-sm">{e.bring}</p>
        </section>
      )}
      <section className="rounded-2xl border bg-white p-6">
        <h2 className="mb-2 font-semibold">Days</h2>
        <ul className="space-y-1 text-sm">{page.days.filter((d) => d.status === 'scheduled').map((d) => <li key={d.id}>{formatSessionRange(d.startsAt, d.endsAt, e.timezone)}</li>)}</ul>
      </section>
      <section className="rounded-2xl border bg-white p-6 text-sm">
        {invited.map((r) => (
          <InviteAnswerBox key={r.id} coach={page.hosts[0]?.name ?? ''} player={r.playerName} answerBy={r.offerExpiresAt} timeZone={e.timezone ?? 'UTC'} registrationId={r.id} opened={Boolean(r.waitlistedAt)} />
        ))}
        {invite && page.waitlistOpen && (
          <p className={`mb-3 rounded-xl p-3 ${invite.valid ? 'bg-blue-50 text-blue-900' : 'bg-gray-50 text-muted-foreground'}`}>
            {invite.valid ? EVENT_COPY.registerBelowPaired.replace('{partner}', invite.partnerName).replace('{option}', invite.optionLabel) : EVENT_COPY.partnerLinkGone}
          </p>
        )}
        {page.closedReason && !inviteOpen && <p className="font-medium">{page.closedReason}</p>}
        {page.myRegistrations.filter((r) => ['held', 'confirmed', 'waitlisted', 'offered', 'invited'].includes(r.status)).map((r) => (
          <Link key={r.id} href={`/r/${r.id}`} className="mb-2 block rounded-xl bg-green-50 p-3 text-green-900 hover:bg-green-100">
            {r.status === 'invited' ? (
              <><span className="block font-semibold">{r.playerName} · {r.holdExpiresAt ? JOIN_REQUEST_COPY.invitedHeld.replace('{when}', formatHeldUntil(r.holdExpiresAt, e.timezone ?? 'UTC')) : r.waitlistedAt ? 'Spot offered' : 'Invited'}</span><span className="text-sm">{r.waitlistedAt ? 'See the spot' : OFFER_COPY.reviewInvite} →</span></>
            ) : e.kind === 'match' && r.status === 'confirmed' ? (
              <><span className="block font-semibold">{EVENT_COPY.isEntered.replace('{name}', (r.playerName.trim().split(/\s+/)[0] ?? r.playerName))}</span><span className="text-sm">{EVENT_COPY.viewEntry} →</span></>
            ) : (
              <>{r.playerName} · {r.daysText ?? signUpDaysLabel(page.options.find((o) => o.id === r.optionId)?.dayIds ?? [], page.days, r.optionLabel, e.timezone ?? 'UTC')} · {r.status === 'waitlisted' ? 'on the waitlist' : r.status === 'confirmed' ? 'signed up' : 'finish signing up'} →</>
            )}
          </Link>
        ))}
        {(page.waitlistOpen || inviteOpen) && (page.viewer.signedIn ? (
          <div className="mt-4">
            <SignupForm eventId={e.id} eventTitle={e.title} optionNoun={EVENT_OPTION_NOUNS[e.kind]} free={!e.methods.length} options={page.options} family={page.family} waiver={page.waiver} refund={e.refund} refundSummary={e.refundSummary} coachFirst={coachFirst}
              kind={e.kind} days={page.days} timeZone={e.timezone ?? 'UTC'} ageMin={e.ageMin} ageMax={e.ageMax} audience={e.audience}
              hasEntries={page.myRegistrations.some((r) => ['held', 'confirmed', 'waitlisted', 'offered'].includes(r.status))}
              enteredIds={page.myRegistrations.filter((r) => ['held', 'confirmed', 'waitlisted', 'offered'].includes(r.status)).flatMap((r) => r.playerId ? [r.playerId] : [])}
              partner={invite?.valid && partner ? { optionId: invite.optionId, code: partner, name: invite.partnerName } : null} picked={picked} pickedOptions={pickedOptions} noAuto={query.nopick === '1'} inviteOnly={!page.waitlistOpen} />
          </div>
        ) : (
          <Link className={buttonVariants({ className: 'w-full' })} href={`/login?next=${encodeURIComponent(`/e/${e.id}${partner ? `?partner=${encodeURIComponent(partner)}` : ''}`)}`}>{EVENT_COPY.register}</Link>
        ))}
      </section>
    </div>
  )
}
