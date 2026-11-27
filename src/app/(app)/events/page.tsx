import Link from 'next/link'
import { EmptyState, PageHeader, Section } from '@/components/page'
import { buttonVariants } from '@/components/ui/button'
import { EVENT_KIND_LABELS, EVENT_STATUS_LABELS, eventDateRange } from '@/lib/events-format'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { HostInviteActions } from './event-actions'

export default async function HostingPage({ searchParams }: { searchParams: Promise<{ scope?: string }> }) {
  const actor = await requireOnboarded()
  const scope = ((await searchParams).scope ?? 'upcoming') as 'upcoming' | 'past' | 'drafts'
  const run = runAs(actor)
  const [{ events, invites }, defaults] = await Promise.all([run('events.hosting', { scope }), run('events.newDefaults', {})])
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader title="Hosting" description="Camps and matches you organize or help run."
        actions={defaults.canCreate ? (
          <div className="flex gap-2">
            <Link href="/events/new" className={buttonVariants()}>New camp</Link>
            <Link href="/events/new?kind=match" className={buttonVariants({ variant: 'outline' })}>New match</Link>
          </div>
        ) : undefined} />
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
          <Link key={s} href={`/events?scope=${s}`} className={s === scope ? 'font-semibold underline' : 'text-muted-foreground'}>{s === 'upcoming' ? 'Upcoming' : s === 'drafts' ? 'Drafts' : 'Past'}</Link>
        ))}
      </nav>
      {events.length === 0 ? <EmptyState title="Nothing here yet" description={defaults.canCreate ? 'Create a camp to get started.' : undefined} /> : (
        <ul className="divide-y rounded-2xl border bg-white">
          {events.map((e) => (
            <li key={e.id}>
              <Link href={`/events/${e.id}`} className="flex justify-between gap-3 p-4 hover:bg-gray-50">
                <span>
                  <span className="font-medium">{e.title}</span>
                  <span className="block text-sm text-muted-foreground">{EVENT_KIND_LABELS[e.kind]} · {e.startDate && e.endDate ? eventDateRange(e.startDate, e.endDate) : 'No days'} · {e.role === 'creator' ? 'Organizer' : 'Co-host'}</span>
                </span>
                <span className="text-sm text-muted-foreground">{EVENT_STATUS_LABELS[e.status]}{e.spotsLeft !== null ? ` · ${e.spotsLeft} spots left` : ''}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
