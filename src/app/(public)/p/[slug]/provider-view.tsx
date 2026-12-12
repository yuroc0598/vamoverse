import Link from 'next/link'
import { cn } from '@/lib/utils'
import { eventDateRange, priceFromLabel } from '@/lib/events-format'
import { ShieldCheck } from 'lucide-react'
import { EmptyState } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { SessionRow, groupByDay } from '@/components/session-row'
import { EVENT_MINE_COPY, SESSION_MINE_COPY, CERTIFICATION_COPY, certificationLabel, formatMoney, policyLabel, PUBLIC_EDIT_COPY } from '@/lib/format'
import { buttonVariants } from '@/components/ui/button'
import { orNotFound, currentVisitor } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { ShareButton } from '@/components/share-button'
import { StartThreadButton } from '@/components/start-thread-button'
import { childBookedLabel } from '@/lib/session-child'
import { JoinCrewButton, PackageList } from './provider-actions'

type Visitor = Awaited<ReturnType<typeof currentVisitor>>

async function viewer(actor: Visitor, providerId: string) {
  if (!actor) return { signedIn: false, joined: false, isSelf: false }
  const coaches = await runAs(actor)('coaches.mine', {})
  const isSelf = actor.providerId === providerId
  return { signedIn: true, joined: isSelf || coaches.some((c) => c.providerId === providerId), isSelf }
}

type Mine = keyof typeof SESSION_MINE_COPY
function mineBadge(s: object) {
  const mine = 'mine' in s ? (s.mine as Mine | null) : null
  if (!mine) return undefined
  const child = mine === 'booked' && 'mineChild' in s ? childBookedLabel(s.mineChild) : null
  return <Badge variant={mine === 'booked' ? 'success' : 'muted'}>{child ?? SESSION_MINE_COPY[mine]}</Badge>
}

type EventMine = keyof typeof EVENT_MINE_COPY
const eventMine = (e: object): EventMine | null => ('mine' in e ? (e.mine as EventMine | null) : null)

export async function ProviderView({ slug, invite, owner = false }: { slug: string; invite: string | null; owner?: boolean }) {
  const actor = await currentVisitor()
  const { provider, sessions, events } = await orNotFound(runAs(actor)('schedule.public', { slug }))
  const [me, packages] = await Promise.all([viewer(actor, provider.id), runAs(actor)('packages.public', { slug })])
  const roles = [provider.offersCoaching && 'Tennis coach', provider.offersHitting && 'Paid hitting partner'].filter(Boolean).join(' · ')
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
          <ShareButton title={provider.displayName} />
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
        <div className="mt-4 flex flex-wrap gap-3 text-sm">
          {provider.ratePrivateCents != null && <span className="rounded-lg bg-gray-50 px-3 py-1">Private {formatMoney(provider.ratePrivateCents)}</span>}
          {provider.rateHittingCents != null && <span className="rounded-lg bg-gray-50 px-3 py-1">Hitting {formatMoney(provider.rateHittingCents)}</span>}
        </div>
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

      <section>
        <h2 className="mb-3 font-semibold">Book a lesson</h2>
        {sessions.length === 0 ? (
          <EmptyState title="No open lessons right now" description="Check back soon, or message the coach after signing in." />
        ) : (
          <div className="space-y-5">
            {groupByDay(sessions).map(({ day, items }) => (
              <div key={day}>
                <h3 className="mb-2 text-sm font-semibold text-muted-foreground">{day}</h3>
                <div className="space-y-2">{items.map((s) => <SessionRow key={s.id} session={s} href={`/s/${s.id}`} aside={mineBadge(s)} />)}</div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
