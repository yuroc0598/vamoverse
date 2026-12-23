import { notFound } from 'next/navigation'
import { EpBack } from '@/components/emerald/controls'
import { EmeraldPage } from '@/components/emerald/page'
import { GROUP_NOTIFY_COPY as N, THREAD_COPY } from '@/lib/format'
import { choiceOf, stateOf } from '@/lib/group-notify'
import { orNotFound, requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { listMessages, listThreadMembers } from '@/api/sdk.gen'
import { chatBoundaryOf } from '@/web/boundaries'
import { resolveAuth } from '@/web/session'
import { NotificationsForm } from './notifications-form'

export default async function NotificationsPage({ params }: { params: Promise<{ id: string }> }) {
  await requireOnboarded()
  const { id } = await params
  const auth = await resolveAuth()
  const chatBoundary = auth?.kind === 'web' ? chatBoundaryOf(auth.authSessionKey) : null
  const session = { 'X-Page-Session': chatBoundary }
  const [{ thread }, info] = await Promise.all([orNotFound(ask(listMessages, { path: { threadId: id }, headers: session })), orNotFound(ask(listThreadMembers, { path: { threadId: id }, headers: session }))])
  if (thread.kind === 'direct' || thread.kind === 'pair') notFound()
  return (
    <EmeraldPage title={N.title} size="default" titleSize="default" back={<EpBack href={`/messages/${thread.id}/settings`} label={THREAD_COPY.settings} />}>
      <NotificationsForm threadId={thread.id} state={stateOf(info.notifyTier)} choice={choiceOf(info.muteChoice)} chatBoundary={chatBoundary} />
    </EmeraldPage>
  )
}
