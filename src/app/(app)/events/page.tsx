import Link from 'next/link'
import { EmptyState, PageHeader, Section } from '@/components/page'
import { buttonVariants } from '@/components/ui/button'
import { EVENT_STATUS_LABELS, eventDateRange } from '@/lib/events-format'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { HostInviteActions } from './event-actions'
import { Segments } from '@/components/calendar-card'

export default async function HostingPage({ searchParams }: { searchParams: Promise<{ scope?: string; kind?: string }> }) {
  const actor = await requireOnboarded()
  const params = await searchParams
  const scope = (['upcoming', 'past', 'drafts'].includes(params.scope ?? '') ? params.scope : 'upcoming') as 'upcoming' | 'past' | 'drafts'
  const kind = params.kind === 'match' ? 'match' : 'camp'
  const run = runAs(actor)
  const [{ events, invites }, defaults] = await Promise.all([run('events.hosting', { scope, kind }), run('events.newDefaults', {})])
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader title="Camps & tournaments" description="Your camps and tournaments."
        actions={<>
          <Segments options={[{ href: `/events?kind=camp&scope=${scope}`, label: 'Camps', active: kind === 'camp' }, { href: `/events?kind=match&scope=${scope}`, label: 'Tournaments', active: kind === 'match' }]} />
          {defaults.canCreate && <Link href={kind === 'match' ? '/events/new?kind=match' : '/events/new'} className={buttonVariants({ size: 'sm' })}>{kind === 'match' ? 'New tournament' : 'New camp'}</Link>}
        </>} />
      {invites.length > 0 && (
        <Section title="Invitations to co-host">
          <ul className="divide-y">
            {invites.map((e) => (
              <li key={e.id} className="flex items-center justify-between gap-3 py-3 text-sm">
                <span><span className="font-medium">{e.title}</span> · {e.startDate && e.endDate ? eventDateRange(e.startDate, e.endDate) : ''} · {e.hosts[0]?.name}</span>
                <HostInviteActions eventId={e.id} />
              </li>
            ))}
          </ul>
        </Section>
      )}
      <nav className="flex gap-4 text-sm">
        {(['upcoming', 'drafts', 'past'] as const).map((s) => (
          <Link key={s} href={`/events?kind=${kind}&scope=${s}`} className={s === scope ? 'font-semibold underline' : 'text-muted-foreground'}>{s === 'upcoming' ? 'Upcoming' : s === 'drafts' ? 'Drafts' : 'Past'}</Link>
        ))}
      </nav>
      {events.length === 0 ? <EmptyState title="Nothing here yet" description={defaults.canCreate ? (kind === 'match' ? 'Create a tournament to get started.' : 'Create a camp to get started.') : undefined} /> : (
        <ul className="divide-y rounded-2xl border bg-white">
          {events.map((e) => (
            <li key={e.id}>
              <Link href={`/events/${e.id}`} className="flex justify-between gap-3 p-4 hover:bg-gray-50">
                <span>
                  <span className="font-medium">{e.title}</span>
                  <span className="block text-sm text-muted-foreground">{e.startDate && e.endDate ? eventDateRange(e.startDate, e.endDate) : 'No days'} · {e.roleLabel}</span>
                </span>
                <span className="text-right text-sm text-muted-foreground">{e.spotsText ?? EVENT_STATUS_LABELS[e.status]}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
