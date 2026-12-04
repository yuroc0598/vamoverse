import { notFound } from 'next/navigation'
import { BackLink } from '@/components/back-to-me'
import { THREAD_COPY } from '@/lib/format'
import { choiceOf, stateOf } from '@/lib/group-notify'
import { orNotFound, requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { ThreadSettings } from '../info/thread-settings'

export default async function GroupSettingsPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireOnboarded()
  const run = runAs(actor)
  const { id } = await params
  const [{ thread }, info] = await Promise.all([orNotFound(run('messages.read', { threadId: id })), run('messages.members', { threadId: id })])
  if (thread.kind === 'direct' || thread.kind === 'pair') notFound()
  const coach = Boolean(actor.providerId) && thread.coach
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <BackLink href={`/messages/${thread.id}`} label={thread.title} />
      <div className="px-1">
        <h1 className="text-3xl font-bold">{THREAD_COPY.settings}</h1>
        <p className="truncate text-sm text-muted-foreground">{thread.title}</p>
      </div>
      <ThreadSettings threadId={thread.id} name={thread.title} group coach={coach} muted={info.muted} notify={stateOf(info.notifyTier)} muteChoice={choiceOf(info.muteChoice)} showName={info.showName} mode={thread.mode}
        canLeave={info.canLeave} leaveReason={info.leaveReason} canBlock={thread.canBlock} iBlocked={thread.iBlocked} />
    </div>
  )
}
