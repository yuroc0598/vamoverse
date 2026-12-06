import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { Avatar } from '@/components/avatar'
import { BackLink } from '@/components/back-to-me'
import { THREAD_COPY } from '@/lib/format'
import { adultControls, adultMember, isAdultGroup, viewerIsAdmin } from '@/lib/adult-group-details'
import { cn } from '@/lib/utils'
import { choiceOf, stateOf } from '@/lib/group-notify'
import { orNotFound, requireOnboarded } from '@/server/auth/guards'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { resolveAuth } from '@/server/auth/session'
import { runAs } from '@/server/commands/run'
import { ThreadSettings } from '../info/thread-settings'

export default async function ThreadSettingsPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireOnboarded()
  const run = runAs(actor)
  const { id } = await params
  const [{ thread }, info] = await Promise.all([orNotFound(run('messages.read', { threadId: id })), run('messages.members', { threadId: id })])
  const group = thread.kind !== 'direct' && thread.kind !== 'pair'
  const adultThread = isAdultGroup(thread.kind)
  const coach = !adultThread && Boolean(actor.providerId) && thread.coach
  const owner = group && coach
  const auth = adultThread ? await resolveAuth() : null
  const boundary = auth?.kind === 'web' && auth.via === 'cookie' ? chatBoundaryOf(auth.authSessionKey) : null
  const admin = adultThread && viewerIsAdmin(thread)
  const adult = adultThread
    ? {
        scope: { threadId: thread.id, viewer: actor.userId, boundary },
        controls: adultControls({ admin, canLeave: info.canLeave }),
        members: admin ? info.members.flatMap((m) => { const f = adultMember(m); return f.ref && !m.me ? [{ ref: f.ref, label: m.label }] : [] }) : [],
      }
    : null
  return (
    <div className={cn('mx-auto max-w-2xl space-y-5', owner && 'max-md:space-y-3')}>
      {owner ? (
        <div className="max-md:-mx-4 max-md:flex max-md:min-h-11 max-md:items-center max-md:gap-1.5 max-md:border-b max-md:border-[#e3e3e6] max-md:px-4 md:contents md:space-y-5">
          <Link href={`/messages/${thread.id}`} className="flex h-11 w-11 shrink-0 items-center justify-center text-clay-600 hover:text-clay-700 md:-my-2 md:-ml-1 md:h-auto md:min-h-11 md:w-fit md:justify-start md:gap-0.5 md:pr-3 md:text-sm md:font-medium md:hover:underline">
            <ChevronLeft className="h-6 w-6 md:h-4 md:w-4" aria-hidden />
            <span className="sr-only md:not-sr-only">{thread.title}</span>
          </Link>
          <div className="min-w-0 md:px-1">
            <h1 className="font-bold max-md:text-[17px] max-md:leading-tight md:text-3xl">{THREAD_COPY.settings}</h1>
            <p className="text-muted-foreground max-md:break-words max-md:text-[13px] md:truncate md:text-sm">{thread.title}</p>
          </div>
        </div>
      ) : group ? (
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
        canLeave={info.canLeave} leaveReason={info.leaveReason} canBlock={thread.canBlock} iBlocked={thread.iBlocked} adult={adult} />
    </div>
  )
}
