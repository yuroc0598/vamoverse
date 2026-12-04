import { ChatList } from '@/components/chat/chat-list'
import { NewMenu } from '@/components/chat/new-menu'
import { ME_TABS_COPY } from '@/lib/format'
import { viewerTimeZone } from '@/lib/viewer-time-zone'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'

export default async function MessagesPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { view } = await searchParams
  const actor = await requireOnboarded()
  const run = runAs(actor)
  const [threads, requests, timeZone] = await Promise.all([run('messages.threads', {}), run('connections.requests', {}), viewerTimeZone()])
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="px-1 text-[clamp(1.5rem,3.4vw,2.15rem)] font-[760] leading-[1.12] tracking-[-0.045em]">{ME_TABS_COPY.chat}</h1>
        <NewMenu />
      </div>
      <ChatList threads={threads} requests={requests} timeZone={timeZone} view={view === 'requests' ? 'requests' : 'chat'} />
    </div>
  )
}
