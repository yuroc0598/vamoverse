import { BackLink } from '@/components/back-to-me'
import { ME_TABS_COPY } from '@/lib/format'
import { orNotFound, requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { Conversation } from './conversation'

export default async function ThreadPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ draft?: string }> }) {
  const actor = await requireOnboarded()
  const [{ id }, { draft }] = await Promise.all([params, searchParams])
  const { thread, messages } = await orNotFound(runAs(actor)('messages.read', { threadId: id }))
  return (
    <div className="mx-auto flex h-[calc(100dvh-13rem-env(safe-area-inset-bottom))] max-w-2xl flex-col md:h-[calc(100dvh-8rem)]">
      <div className="mb-3 flex items-center gap-3">
        <BackLink href="/messages" label={ME_TABS_COPY.chat} />
        <h1 className="truncate text-lg font-semibold">{thread.kind === 'offering' ? `👥 ${thread.title}` : thread.title}</h1>
      </div>
      <Conversation threadId={thread.id} initialDraft={draft?.slice(0, 2000) ?? ''} initial={messages.map((m) => ({ ...m, createdAt: new Date(m.createdAt).toISOString() }))} />
    </div>
  )
}
