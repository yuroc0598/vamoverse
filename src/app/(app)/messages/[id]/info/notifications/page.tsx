import { notFound } from 'next/navigation'
import { EpBack } from '@/components/emerald/controls'
import { EmeraldPage } from '@/components/emerald/page'
import { GROUP_NOTIFY_COPY as N, THREAD_COPY } from '@/lib/format'
import { choiceOf, stateOf } from '@/lib/group-notify'
import { orNotFound, requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { NotificationsForm } from './notifications-form'

export default async function NotificationsPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireOnboarded()
  const run = runAs(actor)
  const { id } = await params
  const [{ thread }, info] = await Promise.all([orNotFound(run('messages.read', { threadId: id })), orNotFound(run('messages.members', { threadId: id }))])
  if (thread.kind === 'direct' || thread.kind === 'pair') notFound()
  return (
    <EmeraldPage title={N.title} size="default" titleSize="default" back={<EpBack href={`/messages/${thread.id}/settings`} label={THREAD_COPY.settings} />}>
      <NotificationsForm threadId={thread.id} state={stateOf(info.notifyTier)} choice={choiceOf(info.muteChoice)} />
    </EmeraldPage>
  )
}
