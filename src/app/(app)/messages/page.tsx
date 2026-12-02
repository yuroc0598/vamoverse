import Link from 'next/link'
import { ChatList } from '@/components/chat/chat-list'
import { buttonVariants } from '@/components/ui/button'
import { CHAT_LIST_COPY, INVITE_PAGE_COPY, ME_TABS_COPY } from '@/lib/format'
import { cn } from '@/lib/utils'
import { viewerTimeZone } from '@/lib/viewer-time-zone'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'

export default async function MessagesPage() {
  const actor = await requireOnboarded()
  const run = runAs(actor)
  const [threads, requests, timeZone] = await Promise.all([run('messages.threads', {}), run('connections.requests', {}), viewerTimeZone()])
  const headerButton = cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'flex h-11 px-3 text-clay-600')
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="px-1 text-3xl font-bold">{ME_TABS_COPY.chat}</h1>
        <div className="flex items-center gap-1">
          {actor.providerId && <Link href="/invite" className={headerButton} data-log="chat.invite">{INVITE_PAGE_COPY.title}</Link>}
          <Link href="/messages/new" className={headerButton} data-log="chat.new">{CHAT_LIST_COPY.new}</Link>
        </div>
      </div>
      <ChatList threads={threads} requests={requests} timeZone={timeZone} />
    </div>
  )
}
