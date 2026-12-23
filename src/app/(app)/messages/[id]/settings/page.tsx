import { Avatar } from '@/components/avatar'
import { EpBack } from '@/components/emerald/controls'
import { EmeraldPage } from '@/components/emerald/page'
import { EP } from '@/components/emerald/styles'
import { THREAD_COPY } from '@/lib/format'
import { adultControls, adultMember, isAdultGroup, viewerIsAdmin } from '@/lib/adult-group-details'
import { cn } from '@/lib/utils'
import { choiceOf, stateOf } from '@/lib/group-notify'
import { orNotFound, requireOnboarded } from '@/web/guards'
import { chatBoundaryOf } from '@/web/boundaries'
import { resolveAuth } from '@/web/session'
import { ask } from '@/web/ask'
import { listMessages, listThreadMembers } from '@/api/sdk.gen'
import { ThreadSettings } from '../info/thread-settings'

export default async function ThreadSettingsPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireOnboarded()
  const { id } = await params
  const auth = await resolveAuth()
  const boundary = auth?.kind === 'web' ? chatBoundaryOf(auth.authSessionKey) : null
  const session = { 'X-Page-Session': boundary }
  const [{ thread }, info] = await Promise.all([orNotFound(ask(listMessages, { path: { threadId: id }, headers: session })), orNotFound(ask(listThreadMembers, { path: { threadId: id }, headers: session }))])
  const group = thread.kind !== 'direct' && thread.kind !== 'pair'
  const adultThread = isAdultGroup(thread.kind)
  const coach = !adultThread && Boolean(actor.providerId) && thread.coach
  const admin = adultThread && viewerIsAdmin(thread)
  const adult = adultThread
    ? {
        scope: { threadId: thread.id, viewer: actor.userId, boundary },
        controls: adultControls({ admin, canLeave: info.canLeave }),
        members: admin ? info.members.flatMap((m) => { const f = adultMember(m); return f.ref && !m.me ? [{ ref: f.ref, label: m.label }] : [] }) : [],
      }
    : null
  const direct = !group
  const title = (
    <>
      <span className="block">{THREAD_COPY.settings}</span>
      <span className={cn('block truncate text-[13px] font-normal leading-tight tracking-normal', EP.text.onGreenSub)}>{thread.title}</span>
    </>
  )
  return (
    <EmeraldPage title={direct ? (
      <span className="flex min-w-0 items-center gap-2">
        <Avatar name={thread.peer?.label ?? thread.title} photoUrl={thread.peer?.photoUrl} size={28} />
        <span className="min-w-0 flex-1">{title}</span>
      </span>
    ) : title} size="default" titleSize="default"
      back={<EpBack href={`/messages/${thread.id}`} label={thread.title} data-log={direct ? 'settings.back' : undefined} />}>
      <ThreadSettings threadId={thread.id} name={thread.title} group={group} coach={coach} muted={info.muted} notify={stateOf(info.notifyTier)} muteChoice={choiceOf(info.muteChoice)} showName={info.showName} mode={thread.mode} pinned={thread.pinned}
        canLeave={info.canLeave} leaveReason={info.leaveReason} canBlock={thread.canBlock} iBlocked={thread.iBlocked} canReport={info.canReportGroup} adult={adult} boundary={boundary} />
    </EmeraldPage>
  )
}
