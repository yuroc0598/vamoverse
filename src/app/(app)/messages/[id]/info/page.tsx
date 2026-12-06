import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { Avatar } from '@/components/avatar'
import { AvatarTap } from '@/components/chat/avatar-tap'
import { BackLink } from '@/components/back-to-me'
import { OWNER_ANNOUNCE, OWNER_BACK, OWNER_ROW, OWNER_BACK_ICON, OWNER_BACK_LABEL, OWNER_HEAD, OWNER_SUBTITLE, OWNER_TILE, OWNER_TITLE, PLAIN_ANNOUNCE } from '@/lib/details-look'
import { ChevronLeft } from 'lucide-react'
import { AnnouncementRow } from '@/components/chat/announcement-row'
import { InviteToButton } from '@/components/chat/invite-to'
import { buttonVariants } from '@/components/ui/button'
import { CHAT_LABELS, GROUP_DETAILS_COPY as G, THREAD_INFO_COPY as C } from '@/lib/format'
import { cn } from '@/lib/utils'
import { inviteTargets } from '@/server/chat-targets'
import type { ProviderActor } from '@/server/commands/define'
import { choiceOf, stateOf } from '@/lib/group-notify'
import { viewerTimeZone } from '@/lib/viewer-time-zone'
import { resolveTap, tapPhoto } from '@/lib/photo-tap'
import { orNotFound, requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { ThreadSettings } from './thread-settings'
import { AdultRename } from './adult-group-controls'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { resolveAuth } from '@/server/auth/session'
import { adultMember, isAdultGroup, viewerIsAdmin } from '@/lib/adult-group-details'
import { ADULT_GROUP_COPY as AG } from '@/lib/format'

export default async function ThreadInfoPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireOnboarded()
  const run = runAs(actor)
  const { id } = await params
  const [{ thread }, info] = await Promise.all([orNotFound(run('messages.read', { threadId: id })), run('messages.members', { threadId: id })])
  const group = thread.kind !== 'direct' && thread.kind !== 'pair'
  const adultThread = isAdultGroup(thread.kind)
  const details = group && !adultThread ? await run('messages.groupDetails', { threadId: id }).catch(() => null) : null
  const auth = adultThread ? await resolveAuth() : null
  const adminScope = adultThread ? { threadId: thread.id, viewer: actor.userId, boundary: auth?.kind === 'web' && auth.via === 'cookie' ? chatBoundaryOf(auth.authSessionKey) : null } : null
  const viewerAdmin = adultThread && viewerIsAdmin(thread)
  const zone = await viewerTimeZone()
  const coach = !adultThread && Boolean(actor.providerId) && thread.coach
  const back = encodeURIComponent(`/messages/${thread.id}/info`)
  const coachTools = !group && thread.bookThemIn && actor.providerId
  const ownerLook = group && coach
  const [book, targets] = coachTools
    ? await Promise.all([run('messages.bookDraft', { threadId: id }), inviteTargets(actor as ProviderActor)])
    : [null, []]
  const bookHref = book && book.players[0]
    ? `/offerings/new?${new URLSearchParams({ for: book.players[0].playerId, ...(book.date ? { date: book.date } : {}), ...(book.startTime ? { time: book.startTime } : {}) })}`
    : null
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      {ownerLook ? (
        <div className={OWNER_ROW}>
          <Link href={`/messages/${thread.id}`} className={OWNER_BACK}>
            <ChevronLeft className={OWNER_BACK_ICON} aria-hidden /> <span className={OWNER_BACK_LABEL}>{thread.title}</span>
          </Link>
          <div className={OWNER_HEAD}>
            <span className={OWNER_TILE}><Avatar name={thread.title} size={56} /></span>
            <div className="min-w-0">
              <h1 className={OWNER_TITLE}>{thread.title}</h1>
              {thread.subtitle && <p className={OWNER_SUBTITLE}>{thread.subtitle}</p>}
            </div>
          </div>
        </div>
      ) : (
        <>
          <BackLink href={`/messages/${thread.id}`} label={thread.title} />
          <div className="flex items-center gap-3 px-1">
            <Avatar name={thread.title} size={56} />
            <div className="min-w-0">
              <h1 className="truncate text-2xl font-bold">{thread.title}</h1>
              {thread.subtitle && <p className="text-sm text-muted-foreground">{thread.subtitle}</p>}
            </div>
          </div>
          {viewerAdmin && adminScope && <div className="px-1"><AdultRename key={`${adminScope.threadId}:${adminScope.viewer}:${adminScope.boundary ?? ''}`} scope={adminScope} title={thread.title} /></div>}
        </>
      )}
      {(bookHref || coachTools) && (
        <div className="flex flex-wrap items-center gap-2 px-1">
          {bookHref && <Link href={bookHref} className={cn(buttonVariants({ size: 'sm' }), 'flex')} data-log="chat.book">{CHAT_LABELS.bookThemIn}</Link>}
          {coachTools && <InviteToButton playerIds={thread.people.map((p) => p.playerId)} targets={targets} />}
        </div>
      )}
      {details && (
        <>
          <dl className="space-y-2 rounded-2xl border bg-white p-4 text-sm">
            {details.time && <div className="flex gap-3"><dt className="w-24 shrink-0 text-muted-foreground">{G.time}</dt><dd className="min-w-0 break-words">{details.time}</dd></div>}
            {details.place && <div className="flex gap-3"><dt className="w-24 shrink-0 text-muted-foreground">{G.place}</dt><dd className="min-w-0 break-words">{details.place.name}{details.place.note && <span className="block text-xs text-muted-foreground">{details.place.note}</span>}</dd></div>}
            {details.plan && <div className="flex gap-3"><dt className="w-24 shrink-0 text-muted-foreground">{G.plan}</dt><dd className="min-w-0 whitespace-pre-wrap break-words">{details.plan}</dd></div>}
            <div className="flex gap-3"><dt className="w-24 shrink-0 text-muted-foreground">{G.description}</dt><dd className="min-w-0 whitespace-pre-wrap break-words">{details.description ?? G.noDescription}</dd></div>
          </dl>
          <section aria-label={G.announcements}>
            <div className="mb-2 flex items-center justify-between gap-2 px-1">
              <h2 className="text-sm font-semibold text-muted-foreground">{G.announcements}</h2>
              {details.can.announce && (
                <Link href={`/messages/${thread.id}/info/announce`} data-log="chatInfo.announce"
                  className={ownerLook ? OWNER_ANNOUNCE : PLAIN_ANNOUNCE}>{G.announce}</Link>
              )}
            </div>
            {details.announcements.items.length ? (
              <ul className="divide-y overflow-hidden rounded-2xl border bg-white">
                {details.announcements.items.map((a) => <AnnouncementRow key={a.id} threadId={thread.id} item={a} zone={zone} />)}
              </ul>
            ) : <p className="rounded-2xl border border-dashed bg-white p-4 text-sm text-muted-foreground">{G.noAnnouncements}</p>}
          </section>
        </>
      )}
      <section aria-label={C.members.replace('{n}', String(info.members.length))}>
        <h2 className="mb-2 px-1 text-sm font-semibold text-muted-foreground">{C.members.replace('{n}', String(info.members.length))}</h2>
        <ul className="divide-y overflow-hidden rounded-2xl border bg-white">
          {info.members.map((m) => {
            const self = coach && m.players?.length === 1 && m.players[0].name === m.label ? m.players[0] : null
            const kids = coach && !self ? m.players ?? [] : []
            const head = (
              <>
                <Avatar name={m.label} photoUrl={m.photoUrl} size={40} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{m.label}{m.me ? ` · ${C.you}` : m.coach ? ` · ${C.coach}` : ''}{adultThread && adultMember(m).admin ? ` · ${AG.admin}` : ''}</span>
                  {m.username && <span className="block truncate text-xs text-muted-foreground">@{m.username}</span>}
                </span>
              </>
            )
            const text = (
              <span className="min-w-0 flex-1">
                <span className="block break-words text-sm font-medium">{m.label}{m.me ? ` · ${C.you}` : m.coach ? ` · ${C.coach}` : ''}{adultThread && adultMember(m).admin ? ` · ${AG.admin}` : ''}</span>
                {m.username && <span className="block break-words text-xs text-muted-foreground">@{m.username}</span>}
              </span>
            )
            const tap = resolveTap({ shownAs: m.shownAs, profile: m.profile, mine: m.me, name: m.label, from: `/messages/${thread.id}/info` })
            return (
              <li key={adultThread ? adultMember(m).ref ?? `${m.label}:${m.username ?? ''}` : `${m.label}:${m.username ?? ''}`} className="px-4 py-2">
                {group ? (
                  <div className="flex min-h-11 items-center gap-2">
                    <AvatarTap action={tap} name={m.label} photoUrl={tapPhoto(m.shownAs, m.photoUrl)} size={40} />
                    {self
                      ? <Link href={`/people/${self.playerId}?from=${back}`} className="flex min-h-11 min-w-0 flex-1 items-center gap-3" data-log="chatInfo.person">{text}<ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden /></Link>
                      : <div className="flex min-h-11 min-w-0 flex-1 items-center">{text}</div>}
                  </div>
                ) : self
                  ? <Link href={`/people/${self.playerId}?from=${back}`} className="flex min-h-11 items-center gap-3" data-log="chatInfo.person">{head}<ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden /></Link>
                  : <div className="flex min-h-11 items-center gap-3">{head}</div>}
                {kids.length > 0 && (
                  <ul className="mt-1 space-y-1 pl-12">
                    {kids.map((p) => (
                      <li key={p.playerId}>
                        <Link href={`/people/${p.playerId}?from=${back}`} className="flex min-h-11 items-center justify-between gap-2 rounded-lg px-2 text-sm hover:bg-gray-50" data-log="chatInfo.person">
                          {p.name}<ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden />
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
      {!group && (
        <ThreadSettings threadId={thread.id} name={thread.title} group={group} coach={coach} muted={info.muted} notify={stateOf(info.notifyTier)} muteChoice={choiceOf(info.muteChoice)} showName={info.showName} mode={thread.mode}
          canLeave={info.canLeave} leaveReason={info.leaveReason} canBlock={thread.canBlock} iBlocked={thread.iBlocked} />
      )}
    </div>
  )
}
