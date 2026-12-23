import Link from 'next/link'
import { cn } from '@/lib/utils'
import { eventDateRange, priceFromLabel } from '@/lib/events-format'
import { ShieldCheck, MapPin, ChevronRight } from 'lucide-react'
import { EmptyState } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { EVENT_MINE_COPY, SESSION_MINE_COPY, CERTIFICATION_COPY, certificationLabel, formatMoney, policyLabel, PUBLIC_EDIT_COPY } from '@/lib/format'
import { buttonVariants } from '@/components/ui/button'
import { orNotFound, currentVisitor } from '@/web/guards'
import { ask } from '@/web/ask'
import { getCoachSchedule, listCoachPackages, listMyCoaches } from '@/api/sdk.gen'
import type { CoachEvent, PublicSession } from '@/api/types.gen'
import { ShareButton } from '@/components/share-button'
import { StartThreadButton } from '@/components/start-thread-button'
import { childBookedLabel } from '@/lib/session-child'
import { JoinCrewButton, PackageList } from './provider-actions'
import { BookByDate } from './book-by-date'

type Visitor = Awaited<ReturnType<typeof currentVisitor>>

async function viewer(actor: Visitor, providerId: string) {
  if (!actor) return { signedIn: false, joined: false, isSelf: false }
  const coaches = await ask(listMyCoaches).then((answer) => answer.items)
  const isSelf = actor.providerId === providerId
  return { signedIn: true, joined: isSelf || coaches.some((c) => c.providerId === providerId), isSelf }
}

type Mine = keyof typeof SESSION_MINE_COPY
function mineBadge(s: PublicSession) {
  const mine: Mine | null = s.mine ?? null
  if (!mine) return undefined
  const child = mine === 'booked' ? childBookedLabel(s.mineChild) : null
  return <Badge variant={mine === 'booked' ? 'success' : 'muted'}>{child ?? SESSION_MINE_COPY[mine]}</Badge>
}

type EventMine = keyof typeof EVENT_MINE_COPY
const eventMine = (e: CoachEvent): EventMine | null => e.mine ?? null

export async function ProviderView({ slug, invite, owner = false }: { slug: string; invite: string | null; owner?: boolean }) {
  const actor = await currentVisitor()
  const { provider, sessions, events, courts } = await orNotFound(ask(getCoachSchedule, { path: { slug } }))
  const [me, packages] = await Promise.all([viewer(actor, provider.id), ask(listCoachPackages, { path: { slug } }).then((answer) => answer.items)])
  const roles = [provider.offersCoaching && 'Tennis coach', provider.offersHitting && 'Paid hitting partner'].filter(Boolean).join(' · ')
  const rates = [
    provider.ratePrivateCents != null ? { label: 'Private', cents: provider.ratePrivateCents, perPlayer: false } : null,
    provider.rateSemiPrivateCents != null ? { label: 'Group, up to 4 players', cents: provider.rateSemiPrivateCents, perPlayer: true } : null,
    provider.rateGroupCents != null ? { label: 'Group', cents: provider.rateGroupCents, perPlayer: true } : null,
    provider.rateHittingCents != null ? { label: 'Hitting', cents: provider.rateHittingCents, perPlayer: false } : null,
  ].filter((r): r is { label: string; cents: number; perPlayer: boolean } => r !== null)
  return (
    <div className="space-y-6">
      <section className="rounded-2xl border bg-white p-6">
        <div className="min-w-0">
          <h1 className="break-words text-2xl font-bold">{provider.displayName}</h1>
          <p className="text-sm text-muted-foreground">{roles}{provider.homeArea ? ` · ${provider.homeArea}` : ''}</p>
          {provider.headline && <p className="mt-2">{provider.headline}</p>}
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          {me.isSelf && !owner && <Link href="/me/public-page" className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'h-11')}>{PUBLIC_EDIT_COPY.edit}</Link>}
          {me.isSelf ? <Link href="/me/share" className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'h-11')} data-log="coachPage.share">Share</Link> : <ShareButton title={provider.displayName} />}
          <JoinCrewButton coachName={provider.displayName} slug={provider.slug} inviteCode={invite} signedIn={me.signedIn} joined={me.joined} isSelf={me.isSelf} />
          {me.joined && !me.isSelf && <StartThreadButton target={{ providerId: provider.id }} />}
        </div>
        {provider.safetyVerified && (
          <p className="mt-3 flex items-center gap-1 text-sm text-green-800"><ShieldCheck className="h-4 w-4" aria-hidden />Safety check completed</p>
        )}
        {provider.bio && <p className="mt-4 whitespace-pre-line text-sm">{provider.bio}</p>}
        {provider.certifications.length > 0 && (
          <div className="mt-4">
            <h2 className="text-sm font-semibold">{CERTIFICATION_COPY.sectionTitle} <span className="font-normal text-muted-foreground">· {CERTIFICATION_COPY.selfReported}</span></h2>
            <ul className="mt-1 space-y-0.5 text-sm">
              {provider.certifications.map((c, i) => (
                <li key={`${i}-${c.name}-${c.level ?? ''}-${c.yearEarned}`}>
                  {certificationLabel(c)}
                  {c.proofUrl && <a href={c.proofUrl} className="ml-2 text-xs text-court-500 underline" target="_blank" rel="noreferrer nofollow">Proof</a>}
                </li>
              ))}
            </ul>
          </div>
        )}
        {rates.length > 0 && (
          <dl className="mt-4 divide-y divide-border rounded-xl border bg-white">
            {rates.map((r) => (
              <div key={r.label} className="flex items-start justify-between gap-3 px-4 py-2.5">
                <dt className="text-sm text-muted-foreground">{r.label}</dt>
                <dd className="shrink-0 text-right">
                  <div className="text-sm font-semibold">{formatMoney(r.cents)}</div>
                  {r.perPlayer && <div className="text-xs text-muted-foreground">per player</div>}
                </dd>
              </div>
            ))}
          </dl>
        )}
        <p className="mt-4 text-xs text-muted-foreground">{policyLabel(provider.cancelWindowHours, provider.lateCancelFeePct, provider.noShowFeePct)}</p>
      </section>

      {packages.length > 0 && provider.acceptsPayments && (
        <section>
          <h2 className="mb-3 font-semibold">Packages</h2>
          <PackageList packages={packages} signedIn={me.signedIn} slug={provider.slug} />
        </section>
      )}

      {events.length > 0 && (
        <section>
          <h2 className="mb-3 font-semibold">Camps and tournaments</h2>
          <div className="space-y-2">
            {events.map((e) => (
              <Link key={e.id} href={`/e/${e.id}`} className="flex justify-between gap-3 rounded-xl border bg-white p-4 text-sm hover:border-clay-500">
                <span><span className="font-medium">{e.title}</span> · {e.startDate && e.endDate ? eventDateRange(e.startDate, e.endDate) : ''}</span>
                {eventMine(e) ? <Badge variant={eventMine(e) === 'signedUp' ? 'success' : 'muted'}>{EVENT_MINE_COPY[eventMine(e)!]}</Badge> : <span>{priceFromLabel(e.priceFromCents, e.methods)}{e.full ? ' · waitlist' : ''}</span>}
              </Link>
            ))}
          </div>
        </section>
      )}

      {courts.length > 0 && (
        <section>
          <h2 className="mb-3 font-semibold">{me.isSelf ? PUBLIC_EDIT_COPY.whereTeachSelf : PUBLIC_EDIT_COPY.whereTeachOther.replace('{coach}', provider.displayName.trim().split(/\s+/)[0] || provider.displayName)}</h2>
          <ul className="divide-y rounded-xl border bg-white">
            {courts.map((c) => (
              <li key={c.id}>
                <a href="#book" className="flex min-h-[52px] items-center gap-3 px-4 py-2.5 hover:bg-[#fafafa]" data-log="coachPage.court">
                  <MapPin className="h-4 w-4 shrink-0 text-emerald-pearl-emerald-green" aria-hidden />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{c.name}</span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section id="book">
        <h2 className="mb-3 font-semibold">Book a lesson</h2>
        {sessions.length === 0 ? (
          <EmptyState title="No open lessons right now" description="Check back soon, or message the coach after signing in." />
        ) : (
          <BookByDate sessions={sessions.map((s) => ({ ...s, aside: mineBadge(s) }))} />
        )}
      </section>
    </div>
  )
}
