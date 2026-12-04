import Link from 'next/link'
import { ShieldCheck } from 'lucide-react'
import { EmptyState } from '@/components/page'
import { Button } from '@/components/ui/button'
import { SessionRow } from '@/components/session-row'
import { formatMoney, levelLimitLabel } from '@/lib/format'
import { EVENT_KIND_LABELS, FIND_COPY, ageRangeLabel, eventDateRange, priceFromLabel } from '@/lib/events-format'
import { formatDateTime } from '@/lib/time'
import { viewerTimeZone } from '@/lib/viewer-time-zone'
import { runAs } from '@/server/commands/run'
import { cn } from '@/lib/utils'

export const metadata = { title: `${FIND_COPY.title} · Vamoverse` }

const TYPES = [{ value: 'any', label: 'All' }, { value: 'coaching', label: FIND_COPY.coaching }, { value: 'hitting', label: FIND_COPY.hitting }, { value: 'events', label: FIND_COPY.events }] as const

export default async function FindPage({ searchParams }: { searchParams: Promise<{ type?: string; area?: string; q?: string }> }) {
  const params = await searchParams
  const type = TYPES.some((t) => t.value === params.type) ? (params.type as 'any' | 'hitting' | 'coaching' | 'events') : 'any'
  const input = { type: type === 'events' ? 'any' as const : type, area: params.area, query: params.q }
  const run = runAs(null)
  const [providers, sessions, events, timeZone] = await Promise.all([
    type === 'events' ? Promise.resolve([]) : run('find.providers', input),
    type === 'hitting' || type === 'events' ? Promise.resolve([]) : run('find.sessions', input),
    type === 'any' || type === 'events' ? run('find.events', { area: params.area, query: params.q }) : Promise.resolve([]),
    viewerTimeZone(),
  ])
  const href = (t: string) => `/find?${new URLSearchParams({ ...(params.area ? { area: params.area } : {}), ...(params.q ? { q: params.q } : {}), type: t })}`
  return (
    <div className="space-y-6">
      <h1 className="text-[clamp(1.5rem,3.4vw,2.15rem)] font-[760] leading-[1.12] tracking-[-0.045em]">{FIND_COPY.title}</h1>
      <form className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]" role="search">
        <input type="hidden" name="type" value={type} />
        <label className="sr-only" htmlFor="area">Area</label>
        <input id="area" name="area" defaultValue={params.area} placeholder="City or courts (e.g. Fremont)" className="h-11 rounded-lg border border-[#d5d5d9] bg-[#fafafa] px-4 text-base sm:text-sm" />
        <label className="sr-only" htmlFor="q">Name or keyword</label>
        <input id="q" name="q" defaultValue={params.q} placeholder="Name or keyword" className="h-11 rounded-lg border border-[#d5d5d9] bg-[#fafafa] px-4 text-base sm:text-sm" />
        <Button>Search</Button>
      </form>
      <nav className="flex gap-2" aria-label="Type">
        {TYPES.map((t) => (
          <Link key={t.value} href={href(t.value)} aria-current={type === t.value ? 'page' : undefined}
            className={cn('rounded-full border px-4 py-1.5 text-sm', type === t.value ? 'border-clay-500 bg-clay-500 text-white' : 'bg-white')}>{t.label}</Link>
        ))}
      </nav>

      {events.length > 0 && (
        <section>
          <h2 className="mb-2 font-semibold">{FIND_COPY.events}</h2>
          <div className="border-y bg-white">
            {events.map((e) => (
              <Link key={e.id} href={`/e/${e.id}`} className="relative block min-h-[62px] px-4 py-2.5 after:pointer-events-none after:absolute after:bottom-0 after:left-4 after:right-0 after:h-px after:bg-border last:after:hidden hover:bg-[#fafafa]">
                <div className="flex justify-between gap-3">
                  <div>
                    <div className="font-semibold">{e.title}</div>
                    <div className="text-sm text-muted-foreground">
                      {EVENT_KIND_LABELS[e.kind]} · {e.startDate && e.endDate ? eventDateRange(e.startDate, e.endDate) : ''}{e.locationName ? ` · ${e.locationName}` : ''} · {e.hosts.map((h) => h.name).join(', ')}
                    </div>
                    {(e.levels.length > 0 || e.ageMin || e.ageMax) && (
                      <div className="text-sm">{[ageRangeLabel(e.ageMin, e.ageMax), ...e.levels.map((l) => levelLimitLabel(l.system, l.min, l.max, l.tiers))].filter(Boolean).join(' · ')}</div>
                    )}
                  </div>
                  <div className="shrink-0 text-right text-sm">
                    <div className="font-medium">{priceFromLabel(e.priceFromCents, e.methods)}</div>
                    <div className="text-xs text-muted-foreground">{e.full ? 'Waitlist' : e.spotsLeft !== null ? `${e.spotsLeft} spots left` : ''}</div>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {type !== 'events' && <section className="border-y bg-white">
        {providers.length === 0 ? <EmptyState title="No one matches yet" description="Try a nearby city or clear the filters." /> : providers.map((p) => (
          <Link key={p.id} href={`/p/${p.slug}`} className="relative block min-h-[62px] px-4 py-2.5 after:pointer-events-none after:absolute after:bottom-0 after:left-4 after:right-0 after:h-px after:bg-border last:after:hidden hover:bg-[#fafafa]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="font-semibold">{p.name} {p.safetyVerified && <ShieldCheck className="inline h-4 w-4 text-green-700" aria-label="Safety check completed" />}</div>
                <div className="text-sm text-muted-foreground">
                  {[p.offersCoaching && 'Coach', p.offersHitting && 'Paid hitting partner'].filter(Boolean).join(' · ')}
                  {p.homeArea && ` · ${p.homeArea}`}
                  {p.offersHitting && (p.ownUtr || p.ownNtrp) && ` · plays ${p.ownUtr ? `UTR ${p.ownUtr}` : `NTRP ${p.ownNtrp}`}`}
                </div>
                {p.headline && <div className="text-sm">{p.headline}</div>}
              </div>
              <div className="shrink-0 text-right text-sm">
                {(type === 'hitting' ? p.rateHittingCents : p.ratePrivateCents ?? p.rateHittingCents) != null &&
                  <div className="font-medium">{formatMoney((type === 'hitting' ? p.rateHittingCents : p.ratePrivateCents ?? p.rateHittingCents)!)}/hr</div>}
                <div className="text-xs text-muted-foreground">{p.nextOpening ? `Next opening ${formatDateTime(p.nextOpening, timeZone)}` : 'No openings soon'}</div>
              </div>
            </div>
          </Link>
        ))}
      </section>}

      {sessions.length > 0 && (
        <section>
          <h2 className="mb-2 font-semibold">Open group lessons this week and next</h2>
          <div className="border-y bg-white">{sessions.map((s) => <SessionRow key={s.id} session={s} href={`/s/${s.id}`} flat />)}</div>
        </section>
      )}
    </div>
  )
}
