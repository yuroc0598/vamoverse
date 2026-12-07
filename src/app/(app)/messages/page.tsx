import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { ChatList } from '@/components/chat/chat-list'
import { NewMenu } from '@/components/chat/new-menu'
import { adultGroupsCreationEnabled } from '@/lib/adult-groups-ui'
import { PageTitle } from '@/components/page-title'
import { CHAT_LIST_COPY, ME_TABS_COPY } from '@/lib/format'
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
      {view === 'requests' ? (
        <div className="flex items-center gap-2">
          <Link href="/messages" aria-label={CHAT_LIST_COPY.back} data-log="chat.requestsBack" className="flex h-11 w-9 shrink-0 items-center justify-center text-clay-600 hover:text-clay-700">
            <ChevronLeft className="h-6 w-6" aria-hidden />
          </Link>
          <h1 className="px-1 text-[clamp(1.5rem,3.4vw,2.15rem)] font-[760] leading-[1.12] tracking-[-0.045em]">{CHAT_LIST_COPY.requests}</h1>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <PageTitle className="px-1">{ME_TABS_COPY.chat}</PageTitle>
          <NewMenu groups={adultGroupsCreationEnabled()} />
        </div>
      )}
      <ChatList threads={threads} requests={requests} timeZone={timeZone} view={view === 'requests' ? 'requests' : 'chat'} />
    </div>
  )
}
