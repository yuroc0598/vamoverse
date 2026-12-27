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
import { listThreadDatesFull, type ThreadDateFull } from '@/lib/chat-actions'
import { threadDateLabel, threadDateTimeRange } from '@/lib/thread-dates'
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
  let chatMode: { chat: 'one' | 'dates'; archiveAfterWeeks: 0 | 1 | 2 | 4 | 8 | null; offeringId: string } | null = null
  let archivedCount = 0
  let selfDate: ThreadDateFull | null = null
  if (group && thread.offeringId) {
    const [def, arch] = await Promise.all([
      ask(listThreadDatesFull, { path: { threadId: id }, headers: session }).catch(() => null),
      ask(listThreadDatesFull, { path: { threadId: id }, query: { archived: true }, headers: session }).catch(() => null),
    ])
    if (def?.chat) chatMode = { chat: def.chat, archiveAfterWeeks: def.archiveAfterWeeks ?? null, offeringId: thread.offeringId }
    archivedCount = arch?.dates.length ?? 0
    selfDate = (def?.dates ?? []).find((d) => d.threadId === thread.id) ?? null
  }
  const selfLabel = selfDate ? threadDateLabel(selfDate.date) : null
  const selfRange = selfDate ? threadDateTimeRange(selfDate.startsAt, selfDate.endsAt, selfDate.timezone) : null
  const bareTitle = thread.title.split(' · ')[0]
  const sub = selfDate && selfLabel
    ? `${bareTitle} · ${selfLabel}${selfRange ? ` · ${selfRange}` : ''}`
    : thread.offeringId && group
      ? `${thread.title} · General chat`
      : thread.title
  const title = (
    <>
      <span className="block">{THREAD_COPY.settings}</span>
      <span className={cn('block truncate text-[13px] font-normal leading-tight tracking-normal', EP.text.secondary)}>{sub}</span>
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
        canBlock={thread.canBlock} iBlocked={thread.iBlocked} canReport={info.canReportGroup} adult={adult} boundary={boundary}
        chatMode={chatMode} archivedCount={archivedCount} series={Boolean(thread.offeringId)} membersEditable={group && coach && Boolean(thread.offeringId || thread.eventId)} />
    </EmeraldPage>
  )
}
