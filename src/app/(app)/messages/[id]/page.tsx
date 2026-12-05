import Link from 'next/link'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { AvatarTap } from '@/components/chat/avatar-tap'
import { InviteToButton } from '@/components/chat/invite-to'
import { ThreadMenu } from '@/components/chat/thread-menu'
import { buttonVariants } from '@/components/ui/button'
import { CHAT_LABELS, ME_TABS_COPY } from '@/lib/format'
import { resolveTap, tapPhoto } from '@/lib/photo-tap'
import { cn } from '@/lib/utils'
import { orNotFound, requireOnboarded } from '@/server/auth/guards'
import { inviteTargets } from '@/server/chat-targets'
import type { ProviderActor } from '@/server/commands/define'
import { runAs } from '@/server/commands/run'
import { PinBar } from '@/components/chat/pin-bar'
import { PinsProvider } from '@/components/chat/pins-context'
import { ThreadSurface } from '@/components/chat/thread-surface'
import { viewerTimeZone } from '@/lib/viewer-time-zone'
import type { PinPage } from '@/lib/group-pins'
import { projectedSpans } from '@/lib/mentions'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { resolveAuth } from '@/server/auth/session'
import { Conversation } from './conversation'
import { HitUnavailable } from './hit-unavailable'

export default async function ThreadPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ draft?: string; around?: string; hit?: string }> }) {
  const actor = await requireOnboarded()
  const auth = await resolveAuth()
  const chatBoundary = auth?.kind === 'web' ? chatBoundaryOf(auth.authSessionKey) : null
  const run = runAs(actor)
  const [{ id }, { draft, around, hit }] = await Promise.all([params, searchParams])
  const jumped = hit
    ? await run('messages.openSearchHit', { threadId: id, messageId: hit }).catch(() => null)
    : around ? await run('messages.readAround', { threadId: id, messageId: around }).catch(() => null) : null
  if (hit && !jumped) return <HitUnavailable threadId={id} />
  const { thread, messages } = jumped ? { thread: jumped.thread, messages: jumped.messages } : await orNotFound(run('messages.read', { threadId: id }))
  const group = thread.kind !== 'direct' && thread.kind !== 'pair'
  const details = group && !hit ? await run('messages.groupDetails', { threadId: id }).catch(() => null) : null
  const pinPage: PinPage | null = details ? { items: details.pins.items.map((p) => ({ ...p, sentAt: new Date(p.sentAt).toISOString() })) as PinPage['items'], next: details.pins.next } : null
  const zone = await viewerTimeZone()
  const coachTools = thread.bookThemIn && actor.providerId
  const [book, targets] = coachTools
    ? await Promise.all([run('messages.bookDraft', { threadId: id }), inviteTargets(actor as ProviderActor)])
    : [null, []]
  const bookHref = book && book.players[0]
    ? `/offerings/new?${new URLSearchParams({ for: book.players[0].playerId, ...(book.date ? { date: book.date } : {}), ...(book.startTime ? { time: book.startTime } : {}) })}`
    : null
  const coachName = thread.replyPrivately ? messages.find((m) => m.fromCoach)?.senderName ?? thread.title : null
  const directTap = resolveTap({ shownAs: thread.peer?.shownAs, profile: thread.blocked ? null : thread.peer?.profile, name: thread.peer?.label ?? thread.title, from: `/messages/${thread.id}` })
  const header = (
    <>
      {group ? (
        <div className="mb-3 flex items-center gap-2">
          <Link href="/messages" aria-label={ME_TABS_COPY.chat} data-log="thread.back" className="flex h-11 w-9 shrink-0 items-center justify-center text-clay-600 hover:text-clay-700">
            <ChevronLeft className="h-6 w-6" aria-hidden />
          </Link>
          <div className="min-w-0 flex-1">
            <h1 className="text-[clamp(1.12rem,2.3vw,1.5rem)] font-[760] leading-tight tracking-[-0.02em] [overflow-wrap:anywhere]">{thread.title}</h1>
            {thread.subtitle && <p className="truncate text-xs text-muted-foreground">{thread.subtitle}</p>}
          </div>
          {coachTools && <InviteToButton playerIds={thread.people.map((p) => p.playerId)} targets={targets} />}
          <ThreadMenu searchHref={`/messages/${thread.id}/search`} detailsHref={`/messages/${thread.id}/info`} settingsHref={`/messages/${thread.id}/settings`} />
        </div>
      ) : (
        <div className="mb-3 flex items-center gap-2">
          <Link href="/messages" aria-label={ME_TABS_COPY.chat} data-log="thread.back" className="flex h-11 w-9 shrink-0 items-center justify-center text-clay-600 hover:text-clay-700">
            <ChevronLeft className="h-6 w-6" aria-hidden />
          </Link>
          <AvatarTap action={directTap} name={thread.peer?.label ?? thread.title} photoUrl={tapPhoto('real', thread.peer?.photoUrl)} size={40} />
          <Link href={`/messages/${thread.id}/info`} className="flex min-h-11 min-w-0 flex-1 items-center" data-log="chat.info">
            <span className="min-w-0">
              <span className="flex items-center gap-1 truncate text-lg font-semibold">{thread.title}<ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden /></span>
              {(thread.subtitle || thread.username) && <span className="block truncate text-xs text-muted-foreground">{thread.subtitle ?? `@${thread.username}`}</span>}
            </span>
          </Link>
          {bookHref && <Link href={bookHref} className={cn(buttonVariants({ size: 'sm' }), 'flex')} data-log="chat.book">{CHAT_LABELS.bookThemIn}</Link>}
          {coachTools && <InviteToButton playerIds={thread.people.map((p) => p.playerId)} targets={targets} />}
          <ThreadMenu searchHref={`/messages/${thread.id}/search`} settingsHref={`/messages/${thread.id}/settings`} />
        </div>
      )}
      {group && <PinBar timeZone={zone} />}
    </>
  )
  return (
    <div className="mx-auto flex h-[calc(100dvh-13rem-env(safe-area-inset-bottom))] max-w-2xl flex-col md:h-[calc(100dvh-8rem)]">
      <PinsProvider key={`${thread.id}:${chatBoundary ?? ''}`} initial={pinPage} canPin={Boolean(details?.can.pin)}>
      <ThreadSurface key={`${thread.id}:${chatBoundary ?? ''}`} chatBoundary={chatBoundary} header={header}>
        <Conversation threadId={thread.id} chatBoundary={chatBoundary} group={group} jump={jumped ? { anchorId: jumped.anchorId } : null} initialDraft={draft?.slice(0, 2000) ?? ''}
          cantSend={thread.cantSend} replyPrivately={thread.replyPrivately && coachName ? { providerId: thread.replyPrivately.providerId, coach: coachName.split(' ')[0] } : null}
          initial={messages.map((m) => ({ id: m.id, kind: m.kind, senderName: m.senderName, senderPhotoUrl: m.senderPhotoUrl, body: m.body, createdAt: new Date(m.createdAt).toISOString(), mine: m.mine, fromCoach: m.fromCoach, senderShownAs: m.senderShownAs, senderProfile: m.senderProfile, updateAction: m.update?.action ?? null, mentionSpans: projectedSpans(m), ...(m.isAnnouncement ? { isAnnouncement: true as const } : {}) }))} />
      </ThreadSurface>
      </PinsProvider>
    </div>
  )
}
