import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { Avatar } from '@/components/avatar'
import { AvatarTap } from '@/components/chat/avatar-tap'
import { EpBack, EpSectionHeading } from '@/components/emerald/controls'
import { EmeraldPage } from '@/components/emerald/page'
import { EP, epButton } from '@/components/emerald/styles'
import { GROUP_DETAILS_COPY as G, THREAD_COPY, THREAD_INFO_COPY as C, threadDetailsLabel } from '@/lib/format'
import { formatDateTime } from '@/lib/time'
import { cn } from '@/lib/utils'
import { choiceOf, stateOf } from '@/lib/group-notify'
import { parentOfLine } from '@/lib/date-chats'
import { viewerTimeZone } from '@/lib/viewer-time-zone'
import { resolveTap, tapPhoto } from '@/lib/photo-tap'
import { orNotFound, requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { getThreadDetails, listMessages, listThreadMembers } from '@/api/sdk.gen'
import { ThreadSettings } from './thread-settings'
import { AdultRename } from './adult-group-controls'
import { chatBoundaryOf } from '@/web/boundaries'
import { resolveAuth } from '@/web/session'
import { adultMember, isAdultGroup, viewerIsAdmin } from '@/lib/adult-group-details'
import { ADULT_GROUP_COPY as AG } from '@/lib/format'

type Announcement = { id: string; text: string; sentAt: Date | string; pinned: boolean; author: { label: string; photoUrl: string | null }; jump: { messageId: string } | null }

export function adminsFirst<T>(members: T[], isAdmin: (m: T) => boolean): T[] {
  return [...members].sort((a, b) => Number(isAdmin(b)) - Number(isAdmin(a)))
}

export function classMembersHeading(juniors: boolean, familyCount: number, playerCount: number, coachFirst: string): string {
  if (juniors) return (familyCount === 1 ? C.familyHeadOne : C.familyHead).replace('{n}', String(familyCount)).replace('{coach}', coachFirst)
  return (playerCount === 1 ? C.playersHeadOne : C.playersHead).replace('{n}', String(playerCount)).replace('{coach}', coachFirst)
}

function GroupAnnouncement({ threadId, item, zone }: { threadId: string; item: Announcement; zone: string }) {
  const inner = (
    <>
      <Avatar name={item.author.label} photoUrl={item.author.photoUrl} size={40} />
      <span className="min-w-0 flex-1">
        <span className={cn('block break-words text-sm font-semibold', EP.text.title)}>{item.text}</span>
        <span className={cn('block text-xs', EP.text.secondary)}>{formatDateTime(item.sentAt, zone)}{item.pinned ? ` · ${G.pinned}` : ''}</span>
      </span>
      {item.jump && <ChevronRight className={cn('h-4 w-4 shrink-0', EP.text.title)} aria-hidden />}
    </>
  )
  const cls = cn(EP.row, 'flex min-h-[68px] items-center gap-3 px-1 py-3')
  return (
    <li>
      {item.jump
        ? <Link href={`/messages/${threadId}?around=${encodeURIComponent(item.jump.messageId)}`} data-log="chatInfo.announcementJump" className={cls}>{inner}</Link>
        : <div className={cls}>{inner}</div>}
    </li>
  )
}

export default async function ThreadInfoPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireOnboarded()
  const { id } = await params
  const auth = await resolveAuth()
  const boundary = auth?.kind === 'web' ? chatBoundaryOf(auth.authSessionKey) : null
  const session = { 'X-Page-Session': boundary }
  const [{ thread }, info] = await Promise.all([orNotFound(ask(listMessages, { path: { threadId: id }, headers: session })), orNotFound(ask(listThreadMembers, { path: { threadId: id }, headers: session }))])
  const group = thread.kind !== 'direct' && thread.kind !== 'pair'
  const adultThread = isAdultGroup(thread.kind)
  const details = group && !adultThread ? await ask(getThreadDetails, { path: { threadId: id }, headers: session }).catch(() => null) : null
  const adminScope = adultThread ? { threadId: thread.id, viewer: actor.userId, boundary: auth?.kind === 'web' && auth.via === 'cookie' ? chatBoundaryOf(auth.authSessionKey) : null } : null
  const viewerAdmin = adultThread && viewerIsAdmin(thread)
  const zone = await viewerTimeZone()
  const coach = !adultThread && Boolean(actor.providerId) && thread.coach
  const back = encodeURIComponent(`/messages/${thread.id}/info`)
  const coachMember = info.members.find((m) => m.coach) ?? null
  const playerCount = thread.players ?? info.members.filter((m) => !m.coach).length
  const membersLabel = (thread.offeringId || thread.eventId) && coachMember
    ? classMembersHeading((details as { juniors?: boolean } | null)?.juniors ?? false, (details as { familyCount?: number } | null)?.familyCount ?? 0, playerCount, coachMember.label.split(' ')[0] ?? coachMember.label)
    : C.members.replace('{n}', String(info.members.length))
  const memberLabel = (m: (typeof info.members)[number]) => `${m.label}${m.me ? ` · ${C.you}` : m.coach ? ` · ${C.coach}` : ''}${adultThread && adultMember(m).admin ? ` · ${AG.admin}` : ''}`
  const memberKey = (m: (typeof info.members)[number]) => adultThread ? adultMember(m).ref ?? `${m.label}:${m.username ?? ''}` : `${m.label}:${m.username ?? ''}`

  if (group) {
    const fact = (label: string, value: React.ReactNode, wrap = false) => (
      <div className="flex justify-between gap-3"><dt className={cn('shrink-0', EP.text.secondary)}>{label}</dt><dd className={cn('min-w-0 break-words text-right', wrap && 'whitespace-pre-wrap', EP.text.title)}>{value}</dd></div>
    )
    return (
      <EmeraldPage
        title={<><span className="block">{threadDetailsLabel(thread.eventId)}</span><span className={cn('block truncate text-[13px] font-normal leading-tight tracking-normal', EP.text.secondary)}>{thread.title}</span></>}
        size="default"
        titleSize="default"
        back={<EpBack href={`/messages/${thread.id}`} label={`Back to ${thread.title}`} />}
        controls={thread.subtitle ? <p className={cn('-mt-2.5 truncate text-sm', EP.text.secondary)}>{thread.subtitle}</p> : undefined}
      >
        <div>
          {viewerAdmin && adminScope && <div className="pb-2"><AdultRename key={`${adminScope.threadId}:${adminScope.viewer}:${adminScope.boundary ?? ''}`} scope={adminScope} title={thread.title} /></div>}
          {details && (
            <>
              <dl className="space-y-2 px-3.5 pb-1 text-sm">
                {details.time && fact(G.time, details.time)}
                {details.place && fact(G.place, <>{details.place.name}{details.place.note && <span className={cn('block text-xs', EP.text.secondary)}>{details.place.note}</span>}</>)}
                {details.plan && fact(G.plan, details.plan, true)}
                {fact(G.description, details.description ?? G.noDescription, true)}
              </dl>
              <section aria-label={G.announcements}>
                <div className="mt-3 flex items-center justify-between gap-2">
                  <EpSectionHeading className="py-0">{G.announcements}</EpSectionHeading>
                  {details.can.announce && (
                    <Link href={`/messages/${thread.id}/info/announce`} data-log="chatInfo.announce" className={epButton({ surface: 'sheet', variant: 'primary' })}>{G.announce}</Link>
                  )}
                </div>
                {details.announcements.items.length ? (
                  <ul className="mt-1">
                    {details.announcements.items.map((a) => <GroupAnnouncement key={a.id} threadId={thread.id} item={a} zone={zone} />)}
                  </ul>
                ) : <p className={cn('p-3 text-sm', EP.pendingBlock, EP.text.secondary)}>{G.noAnnouncements}</p>}
              </section>
            </>
          )}
          <section aria-label={membersLabel}>
            <EpSectionHeading>{membersLabel}</EpSectionHeading>
            <ul>
              {(adultThread ? adminsFirst(info.members, (m) => adultMember(m).admin) : info.members).map((m) => {
                const self = coach && m.players?.length === 1 && m.players[0].name === m.label ? m.players[0] : null
                const kids = coach && !self ? m.players ?? [] : []
                const tap = resolveTap({ shownAs: m.shownAs, profile: m.profile, mine: m.me, name: m.label, from: `/messages/${thread.id}/info` })
                const kin = parentOfLine(((m as unknown as { parentOf?: { playerId: string; name: string }[] }).parentOf ?? []).map((p) => p.name))
                const text = (
                  <span className="min-w-0 flex-1">
                    <span className={cn('block break-words text-sm font-semibold', EP.text.title)}>{memberLabel(m)}</span>
                    {kin && <span className={cn('block break-words text-xs', EP.text.secondary)}>{kin}</span>}
                    {m.username && <span className={cn('block break-words text-xs', EP.text.secondary)}>@{m.username}</span>}
                  </span>
                )
                return (
                  <li key={memberKey(m)} className={cn(EP.row, 'px-1 py-3')}>
                    <div className="flex min-h-11 items-center gap-2">
                      {m.me ? (
                        <Link href={`/me?from=${back}`} className="flex min-h-11 min-w-0 flex-1 items-center gap-2" data-log="chatInfo.me">
                          <AvatarTap action={tap} name={m.label} photoUrl={tapPhoto(m.shownAs, m.photoUrl)} size={40} />
                          {text}<ChevronRight className={cn('h-4 w-4 shrink-0', EP.text.secondary)} aria-hidden />
                        </Link>
                      ) : (<>
                      <AvatarTap action={tap} name={m.label} photoUrl={tapPhoto(m.shownAs, m.photoUrl)} size={40} />
                      {self
                        ? <Link href={`/people/${self.playerId}?from=${back}`} className="flex min-h-11 min-w-0 flex-1 items-center gap-3" data-log="chatInfo.person">{text}<ChevronRight className={cn('h-4 w-4 shrink-0', EP.text.secondary)} aria-hidden /></Link>
                        : <div className="flex min-h-11 min-w-0 flex-1 items-center">{text}</div>}
                      </>)}
                    </div>
                    {kids.length > 0 && (
                      <ul className="mt-1 space-y-1 pl-12">
                        {kids.map((p) => (
                          <li key={p.playerId}>
                            <Link href={`/people/${p.playerId}?from=${back}`} className={cn('flex min-h-11 items-center justify-between gap-2 rounded-lg px-2 text-sm font-semibold hover:bg-emerald-pearl-pearl-white', EP.text.title)} data-log="chatInfo.person">
                              {p.name}<ChevronRight className={cn('h-4 w-4', EP.text.secondary)} aria-hidden />
                            </Link>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                )
              })}
            </ul>
          </section>
          <ThreadSettings threadId={thread.id} name={thread.title} group={group} coach={coach} muted={info.muted} notify={stateOf(info.notifyTier)} muteChoice={choiceOf(info.muteChoice)} showName={info.showName} mode={thread.mode} pinned={thread.pinned}
            canBlock={thread.canBlock} iBlocked={thread.iBlocked} details boundary={boundary} />
        </div>
      </EmeraldPage>
    )
  }

  return (
    <EmeraldPage title={THREAD_COPY.settings} size="default" titleSize="default" back={<EpBack href={`/messages/${thread.id}`} label={thread.title} />}>
      <div className="flex items-center gap-3 px-1">
        <Avatar name={thread.title} photoUrl={thread.peer?.photoUrl ?? null} size={40} shape="round" />
        <span className="min-w-0 flex-1 truncate text-[17px] font-semibold">{thread.title}</span>
      </div>
      <ThreadSettings threadId={thread.id} name={thread.title} group={group} coach={coach} muted={info.muted} notify={stateOf(info.notifyTier)} muteChoice={choiceOf(info.muteChoice)} showName={info.showName} mode={thread.mode} pinned={thread.pinned}
        canBlock={thread.canBlock} iBlocked={thread.iBlocked} boundary={boundary} />
    </EmeraldPage>
  )
}
