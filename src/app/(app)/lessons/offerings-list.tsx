import Link from 'next/link'
import { ListRow, ListSection } from '@/components/me-list'
import { buttonVariants } from '@/components/ui/button'
import { EVENT_STATUS_LABELS, eventDateRange, priceFromLabel } from '@/lib/events-format'
import { ME_COPY, ME_LISTS_COPY } from '@/lib/format'
import type { ProviderActor } from '@/server/commands/define'
import { runAs } from '@/server/commands/run'

type Row = { key: string; href: string; title: string; lines: (string | null)[] }

export async function OfferingsListPage({ actor, kind }: { actor: ProviderActor; kind: 'lessons' | 'hitting' }) {
  const run = runAs(actor)
  const [offerings, upcoming, drafts, past] = await Promise.all([
    run('offerings.all', { kind }),
    kind === 'lessons' ? run('events.hosting', { scope: 'upcoming' }) : null,
    kind === 'lessons' ? run('events.hosting', { scope: 'drafts' }) : null,
    kind === 'lessons' ? run('events.hosting', { scope: 'past' }) : null,
  ])
  const offeringRow = (o: (typeof offerings.current)[number]): Row => ({ key: o.id, href: `/offerings/${o.id}`, title: o.title, lines: [o.seriesText ?? o.summary, o.statusLabel] })
  type Event = NonNullable<typeof upcoming>['events'][number]
  const eventRow = (e: Event): Row => ({
    key: e.id, href: `/events/${e.id}`, title: e.title,
    lines: [[e.startDate && e.endDate ? eventDateRange(e.startDate, e.endDate) : null, priceFromLabel(e.priceFromCents, e.methods)].filter(Boolean).join(' · '),
      e.status === 'draft' || e.status === 'cancelled' ? EVENT_STATUS_LABELS[e.status] : null],
  })
  const current = [...offerings.current.map(offeringRow), ...(upcoming?.events ?? []).map(eventRow), ...(drafts?.events ?? []).map(eventRow)]
  const ended = [...offerings.past.map(offeringRow), ...(past?.events ?? []).map(eventRow)]
  const hitting = kind === 'hitting'
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <h1 className="px-1 text-2xl font-bold">{hitting ? ME_COPY.hitting : ME_COPY.lessons}</h1>
      {current.length
        ? <ListSection title={ME_LISTS_COPY.current}>{current.map((r) => <ListRow key={r.key} href={r.href} title={r.title} lines={r.lines} />)}</ListSection>
        : <><h2 className="px-1 text-sm font-semibold text-muted-foreground">{ME_LISTS_COPY.current}</h2><p className="px-1 text-sm text-muted-foreground">{ME_LISTS_COPY.nothingYet}</p></>}
      {ended.length > 0 && <ListSection title={ME_LISTS_COPY.past}>{ended.map((r) => <ListRow key={r.key} href={r.href} title={r.title} lines={r.lines} />)}</ListSection>}
      <Link href={hitting ? '/offerings/new?kind=hitting' : '/offerings/new'} className={buttonVariants({ variant: 'outline', className: 'w-full' })}>
        {hitting ? ME_LISTS_COPY.addHitting : ME_LISTS_COPY.addLesson}
      </Link>
    </div>
  )
}
