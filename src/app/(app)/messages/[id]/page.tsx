import Link from 'next/link'
import { EpBack } from '@/components/emerald/controls'
import { NarrowMenuWhileSplit } from '@/components/layout/narrow'
import { EP } from '@/components/emerald/styles'
import { cn } from '@/lib/utils'
import { backTo } from '@/lib/back'
import { AvatarTap } from '@/components/chat/avatar-tap'
import { ThreadMenu } from '@/components/chat/thread-menu'
import { ThreadThumb } from '@/components/chat/thread-thumb'
import { CHAT_LABELS, ME_TABS_COPY, THREAD_COPY, THREAD_TOP_COPY, classSizeLine, firstNameOf, threadDetailsLabel } from '@/lib/format'
import { resolveTap, tapPhoto } from '@/lib/photo-tap'
import { orChatList, requireOnboarded } from '@/web/guards'
import { inviteTargets } from '@/web/links'
import { PinBar } from '@/components/chat/pin-bar'
import { ThreadDateBanner } from '@/components/chat/thread-date-banner'
import { PinsProvider } from '@/components/chat/pins-context'
import { isCivilDate, stripDateCount, threadDateLabel, threadDateTimeRange, threadDateTimeStart, threadSessionCivilDate } from '@/lib/thread-dates'
import { ThreadSurface } from '@/components/chat/thread-surface'
import { viewerTimeZone } from '@/lib/viewer-time-zone'
import type { PinPage } from '@/lib/group-pins'
import { EP_THREAD_FRAME, EP_THREAD_SHEET } from '@/lib/thread-frame'
import { chatBoundaryOf } from '@/web/boundaries'
import { resolveAuth } from '@/web/session'
import { ask, everything } from '@/web/ask'
import { getCoachSettings, getThreadDetails, listClients, listMessages, listMessagesAround, listThreadDates, listThreadMembers, listThreads, markThreadUnread, openSearchHit, setReadPosition } from '@/api/sdk.gen'
import type { Client, MemberList } from '@/api/types.gen'
import { Conversation } from './conversation'
import { toItem } from './to-item'
import MessagesPage from '../page'
import { HitUnavailable } from './hit-unavailable'

const DATED_TITLE_SUFFIX = / · (Mon|Tue|Wed|Thu|Fri|Sat|Sun) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}$/

export function isDatedChatView(threadDate: string | null, title: string): boolean {
  return threadDate !== null || DATED_TITLE_SUFFIX.test(title)
}

export function chatDetailsSession(dates: { date: string; threadId?: string | null; sessionId?: string | null; past?: boolean }[], threadDate: string | null, threadId: string, nextSessionId: string | null, threadSessionId: string | null = null): string | null {
  const rows = (dates ?? []).filter((d) => d && isCivilDate(d.date))
  const dateSession = threadDate ? rows.find((d) => d.date === threadDate)?.sessionId ?? null : null
  const selfSession = rows.find((d) => d.threadId === threadId)?.sessionId ?? null
  const lastPastSession = rows.filter((d) => d.past && d.sessionId).pop()?.sessionId ?? null
  return threadSessionId ?? dateSession ?? selfSession ?? nextSessionId ?? lastPastSession
}

export function chatOwnDate(dates: { date: string; threadId: string | null; sessionId: string | null }[] | null | undefined, threadId: string, sessionId: string | null, sessionStartsAt: string | null, sessionTimezone: string | null): string | null {
  const rows = dates ?? []
  const own = rows.find((d) => d.threadId === threadId) ?? rows.find((d) => sessionId !== null && d.sessionId === sessionId) ?? null
  return own && isCivilDate(own.date) ? own.date : threadSessionCivilDate(sessionStartsAt, sessionTimezone)
}

export default async function ThreadPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ draft?: string; around?: string; hit?: string; date?: string; reported?: string; from?: string }> }) {
  const actor = await requireOnboarded()
  const auth = await resolveAuth()
  const chatBoundary = auth?.kind === 'web' ? chatBoundaryOf(auth.authSessionKey) : null
  const [{ id }, { draft, around, hit, date, reported, from }] = await Promise.all([params, searchParams])
  const back = backTo(from, { href: '/messages', label: ME_TABS_COPY.chat })
  const addressDate = isCivilDate(date) ? date : null
  const jumped = hit
    ? await ask(openSearchHit, { path: { threadId: id, messageId: hit }, headers: { 'X-Page-Session': chatBoundary } }).catch(() => null)
    : around ? await ask(listMessagesAround, { path: { threadId: id, messageId: around }, headers: { 'X-Page-Session': chatBoundary } }).catch(() => null) : null
  if (hit && !jumped) return <HitUnavailable threadId={id} />
  const { thread, messages } = jumped ? { thread: jumped.thread, messages: jumped.messages } : await orChatList(ask(listMessages, { path: { threadId: id }, query: { limit: 200 }, headers: { 'X-Page-Session': chatBoundary } }))
  if (!jumped) {
    const mine = { path: { threadId: id }, headers: { 'X-Page-Session': chatBoundary } }
    const newest = messages.at(-1)
    await (newest ? ask(setReadPosition, { ...mine, body: { throughMessageId: newest.id } }) : ask(markThreadUnread, { ...mine, body: { unread: false } })).catch(() => null)
  }
  const group = thread.kind !== 'direct' && thread.kind !== 'pair'
  const details = group && !hit ? await ask(getThreadDetails, { path: { threadId: id }, headers: { 'X-Page-Session': chatBoundary } }).catch(() => null) : null
  const pinPage: PinPage | null = details ? details.pins : null
  const zone = await viewerTimeZone()
  const coachTools = thread.bookThemIn && actor.providerId
  const coachSettings = actor.providerId ? await ask(getCoachSettings, { headers: { 'X-Page-Session': chatBoundary } }).catch(() => null) : null
  const hittingOnly = Boolean(coachSettings && coachSettings.offersHitting && !coachSettings.offersCoaching)
  const bookHref = !group && thread.peer?.profile?.type === 'provider' && thread.peer.profile.slug ? `/p/${thread.peer.profile.slug}/book` : null
  const targets = coachTools && actor.providerId ? await inviteTargets(thread.people.map((p) => p.playerId)) : []
  let clients: Client[] = []
  if (coachTools) clients = await everything(listClients, { headers: { 'X-Page-Session': chatBoundary } }).catch(() => clients)
  const juniors = new Map(clients.map((c) => [c.playerId, c.junior]))
  const payers = new Map(clients.map((c) => [c.playerId, c.junior ? c.contactName.trim().split(/\s+/)[0]! : null]))
  const people = thread.people.map((p) => ({ ...p, junior: juniors.get(p.playerId) ?? null, payerFirstName: payers.get(p.playerId) ?? p.name.trim().split(/\s+/)[0]! }))
  const follow = thread.follow
  const comingBooking = thread.comingBooking ?? false
  const broadcastWord = hittingOnly ? 'All players' : 'All students'
  const messagesLeft = thread.messagesLeft
  const peerUserId = thread.peer?.userId ?? null
  const ownSession = thread as unknown as { sessionId?: string | null; sessionStartsAt?: Date | string | null; sessionTimezone?: string | null }
  const ownSessionId = ownSession.sessionId ?? null
  const mayBeDated = group && Boolean(thread.offeringId || thread.eventId) && (addressDate !== null || ownSessionId !== null || thread.title.includes(' · '))
  const dateRows = mayBeDated ? await ask(listThreadDates, { path: { threadId: id }, headers: { 'X-Page-Session': chatBoundary } }).catch(() => null) : null
  const threadDate = chatOwnDate(dateRows?.dates, thread.id, ownSessionId, ownSession.sessionStartsAt ? new Date(ownSession.sessionStartsAt).toISOString() : null, ownSession.sessionTimezone ?? null) ?? addressDate
  let dateRange: string | null = null
  let dateStart: string | null = null
  let datePlayers: number | null = null
  let seriesThreadId: string | null = null
  if (threadDate) {
    const row = dateRows?.dates.find((d) => d.date === threadDate) ?? null
    if (row) {
      dateRange = threadDateTimeRange(row.startsAt, row.endsAt, row.timezone)
      dateStart = threadDateTimeStart(row.startsAt, row.timezone)
      datePlayers = row.players ?? null
    }
    if (thread.offeringId) {
      const threads = await everything(listThreads, { headers: { 'X-Page-Session': chatBoundary } }).catch(() => [])
      seriesThreadId = threads.find((t) => t.offeringId === thread.offeringId && (t.sessionId ?? null) === null)?.id ?? null
      if (seriesThreadId === thread.id) seriesThreadId = null
    }
  }
  const composerPlaceholder = threadDate ? `Message ${threadDateLabel(threadDate) ?? threadDate}` : group && thread.offeringId ? 'Message everyone in this class' : undefined
  const coachViewer = Boolean(actor.providerId) && thread.coach
  let detailsHref = `/messages/${thread.id}/info`
  const fromChat = `/messages/${thread.id}${threadDate ? `?date=${threadDate}` : ''}`
  if (group && coachViewer && thread.eventId) {
    detailsHref = `/events/${thread.eventId}?from=${encodeURIComponent(fromChat)}`
  } else if (group && coachViewer && thread.offeringId) {
    const allDates = await ask(listThreadDates, { path: { threadId: thread.id }, headers: { 'X-Page-Session': chatBoundary } }).catch(() => null)
    const threadSessionId = (thread as { sessionId?: string | null }).sessionId ?? null
    const sessionId = chatDetailsSession(allDates?.dates ?? [], threadDate, thread.id, thread.nextOccurrenceSessionId ?? null, threadSessionId)
    if (sessionId) detailsHref = `/sessions/${sessionId}?from=${encodeURIComponent(fromChat)}`
  }
  const isClass = group && Boolean(thread.offeringId || thread.eventId)
  let leave: { canLeave: boolean } | null = null
  let leaveMembers: MemberList | null = null
  if ((group && !isClass) || (group && !coachViewer && thread.kind !== 'adult_group')) {
    leaveMembers = await ask(listThreadMembers, { path: { threadId: thread.id }, headers: { 'X-Page-Session': chatBoundary } }).catch(() => null)
    if (!coachViewer && thread.kind !== 'adult_group' && leaveMembers) leave = { canLeave: leaveMembers.canLeave }
  }
  const peerKids = (thread.peer?.children ?? []).map((c) => {
    const age = (c as unknown as { age?: number | null }).age
    return age != null ? `${c.name} ${age}` : c.name
  })
  const peerLine = thread.subtitle ?? (peerKids.length > 0 ? peerKids.join(' · ') : (thread.username ? `@${thread.username}` : null))
  const directTap = resolveTap({ shownAs: thread.peer?.shownAs, profile: thread.blocked ? null : thread.peer?.profile, name: thread.peer?.label ?? thread.title, from: `/messages/${thread.id}` })
  const classCount = isClass ? (threadDate ? (datePlayers ?? thread.players ?? null) : (thread.players ?? null)) : null
  const privateCount = group && !isClass ? (leaveMembers ? leaveMembers.members.length : null) : null
  const memberNames = (leaveMembers?.members ?? []).map((m) => firstNameOf(m.label)).filter(Boolean)
  const joinedNames = memberNames.length < 3 ? memberNames.join(' and ') : `${memberNames.slice(0, -1).join(', ')} and ${memberNames[memberNames.length - 1]}`
  const peopleLine = (n: number): string => {
    if (n === 1) return THREAD_TOP_COPY.peopleOne
    if (memberNames.length !== n) return THREAD_TOP_COPY.peopleMany.replace('{n}', String(n))
    return THREAD_TOP_COPY.peopleManyNames.replace('{n}', String(n)).replace('{names}', joinedNames)
  }
  const countLine = classCount !== null
    ? classSizeLine(classCount, (details as { juniors?: boolean } | null)?.juniors ?? false)
    : privateCount !== null ? peopleLine(privateCount) : null
  const groupTitle = threadDate ? thread.title.split(' · ')[0] : thread.title
  const groupSub = threadDate
    ? [threadDateLabel(threadDate), dateStart ?? stripDateCount(thread.subtitle), countLine].filter(Boolean).join(' · ')
    : [stripDateCount(thread.subtitle), countLine].filter(Boolean).join(' · ')
  const header = group ? (
    <div data-ep-header className={cn(EP.hero, 'flex items-center gap-2 px-4 pb-[13px] pt-[calc(8px+env(safe-area-inset-top))]')}>
      <EpBack href={back.href} label={back.label} data-log="thread.back" />
      <ThreadThumb thread={{ title: thread.title, kind: thread.kind, photoUrl: null, photoTiles: (details?.members ?? []).slice(0, 4).map((m) => ({ photoUrl: m.photoUrl })) }} />
      <Link href={`/messages/${thread.id}/info`} data-log="chat.groupPage" className="min-w-0 flex-1 text-left">
        <h1 className={cn(EP.title.thread, '[overflow-wrap:anywhere]')}>{groupTitle}</h1>
        {groupSub && <p className={cn('truncate text-xs', EP.text.secondary)}>{groupSub}</p>}
      </Link>
      <ThreadMenu tone="emerald" searchHref={`/messages/${thread.id}/search`} detailsHref={detailsHref} detailsLabel={isDatedChatView(threadDate, thread.title) ? THREAD_COPY.details : threadDetailsLabel(thread.eventId)} settingsHref={`/messages/${thread.id}/settings`} dateRemove={threadDate ? { threadId: thread.id, date: threadDate } : undefined} leave={leave ? { threadId: thread.id, canLeave: leave.canLeave } : undefined} plain chatBoundary={chatBoundary} />
    </div>
  ) : (
    <div data-ep-header className={cn(EP.hero, 'flex items-center gap-2 px-4 pb-[13px] pt-[calc(8px+env(safe-area-inset-top))]')}>
      <EpBack href={back.href} label={back.label} data-log="thread.back" />
      <AvatarTap action={directTap} name={thread.peer?.label ?? thread.title} photoUrl={tapPhoto('real', thread.peer?.photoUrl)} size={40} />
      <Link href={`/messages/${thread.id}/info`} className={cn('flex min-h-11 min-w-0 flex-1 items-center', 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green')} data-log="chat.info">
        <span className="min-w-0">
          <span className={cn('block truncate', EP.title.thread)}>{thread.title}</span>
          {peerLine && <span className={cn('block truncate text-xs', EP.text.secondary)}>{peerLine}</span>}
        </span>
      </Link>
      {bookHref && <Link href={bookHref} data-log="chat.book" className="flex h-11 shrink-0 items-center rounded-full bg-white px-4 text-sm font-semibold text-[#24473B]">{CHAT_LABELS.bookThemIn}</Link>}
      <ThreadMenu tone="emerald" searchHref={`/messages/${thread.id}/search`} settingsHref={`/messages/${thread.id}/settings`} dateRemove={threadDate ? { threadId: thread.id, date: threadDate } : undefined} plain chatBoundary={chatBoundary} />
    </div>
  )
  const pane = await MessagesPage({ searchParams: Promise.resolve({}), activeId: thread.id })
  return (
    <div className="md:flex md:h-screen md:overflow-hidden">
      <NarrowMenuWhileSplit />
      <div className="hidden md:block md:h-screen md:w-[42%] md:max-w-[460px] md:shrink-0 md:overflow-y-auto md:border-r md:border-[#D9E4DC]">
        {pane}
      </div>
    <div data-ep-page className={cn(EP_THREAD_FRAME, 'md:min-w-0 md:flex-1')}>
      <PinsProvider key={`${thread.id}:${chatBoundary ?? ''}`} initial={pinPage} canPin={Boolean(details?.can.pin)}>
      <ThreadSurface key={`${thread.id}:${chatBoundary ?? ''}`} chatBoundary={chatBoundary} header={header}>
        <div data-ep-sheet className={EP_THREAD_SHEET}>
        {group && <PinBar timeZone={zone} />}
        {threadDate && <ThreadDateBanner date={threadDate} range={dateRange} seriesThreadId={seriesThreadId} juniors={(details as { juniors?: boolean } | null)?.juniors ?? false} />}
        {group && thread.offeringId && !threadDate && (
          <div className="mb-2 rounded-[10px] border border-emerald-pearl-jade-mint/60 bg-emerald-pearl-pearl-white px-3 py-2" data-general-box>
            <b className={cn('block text-sm', EP.text.title)}>{THREAD_TOP_COPY.generalBox}</b>
          </div>
        )}
        <Conversation threadId={thread.id} chatBoundary={chatBoundary} group={group} zone={zone} jump={jumped ? { anchorId: jumped.anchorId } : null} initialDraft={draft?.slice(0, 2000) ?? ''} viewerName={actor.displayName} peerName={thread.peer?.label ?? null} threadTitle={thread.title} broadcastWord={broadcastWord}
          follow={follow} comingBooking={comingBooking} messagesLeft={messagesLeft} peerUserId={peerUserId} placeholder={composerPlaceholder}
          blocked={thread.blocked && thread.peer ? { me: thread.iBlocked, reported: reported === '1', peerFirst: (thread.peer.label ?? '').split(' ')[0], peerFull: thread.peer.label ?? '', lessons: thread.peer.profile?.type === 'person' && thread.peer.profile?.playerId ? 'sessions' : 'lessons' } : null}
          cantSend={thread.cantSend} coachView={thread.coach} coachViewer={Boolean(actor.providerId)} replyPrivately={thread.replyPrivately?.providerId && thread.replyPrivately.coach ? { providerId: thread.replyPrivately.providerId, coach: thread.replyPrivately.coach.split(' ')[0] } : null}
          canInvite={Boolean(coachTools) && thread.coach && !hittingOnly} people={people} targets={targets} hitting={coachSettings ? !coachSettings.offersCoaching : false}
          initial={messages.map((m) => toItem(m))} needsAction={thread.needsAction} />
        </div>
      </ThreadSurface>
      </PinsProvider>
    </div>
    </div>
  )
}
