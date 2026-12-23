import Link from 'next/link'
import { EpBack } from '@/components/emerald/controls'
import { EP } from '@/components/emerald/styles'
import { cn } from '@/lib/utils'
import { AvatarTap } from '@/components/chat/avatar-tap'
import { InviteToButton } from '@/components/chat/invite-to'
import { ThreadMenu } from '@/components/chat/thread-menu'
import { ME_TABS_COPY, threadDetailsLabel } from '@/lib/format'
import { resolveTap, tapPhoto } from '@/lib/photo-tap'
import { orNotFound, requireOnboarded } from '@/web/guards'
import { inviteTargets } from '@/web/links'
import { PinBar } from '@/components/chat/pin-bar'
import { ThreadDateBanner } from '@/components/chat/thread-date-banner'
import { PinsProvider } from '@/components/chat/pins-context'
import { isCivilDate } from '@/lib/thread-dates'
import { ThreadSurface } from '@/components/chat/thread-surface'
import { viewerTimeZone } from '@/lib/viewer-time-zone'
import type { PinPage } from '@/lib/group-pins'
import { formatMoney } from '@/lib/format'
import type { InviteCardData } from '@/components/chat/invite-card'
import { EP_THREAD_FRAME, EP_THREAD_SHEET } from '@/lib/thread-frame'
import { chatBoundaryOf } from '@/web/boundaries'
import { resolveAuth } from '@/web/session'
import { ask, everything } from '@/web/ask'
import { getBooking, getThreadDetails, listClients, listMessages, listMessagesAround, markThreadUnread, openSearchHit, setReadPosition } from '@/api/sdk.gen'
import type { Client } from '@/api/types.gen'
import { Conversation } from './conversation'
import { HitUnavailable } from './hit-unavailable'

export default async function ThreadPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ draft?: string; around?: string; hit?: string; date?: string }> }) {
  const actor = await requireOnboarded()
  const auth = await resolveAuth()
  const chatBoundary = auth?.kind === 'web' ? chatBoundaryOf(auth.authSessionKey) : null
  const [{ id }, { draft, around, hit, date }] = await Promise.all([params, searchParams])
  const threadDate = isCivilDate(date) ? date : null
  const jumped = hit
    ? await ask(openSearchHit, { path: { threadId: id, messageId: hit }, headers: { 'X-Page-Session': chatBoundary } }).catch(() => null)
    : around ? await ask(listMessagesAround, { path: { threadId: id, messageId: around }, headers: { 'X-Page-Session': chatBoundary } }).catch(() => null) : null
  if (hit && !jumped) return <HitUnavailable threadId={id} />
  const { thread, messages } = jumped ? { thread: jumped.thread, messages: jumped.messages } : await orNotFound(ask(listMessages, { path: { threadId: id }, query: { limit: 200 }, headers: { 'X-Page-Session': chatBoundary } }))
  if (!jumped) {
    const mine = { path: { threadId: id }, headers: { 'X-Page-Session': chatBoundary } }
    const newest = messages.at(-1)
    await (newest ? ask(setReadPosition, { ...mine, body: { throughMessageId: newest.id } }) : ask(markThreadUnread, { ...mine, body: { unread: false } })).catch(() => null)
  }
  const group = thread.kind !== 'direct' && thread.kind !== 'pair'
  const details = group && !hit ? await ask(getThreadDetails, { path: { threadId: id }, headers: { 'X-Page-Session': chatBoundary } }).catch(() => null) : null
  const pinPage: PinPage | null = details ? details.pins : null
  const zone = await viewerTimeZone()
  const inviteCards = new Map<string, InviteCardData>()
  await Promise.all(messages.map(async (m) => {
    const u = m.update
    if (!u || u.kind !== 'invite' || !u.bookingId) return
    const detail = await ask(getBooking, { path: { bookingId: u.bookingId } }).catch(() => null)
    if (!detail) return
    const start = new Date(detail.session.startsAt)
    const end = new Date(detail.session.endsAt)
    const day = start.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: detail.session.timezone })
    const time = (d: Date) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: detail.session.timezone }).replace(':00 ', ' ')
    inviteCards.set(m.id, {
      title: detail.session.title,
      when: `${day} · ${time(start)}–${time(end)}`,
      place: detail.session.locationName,
      price: detail.booking.priceCents > 0 ? formatMoney(detail.booking.priceCents) : 'Free',
      inviteeFirst: detail.booking.playerName.trim().split(/\s+/)[0] ?? detail.booking.playerName,
      sessionId: detail.session.id,
    })
  }))
  const coachTools = thread.bookThemIn && actor.providerId
  const targets = coachTools && actor.providerId ? await inviteTargets(thread.people.map((p) => p.playerId)) : []
  let clients: Client[] = []
  if (coachTools) clients = await everything(listClients, { headers: { 'X-Page-Session': chatBoundary } }).catch(() => clients)
  const juniors = new Map(clients.map((c) => [c.playerId, c.junior]))
  const people = thread.people.map((p) => ({ ...p, junior: juniors.get(p.playerId) ?? null }))
  const directTap = resolveTap({ shownAs: thread.peer?.shownAs, profile: thread.blocked ? null : thread.peer?.profile, name: thread.peer?.label ?? thread.title, from: `/messages/${thread.id}` })
  const header = group ? (
    <div data-ep-header className={cn(EP.hero, 'flex items-center gap-2 px-4 pb-[13px] pt-[calc(8px+env(safe-area-inset-top))]')}>
      <EpBack href="/messages" label={ME_TABS_COPY.chat} data-log="thread.back" />
      <div className="min-w-0 flex-1">
        <h1 className={cn(EP.title.thread, '[overflow-wrap:anywhere]')}>{thread.title}</h1>
        {thread.subtitle && <p className={cn('truncate text-xs', EP.text.onGreenSub)}>{thread.subtitle}</p>}
      </div>
      {coachTools && <InviteToButton tone="emerald" playerIds={thread.people.map((p) => p.playerId)} targets={targets} />}
      <ThreadMenu tone="emerald" searchHref={`/messages/${thread.id}/search`} detailsHref={`/messages/${thread.id}/info`} detailsLabel={threadDetailsLabel(thread.eventId)} settingsHref={`/messages/${thread.id}/settings`} dateRemove={threadDate ? { threadId: thread.id, date: threadDate } : undefined} plain chatBoundary={chatBoundary} />
    </div>
  ) : (
    <div data-ep-header className={cn(EP.hero, 'flex items-center gap-2 px-4 pb-[13px] pt-[calc(8px+env(safe-area-inset-top))]')}>
      <EpBack href="/messages" label={ME_TABS_COPY.chat} data-log="thread.back" />
      <AvatarTap action={directTap} name={thread.peer?.label ?? thread.title} photoUrl={tapPhoto('real', thread.peer?.photoUrl)} size={40} />
      <Link href={`/messages/${thread.id}/info`} className={cn('flex min-h-11 min-w-0 flex-1 items-center', EP.focusOnGreen)} data-log="chat.info">
        <span className="min-w-0">
          <span className={cn('block truncate', EP.title.thread)}>{thread.title}</span>
          {(thread.subtitle || thread.username) && <span className={cn('block truncate text-xs', EP.text.onGreenSub)}>{thread.subtitle ?? `@${thread.username}`}</span>}
        </span>
      </Link>
      <ThreadMenu tone="emerald" searchHref={`/messages/${thread.id}/search`} settingsHref={`/messages/${thread.id}/settings`} dateRemove={threadDate ? { threadId: thread.id, date: threadDate } : undefined} plain chatBoundary={chatBoundary} />
    </div>
  )
  return (
    <div data-ep-page className={EP_THREAD_FRAME}>
      <PinsProvider key={`${thread.id}:${chatBoundary ?? ''}`} initial={pinPage} canPin={Boolean(details?.can.pin)}>
      <ThreadSurface key={`${thread.id}:${chatBoundary ?? ''}`} chatBoundary={chatBoundary} header={header}>
        <div data-ep-sheet className={EP_THREAD_SHEET}>
        {group && <PinBar timeZone={zone} />}
        {threadDate && <ThreadDateBanner date={threadDate} title={thread.title} />}
        <Conversation threadId={thread.id} chatBoundary={chatBoundary} group={group} zone={zone} jump={jumped ? { anchorId: jumped.anchorId } : null} initialDraft={draft?.slice(0, 2000) ?? ''}
          cantSend={thread.cantSend} coachView={thread.coach} replyPrivately={thread.replyPrivately?.providerId && thread.replyPrivately.coach ? { providerId: thread.replyPrivately.providerId, coach: thread.replyPrivately.coach.split(' ')[0] } : null}
          canInvite={Boolean(coachTools)} people={people} targets={targets}
          initial={messages.map((m) => ({ id: m.id, kind: m.kind, senderName: m.senderName, senderPhotoUrl: m.senderPhotoUrl, body: m.body, createdAt: m.createdAt.toISOString(), mine: m.mine, fromCoach: m.fromCoach, senderShownAs: m.senderShownAs, senderProfile: m.senderProfile, updateAction: m.update?.action ?? null, update: m.update ? { kind: m.update.kind, title: m.update.title, bookingId: m.update.bookingId, registrationId: m.update.registrationId, inviteState: m.update.inviteState ?? null, card: inviteCards.get(m.id) ?? null, inviteKind: m.update.inviteKind ?? null } : null, location: m.location ?? null, contact: m.contact ?? null, mentionSpans: m.mentionSpans, ...(m.isAnnouncement ? { isAnnouncement: true as const } : {}) }))} />
        </div>
      </ThreadSurface>
      </PinsProvider>
    </div>
  )
}
