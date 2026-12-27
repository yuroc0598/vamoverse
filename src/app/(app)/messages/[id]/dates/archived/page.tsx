import { EpBack } from '@/components/emerald/controls'
import { EmeraldPage } from '@/components/emerald/page'
import { EP } from '@/components/emerald/styles'
import { ArchivedDateList } from '@/components/chat/archived-date-list'
import { cn } from '@/lib/utils'
import { orNotFound, requireOnboarded } from '@/web/guards'
import { chatBoundaryOf } from '@/web/boundaries'
import { resolveAuth } from '@/web/session'
import { ask } from '@/web/ask'
import { listMessages } from '@/api/sdk.gen'
import { listThreadDatesFull } from '@/lib/chat-actions'

export default async function ArchivedDatesPage({ params }: { params: Promise<{ id: string }> }) {
  await requireOnboarded()
  const { id } = await params
  const auth = await resolveAuth()
  const boundary = auth?.kind === 'web' ? chatBoundaryOf(auth.authSessionKey) : null
  const session = { 'X-Page-Session': boundary }
  const [{ thread }, dates] = await Promise.all([
    orNotFound(ask(listMessages, { path: { threadId: id }, query: { limit: 1 }, headers: session })),
    ask(listThreadDatesFull, { path: { threadId: id }, query: { archived: true }, headers: session }).catch(() => null),
  ])
  return (
    <EmeraldPage title={<><span className="block">Archived chats</span><span className={cn('block truncate text-[13px] font-normal leading-tight tracking-normal', EP.text.secondary)}>{thread.title}</span></>} size="default" titleSize="default"
      back={<EpBack href={`/messages/${thread.id}`} label={thread.title} />}>
      <ArchivedDateList dates={dates?.dates ?? []} />
    </EmeraldPage>
  )
}
