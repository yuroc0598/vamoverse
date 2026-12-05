import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { Avatar } from '@/components/avatar'
import { BackLink } from '@/components/back-to-me'
import { THREAD_COPY } from '@/lib/format'
import { choiceOf, stateOf } from '@/lib/group-notify'
import { orNotFound, requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { ThreadSettings } from '../info/thread-settings'

export default async function ThreadSettingsPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireOnboarded()
  const run = runAs(actor)
  const { id } = await params
  const [{ thread }, info] = await Promise.all([orNotFound(run('messages.read', { threadId: id })), run('messages.members', { threadId: id })])
  const group = thread.kind !== 'direct' && thread.kind !== 'pair'
  const coach = Boolean(actor.providerId) && thread.coach
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      {group ? (
        <>
          <BackLink href={`/messages/${thread.id}`} label={thread.title} />
          <div className="px-1">
            <h1 className="text-3xl font-bold">{THREAD_COPY.settings}</h1>
            <p className="truncate text-sm text-muted-foreground">{thread.title}</p>
          </div>
        </>
      ) : (
        <div className="flex items-center gap-2">
          <Link href={`/messages/${thread.id}`} aria-label={thread.title} data-log="settings.back" className="flex h-11 w-9 shrink-0 items-center justify-center text-clay-600 hover:text-clay-700">
            <ChevronLeft className="h-6 w-6" aria-hidden />
          </Link>
          <Avatar name={thread.peer?.label ?? thread.title} photoUrl={thread.peer?.photoUrl} size={28} />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-lg font-semibold">{THREAD_COPY.settings}</h1>
            <p className="truncate text-xs text-muted-foreground">{thread.title}</p>
          </div>
        </div>
      )}
      <ThreadSettings threadId={thread.id} name={thread.title} group={group} coach={coach} muted={info.muted} notify={stateOf(info.notifyTier)} muteChoice={choiceOf(info.muteChoice)} showName={info.showName} mode={thread.mode}
        canLeave={info.canLeave} leaveReason={info.leaveReason} canBlock={thread.canBlock} iBlocked={thread.iBlocked} />
    </div>
  )
}
