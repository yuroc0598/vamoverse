import type { Metadata } from 'next'
import Link from 'next/link'
import { DIVISION_FORMAT_LABELS, DIVISION_GENDER_LABELS, EVENT_KIND_LABELS, ageRangeLabel, eventDateRange, shortDate } from '@/lib/events-format'
import { PAY_METHOD_LABELS, formatMoney, levelLimitLabel } from '@/lib/format'
import { formatSessionRange } from '@/lib/time'
import { currentVisitor, orNotFound } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { SignupForm } from './signup-form'

async function load(id: string, partner: string | null) {
  return orNotFound(runAs(await currentVisitor())('events.view', { eventId: id, partner }))
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const page = await orNotFound(runAs(null)('events.view', { eventId: (await params).id })).catch(() => null)
  return page ? { title: `${page.event.title} · Vamoverse`, description: page.event.description ?? undefined } : {}
}

export default async function EventPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ partner?: string }> }) {
  const partner = (await searchParams).partner ?? null
  const page = await load((await params).id, partner)
  const invite = page.partnerInvite
  const { event: e } = page
  const level = e.level ? levelLimitLabel(e.level.system, e.level.min, e.level.max, e.level.tiers) : null
  return (
    <div className="space-y-6">
      <section className="rounded-2xl border bg-white p-6">
        <p className="text-sm text-muted-foreground">{EVENT_KIND_LABELS[e.kind]} · {page.hosts.map((h, i) => (
          <span key={h.name}>{i > 0 && ', '}{h.slug ? <Link className="hover:underline" href={`/p/${h.slug}`}>{h.name}</Link> : h.name}</span>
        ))}</p>
        <h1 className="text-2xl font-bold">{e.title}</h1>
        <p className="text-sm text-muted-foreground">{e.startDate && e.endDate ? eventDateRange(e.startDate, e.endDate) : ''}{e.locationName ? ` · ${e.locationName}` : ''}</p>
        {(ageRangeLabel(e.ageMin, e.ageMax) || level) && <p className="mt-3 text-sm font-medium">{[ageRangeLabel(e.ageMin, e.ageMax), level].filter(Boolean).join(' · ')}</p>}
        {e.description && <p className="mt-4 whitespace-pre-line text-sm">{e.description}</p>}
      </section>
      <section className="rounded-2xl border bg-white p-6">
        <h2 className="mb-2 font-semibold">{e.kind === 'match' ? 'Divisions' : 'Options'}</h2>
        <ul className="divide-y text-sm">
          {page.options.map((o) => {
            const d = o.division
            const limits = d ? [DIVISION_FORMAT_LABELS[d.format], DIVISION_GENDER_LABELS[d.gender], ageRangeLabel(d.ageMin, d.ageMax),
              d.level ? levelLimitLabel(d.level.system, d.level.min, d.level.max, d.level.tiers) : null].filter(Boolean).join(' · ') : null
            return (
              <li key={o.id} className="flex justify-between gap-3 py-2">
                <span>
                  {o.label}{o.earlyPriceCents && o.currentPriceCents === o.earlyPriceCents ? ` · early bird until ${shortDate(o.earlyUntil!)}` : ''}
                  {limits && <span className="block text-xs text-muted-foreground">{limits}</span>}
                  {d?.drawStatus === 'published' && <Link className="block text-xs underline" href={`/e/${e.id}/draws/${o.id}`}>See the draw</Link>}
                </span>
                <span>
                  {!e.methods.length ? 'Free' : `${formatMoney(o.currentPriceCents)}${d?.format === 'doubles' ? ' per player' : ''}`} ·{' '}
                  {d && d.drawStatus !== 'none' ? 'entries closed' : o.full ? 'full (waitlist)' : `${o.seatsLeft} spots left`}
                </span>
              </li>
            )
          })}
        </ul>
        <p className="mt-2 text-xs text-muted-foreground">{e.methods.length ? e.methods.map((m) => PAY_METHOD_LABELS[m]).join(', ') : 'Free'} · {e.refundSummary}</p>
      </section>
      <section className="rounded-2xl border bg-white p-6">
        <h2 className="mb-2 font-semibold">Days</h2>
        <ul className="space-y-1 text-sm">{page.days.filter((d) => d.status === 'scheduled').map((d) => <li key={d.id}>{formatSessionRange(d.startsAt, d.endsAt, e.timezone)}</li>)}</ul>
      </section>
      <section className="rounded-2xl border bg-white p-6 text-sm">
        {invite && (
          <p className={`mb-3 rounded-xl p-3 ${invite.valid ? 'bg-blue-50 text-blue-900' : 'bg-gray-50 text-muted-foreground'}`}>
            {invite.valid ? `${invite.partnerName} invited you to play ${invite.optionLabel} with them. Sign up below and you’ll be paired.` : 'That partner link isn’t valid any more. You can still sign up and ask to be paired.'}
          </p>
        )}
        {page.closedReason && <p className="font-medium">{page.closedReason}</p>}
        {page.myRegistrations.filter((r) => ['held', 'confirmed', 'waitlisted', 'offered'].includes(r.status)).map((r) => (
          <Link key={r.id} href={`/r/${r.id}`} className="mb-2 block rounded-xl bg-green-50 p-3 text-green-900 hover:bg-green-100">
            {r.playerName} · {r.optionLabel} · {r.status === 'waitlisted' ? 'on the waitlist' : r.status === 'confirmed' ? 'signed up' : 'finish signing up'} →
          </Link>
        ))}
        {!page.viewer.signedIn ? (
          <Link className="underline" href={`/login?next=/e/${e.id}`}>Sign in to sign up</Link>
        ) : (
          <>
            {page.family.filter((p) => !p.options.some((o) => o.eligible)).map((p) => (
              <p key={p.id} className="text-muted-foreground">{p.displayName}: {p.options.find((o) => o.message)?.message ?? 'Not eligible.'}</p>
            ))}
            {page.waitlistOpen && (
              <div className="mt-4">
                <SignupForm eventId={e.id} free={!e.methods.length} options={page.options} family={page.family} waiver={page.waiver}
                  partner={invite?.valid && partner ? { optionId: invite.optionId, code: partner, name: invite.partnerName } : null} />
              </div>
            )}
          </>
        )}
      </section>
    </div>
  )
}
