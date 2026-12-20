"use client"
import { Fragment, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { BellOff } from 'lucide-react'
import { toast } from 'sonner'
import { Avatar } from '@/components/avatar'
import { EmeraldPage } from '@/components/emerald/page'
import { EpBack, EpButton, EpSearch, EpSectionHeading } from '@/components/emerald/controls'
import { EP } from '@/components/emerald/styles'
import { ThreadThumb } from '@/components/chat/thread-thumb'
import { ThreadDateRows } from '@/components/chat/thread-date-rows'
import { isCivilDate, threadDateLabel, type ThreadDate } from '@/lib/thread-dates'
import { PinnedHandle } from '@/components/chat/pinned-handle'
import { SwipeRow, type RowAction } from '@/components/chat/swipe-row'
import { call } from '@/lib/client/api'
import { chatEventDates } from '@/lib/chat-event-dates'
import { CHAT_LABELS, CHAT_LIST_COPY as C, CONNECT_COPY, ME_TABS_COPY } from '@/lib/format'
import { chatTime } from '@/lib/time'
import { cn } from '@/lib/utils'
import type { CommandOutput } from '@/server/commands/registry'

type Thread = CommandOutput<'messages.threads'>[number]
type Requests = CommandOutput<'connections.requests'>
type PastInvitation = Requests['past'][number]
type Found = CommandOutput<'messages.search'>
type View = 'chat' | 'requests'

const invitationDate = (value: string | Date) => {
  const at = value instanceof Date ? value : new Date(value)
  const now = new Date()
  if (at.toDateString() === now.toDateString()) return 'Today'
  return at.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

export function ChatList({ threads, requests, timeZone, view, title, actions, pin }: { threads: Thread[]; requests: Requests; timeZone: string; view: View; title?: string; actions?: React.ReactNode; pin?: React.ReactNode }) {
  const router = useRouter()
  const [q, setQ] = useState('')
  const [found, setFound] = useState<Found | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    const query = q.trim()
    if (!query) { setFound(null); return }
    let live = true
    const wait = setTimeout(() => { call('messages.search', { q: query }).then((r) => { if (live) setFound(r) }).catch(() => undefined) }, 250)
    return () => { live = false; clearTimeout(wait) }
  }, [q])

  async function run(key: string, job: () => Promise<unknown>, done?: string) {
    setBusy(key)
    try {
      await job()
      if (done) toast.success(done)
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setBusy(null)
    }
  }

  const actionsFor = (t: Thread): { left: RowAction; right: RowAction } => ({
    left: t.unread > 0
      ? { key: 'read', label: CHAT_LABELS.read, run: () => run(t.id, () => call('messages.markUnread', { threadId: t.id, unread: false })) }
      : { key: 'unread', label: CHAT_LABELS.unread, run: () => run(t.id, () => call('messages.markUnread', { threadId: t.id, unread: true })) },
    right: t.swipeLeft === 'delete'
      ? { key: 'delete', label: CHAT_LABELS.delete, tone: 'danger', run: () => run(t.id, () => call('messages.hide', { threadId: t.id }), C.hidden) }
      : t.swipeLeft === 'mute'
        ? { key: 'mute', label: CHAT_LABELS.mute, run: () => run(t.id, () => call('messages.mute', { threadId: t.id, muted: true }), C.muted) }
        : { key: 'unmute', label: CHAT_LABELS.unmute, run: () => run(t.id, () => call('messages.mute', { threadId: t.id, muted: false }), C.unmuted) },
  })

  // Item 4: BE1 needsAction bank populates Thread.needsAction; absent = false.
  const needsAnswer = (t: Thread): boolean => (t as { needsAction?: boolean }).needsAction === true
  const isPinned = (t: Thread): boolean => (t as { pinned?: boolean }).pinned === true
  const pinnedIds = threads.filter((t) => !found && isPinned(t)).map((t) => t.id)
  const movePin = (threadId: string, beforeThreadId: string | null) =>
    run(threadId, () => call('messages.moveThreadPin', { threadId, beforeThreadId }))
  const unpin = (threadId: string) =>
    run(threadId, () => call('messages.unpinThread', { threadId }))
  const dropPin = (e: React.DragEvent, targetId: string) => {
    e.preventDefault()
    const id = e.dataTransfer.getData('text/plain')
    if (id && id !== targetId && pinnedIds.includes(id)) movePin(id, targetId)
  }
  const threadRow = (t: Thread) => {
    const line = t.lastMessage ? `${t.lastMessageMine ? C.mePrefix : ''}${t.lastMessage}` : null
    const eventDates = !found && t.kind === 'event' && t.eventDates ? chatEventDates(t.eventDates) : null
    const { left, right } = actionsFor(t)
    const series = (t as { offeringId?: string | null; eventId?: string | null }).offeringId ?? (t as { eventId?: string | null }).eventId
    // Per-date entry: a series thread opened on one date names that date, so a
    // pinned date row is distinguishable from its series thread.
    const sessionId = (t as { sessionId?: string | null }).sessionId ?? null
    const dateEntry = sessionId ? (((t as { dates?: ThreadDate[] }).dates ?? []).find((d) => d.sessionId === sessionId && isCivilDate(d.date)) ?? null) : null
    const dateLabel = dateEntry ? threadDateLabel(dateEntry.date) : null
    const title = dateLabel ? `${dateLabel} · ${t.title}` : t.title
    const pinned = !found && isPinned(t)
    return (
      <Fragment key={t.id}>
      <SwipeRow left={left} right={right} tone="emerald">
        <div className={cn(pinned && 'flex items-center gap-1')}
          onDragOver={pinned ? (e) => e.preventDefault() : undefined}
          onDrop={pinned ? (e) => dropPin(e, t.id) : undefined}>
        {pinned && <PinnedHandle title={t.title} threadId={t.id} pinnedIds={pinnedIds} onMove={movePin} onUnpin={unpin} />}
        <Link href={`/messages/${t.id}`} data-log="chat.open" className={cn('flex min-h-[74px] items-center gap-3 py-2 hover:bg-emerald-pearl-pearl-white focus-visible:bg-emerald-pearl-pearl-white', pinned && 'min-w-0 flex-1', busy === t.id && 'opacity-60')}>
          <span className="relative shrink-0">
            <ThreadThumb thread={t} />
            {t.unread > 0 && <span className="absolute -right-1.5 -top-[5px] grid h-[17px] min-w-[17px] place-items-center rounded-full border border-white bg-emerald-pearl-alert-red px-1 text-[10px] font-bold leading-[15px] text-white">{t.unread}</span>}
          </span>
          <span className="min-w-0 flex-1">
            <span className={cn('block truncate text-[15.68px] leading-[1.35]', EP.text.title, t.unread ? 'font-[760]' : 'font-semibold')}>{title}</span>
            <span className={cn('block truncate text-[13px] leading-[1.45]', EP.text.secondary)}>{line ?? C.noMessages}</span>
          </span>
          <span className={cn('flex shrink-0 flex-col items-end gap-1 self-stretch text-[11px] tabular-nums', EP.text.secondary)}>
            {eventDates ? <span className="max-w-[8.5rem] whitespace-normal text-right">{eventDates}</span> : t.lastMessageAt && <span>{chatTime(t.lastMessageAt, timeZone)}</span>}
            {needsAnswer(t) && <span role="img" aria-label="Needs your answer" className="mt-1 block h-[9px] w-[9px] rounded-full bg-[#D9730D]" />}
            {t.muted && <BellOff className="h-[13px] w-[13px]" aria-label={C.mutedLabel} role="img" />}
          </span>
        </Link>
        </div>
      </SwipeRow>
      {!found && series ? <ThreadDateRows threadId={t.id} sessionStartsAt={(t as { sessionStartsAt?: string | null }).sessionStartsAt} sessionEndsAt={(t as { sessionEndsAt?: string | null }).sessionEndsAt} sessionTimezone={(t as { sessionTimezone?: string | null }).sessionTimezone} /> : null}
      </Fragment>
    )
  }

  const requestRows = requests.incoming.map((r) => (
    <SwipeRow key={r.requestId} left={null} tone="emerald"
      right={{ key: 'delete', label: CHAT_LABELS.delete, tone: 'danger', run: () => run(`hide-${r.requestId}`, () => call('connections.hideInvitation', { requestId: r.requestId }), C.deleted) }}>
      <div className={cn(EP.row, 'flex items-center gap-3 py-3')}>
        <Link href={`/messages/requests/${r.requestId}`} className="flex min-w-0 flex-1 items-center gap-3" data-log="chat.openRequest">
          <Avatar name={r.person.name} photoUrl={r.person.photoUrl} size={44} shape="square" />
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">{r.person.name}</span>
            <span className={cn('line-clamp-2 text-xs', EP.text.secondary)}>{r.note ?? `@${r.person.username} · ${r.person.roleLabel}`}</span>
          </span>
        </Link>
        <span className="flex shrink-0 gap-2">
          <EpButton surface="sheet" variant="primary" className="min-h-9 px-3 text-sm" disabled={busy !== null} data-log="request.accept"
            onClick={() => run(r.requestId, async () => { const { threadId } = await call('connections.accept', { requestId: r.requestId }); router.push(`/messages/${threadId}`) })}>{CONNECT_COPY.accept}</EpButton>
          <EpButton surface="sheet" variant="secondary" className="min-h-9 px-3 text-sm" disabled={busy !== null} data-log="request.decline"
            onClick={() => run(r.requestId, () => call('connections.decline', { requestId: r.requestId }), C.declined)}>{CONNECT_COPY.decline}</EpButton>
        </span>
      </div>
    </SwipeRow>
  ))

  const pastRows = (requests.past ?? []).map((r: PastInvitation) => (
    <SwipeRow key={r.requestId} left={null} tone="emerald"
      right={{ key: 'delete', label: CHAT_LABELS.delete, tone: 'danger', run: () => run(`hide-${r.requestId}`, () => call('connections.hideInvitation', { requestId: r.requestId }), C.deleted) }}>
      <div className={cn(EP.row, 'flex items-center gap-3 py-3')}>
        <Avatar name={r.person.name} photoUrl={r.person.photoUrl} size={44} shape="square" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{r.person.name}</span>
          {r.note && <span className={cn('line-clamp-2 text-xs', EP.text.secondary)}>{r.note}</span>}
        </span>
        <span className={cn('flex shrink-0 flex-col items-end gap-0.5 text-xs', EP.text.secondary)}>
          <span className={cn('text-[13px] font-medium', EP.text.title)}>{r.status === 'accepted' ? CONNECT_COPY.accepted : CONNECT_COPY.declined}</span>
          <span>{invitationDate(r.decidedAt)}</span>
        </span>
      </div>
    </SwipeRow>
  ))

  const shownView: View = view
  const past = requests.past ?? []

  return (
    <EmeraldPage
      title={title ?? (view === 'requests' ? C.requests : ME_TABS_COPY.chat)}
      actions={actions}
      back={view === 'requests' ? <EpBack href="/messages" label={C.back} data-log="chat.requestsBack" /> : undefined}
      controls={view === 'chat' ? (
        <div role="search">
          <label htmlFor="chat-search" className="sr-only">{C.search}</label>
          <EpSearch id="chat-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={C.search} />
        </div>
      ) : undefined}
    >
      {pin}
      {found ? (
        <>
          {found.threads.length > 0 && <ul>{found.threads.map(threadRow)}</ul>}
          {found.people.length > 0 && (
            <section aria-label={C.people}>
              <EpSectionHeading>{C.people}</EpSectionHeading>
              <ul>
                {found.people.map((p) => (
                  <li key={`${p.name}:${p.username ?? ''}:${p.playerId ?? ''}`} className={EP.row}>
                    <button type="button" data-log="chat.startFromSearch" disabled={busy !== null}
                      onClick={() => run('start', async () => { const { threadId } = await call('messages.start', p.target); router.push(`/messages/${threadId}`) })}
                      className={cn('flex min-h-14 w-full items-center gap-3 py-2 text-left', EP.focusOnSheet)}>
                      <Avatar name={p.name} size={44} shape="square" />
                      <span className="min-w-0"><span className={cn('block truncate text-sm font-medium', EP.text.title)}>{p.name}</span>{p.username && <span className={cn('block text-xs', EP.text.secondary)}>@{p.username}</span>}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {!found.threads.length && !found.people.length && <p className={cn('py-3 text-sm', EP.text.secondary)}>{C.nothingHere}</p>}
        </>
      ) : (
        <>
          {shownView === 'requests' && requests.incoming.length === 0 && past.length === 0 && requests.outgoing.length === 0 && (
            <div className="py-16 text-center">
              <p className={cn('text-[17px] font-semibold', EP.text.title)}>{C.noInvitations}</p>
              <p className={cn('mt-1 text-sm', EP.text.secondary)}>{C.invitationsHint}</p>
            </div>
          )}
          {shownView === 'requests' && (requests.incoming.length > 0 || past.length > 0 || requests.outgoing.length > 0) && (
            <section aria-label={C.pending}>
              <EpSectionHeading>{C.pending}</EpSectionHeading>
              {requests.incoming.length > 0 ? <ul>{requestRows}</ul> : <p className={cn('py-3 text-sm', EP.text.secondary)}>{C.noPending}</p>}
            </section>
          )}
          {shownView === 'requests' && past.length > 0 && (
            <section aria-label={C.past}>
              <EpSectionHeading>{C.past}</EpSectionHeading>
              <ul>{pastRows}</ul>
            </section>
          )}
          {shownView === 'requests' && requests.outgoing.length > 0 && (
            <section aria-label={C.sent}>
              <EpSectionHeading>{C.sent}</EpSectionHeading>
              <ul>
                {requests.outgoing.map((r) => (
                  <li key={r.requestId} className={cn(EP.row, 'flex items-center gap-3 py-3')}>
                    <Avatar name={r.person.name} photoUrl={r.person.photoUrl} size={44} shape="square" />
                    <span className={cn('min-w-0 flex-1 truncate text-sm font-medium', EP.text.title)}>{r.person.name}</span>
                    <span className={cn('text-xs', EP.text.secondary)}>{CONNECT_COPY.pending}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {shownView === 'chat' && (
            threads.length ? <ul aria-label={C.all}>{threads.map(threadRow)}</ul>
              : <p className={cn('py-3 text-sm', EP.text.secondary)}>{C.empty}</p>
          )}
        </>
      )}
    </EmeraldPage>
  )
}
