import { notFound } from 'next/navigation'
import { BackLink } from '@/components/back-to-me'
import { GROUP_NOTIFY_COPY as N, THREAD_COPY } from '@/lib/format'
import { choiceOf, stateOf } from '@/lib/group-notify'
import { orNotFound, requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { NotificationsForm } from './notifications-form'

export default async function NotificationsPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireOnboarded()
  const run = runAs(actor)
  const { id } = await params
  const [{ thread }, info] = await Promise.all([orNotFound(run('messages.read', { threadId: id })), run('messages.members', { threadId: id })])
  if (thread.kind === 'direct' || thread.kind === 'pair') notFound()
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <BackLink href={`/messages/${thread.id}/settings`} label={THREAD_COPY.settings} />
      <h1 className="px-1 text-3xl font-bold">{N.title}</h1>
      <NotificationsForm threadId={thread.id} state={stateOf(info.notifyTier)} choice={choiceOf(info.muteChoice)} />
    </div>
  )
}
