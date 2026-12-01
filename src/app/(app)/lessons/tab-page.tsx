import Link from 'next/link'
import { CalendarCard, Segments } from '@/components/calendar-card'
import { PageHeader, Section } from '@/components/page'
import { buttonVariants } from '@/components/ui/button'
import { COACH_TAB_LABELS } from '@/lib/calendar-format'
import type { ProviderActor } from '@/server/commands/define'
import { runAs } from '@/server/commands/run'

export async function OfferingsTabPage({ actor, kind, schedule }: { actor: ProviderActor; kind: 'lessons' | 'hitting'; schedule: string | undefined }) {
  const which = schedule === 'once' ? 'once' : 'weekly'
  const tab = await runAs(actor)('offerings.tab', { kind, schedule: which })
  const base = `/${kind}`
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader title={COACH_TAB_LABELS[kind]} actions={<>
        <Segments options={[{ href: `${base}?schedule=weekly`, label: 'Weekly', active: which === 'weekly' }, { href: `${base}?schedule=once`, label: 'One-time', active: which === 'once' }]} />
        <Link href={kind === 'hitting' ? '/offerings/new?kind=hitting' : '/offerings/new'} className={buttonVariants({ size: 'sm' })}>{tab.addLabel}</Link>
      </>} />
      {tab.emptyText ? <p className="rounded-xl border border-dashed bg-white p-4 text-sm text-muted-foreground">{tab.emptyText}</p> : <>
        <section>
          <h2 className="mb-2 text-sm font-semibold text-muted-foreground">Coming up</h2>
          {tab.upcoming.length ? <div className="space-y-4">{tab.upcoming.map((d) => (
            <div key={d.date}>
              <h3 className="mb-1 text-xs font-semibold uppercase text-muted-foreground">{d.title}</h3>
              <div className="space-y-2">{d.items.map((i) => <CalendarCard key={i.id} item={i} />)}</div>
            </div>
          ))}</div> : <p className="rounded-xl border border-dashed bg-white p-4 text-sm text-muted-foreground">{tab.upcomingEmpty}</p>}
        </section>
        {(tab.offerings.length > 0 || tab.offeringsEmpty) && <Section title={which === 'weekly' ? 'Weekly' : 'One-time'}>
          {tab.offerings.length ? (
            <ul className="divide-y">
              {tab.offerings.map((o) => (
                <li key={o.id}><Link href={`/offerings/${o.id}`} className="block py-3 hover:underline">
                  <span className="font-medium">{o.title}</span> <span className="text-xs text-muted-foreground">· {o.kindLabel}</span>
                  <span className="block text-sm text-muted-foreground">{o.seriesText ?? o.summary}</span>
                  {o.statusLabel && <span className="block text-xs text-muted-foreground">{o.statusLabel}</span>}
                </Link></li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted-foreground">{tab.offeringsEmpty}</p>}
        </Section>}
      </>}
    </div>
  )
}
