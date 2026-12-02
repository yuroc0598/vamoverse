import Link from 'next/link'
import { EmptyState, Section } from '@/components/page'
import { StartThreadButton } from '@/components/start-thread-button'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { INVITE_PAGE_COPY, ME_TABS_COPY } from '@/lib/format'
import { formatDateTime } from '@/lib/time'
import { viewerTimeZone } from '@/lib/viewer-time-zone'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'

export default async function MessagesPage() {
  const actor = await requireOnboarded()
  const run = runAs(actor)
  const [threads, coaches, offerings, timeZone] = await Promise.all([
    run('messages.threads', {}), run('coaches.mine', {}), actor.providerId ? run('offerings.list', {}) : Promise.resolve([]), viewerTimeZone(),
  ])
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">{ME_TABS_COPY.chat}</h1>
        {actor.providerId && <Link href="/invite" className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'flex h-11 px-4')} data-log="chat.invite">{INVITE_PAGE_COPY.title}</Link>}
      </div>
      {threads.length === 0 ? <EmptyState title="No conversations yet" /> : (
        <ul className="divide-y rounded-2xl border bg-white">
          {threads.map((t) => (
            <li key={t.id}>
              <Link href={`/messages/${t.id}`} className="flex items-start justify-between gap-3 p-4 hover:bg-gray-50">
                <div className="min-w-0">
                  <div className={`truncate ${t.unread ? 'font-bold' : 'font-medium'}`}>{t.kind === 'offering' ? `👥 ${t.title}` : t.title}</div>
                  <div className="truncate text-sm text-muted-foreground">{t.lastMessage ?? 'No messages yet'}</div>
                </div>
                <div className="shrink-0 text-right text-xs text-muted-foreground">
                  {t.lastMessageAt && formatDateTime(t.lastMessageAt, timeZone)}
                  {t.unread > 0 && <span className="ml-2 rounded-full bg-clay-500 px-2 py-0.5 text-white">{t.unread}</span>}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {offerings.length > 0 && (
        <Section title="Message a whole series">
          <div className="flex flex-wrap gap-2">{offerings.map((o) => <StartThreadButton key={o.id} target={{ offeringId: o.id }} label={o.label} />)}</div>
        </Section>
      )}
      {coaches.length > 0 && (
        <Section title="Message a coach">
          <div className="flex flex-wrap gap-2">{coaches.map((c) => <StartThreadButton key={c.providerId} target={{ providerId: c.providerId }} label={c.name} />)}</div>
        </Section>
      )}
    </div>
  )
}
