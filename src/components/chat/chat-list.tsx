"use client"
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { BellOff, Search, Users } from 'lucide-react'
import { toast } from 'sonner'
import { Avatar } from '@/components/avatar'
import { ThreadThumb } from '@/components/chat/thread-thumb'
import { SwipeRow, type RowAction } from '@/components/chat/swipe-row'
import { Button } from '@/components/ui/button'
import { call } from '@/lib/client/api'
import { chatEventDates } from '@/lib/chat-event-dates'
import { CHAT_LABELS, CHAT_LIST_COPY as C, CONNECT_COPY } from '@/lib/format'
import { chatTime } from '@/lib/time'
import { cn } from '@/lib/utils'
import type { CommandOutput } from '@/server/commands/registry'

type Thread = CommandOutput<'messages.threads'>[number]
type Requests = CommandOutput<'connections.requests'>
type Found = CommandOutput<'messages.search'>
type View = 'chat' | 'requests'

const REQUESTS_HREF = '/messages?view=requests'
const BAND = 'bg-muted px-4 pb-1.5 pt-2 text-sm font-medium text-muted-foreground'

export function ChatList({ threads, requests, timeZone, view }: { threads: Thread[]; requests: Requests; timeZone: string; view: View }) {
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

  const threadRow = (t: Thread) => {
    const line = t.lastMessage ? `${t.lastMessageMine ? C.mePrefix : ''}${t.lastMessage}` : null
    const eventDates = !found && t.kind === 'event' && t.eventDates ? chatEventDates(t.eventDates) : null
    const { left, right } = actionsFor(t)
    return (
      <SwipeRow key={t.id} left={left} right={right}>
        <Link href={`/messages/${t.id}`} data-log="chat.open" className={cn('flex min-h-[69px] items-center gap-[11px] px-3.5 py-2.5 hover:bg-[#f9f9fa]', busy === t.id && 'opacity-60')}>
          <span className="relative shrink-0">
            <ThreadThumb thread={t} />
            {t.unread > 0 && <span className="absolute -right-1.5 -top-[5px] grid h-[17px] min-w-[17px] place-items-center rounded-full border border-white bg-alert px-1 text-[10px] font-bold leading-[15px] text-white">{t.unread}</span>}
          </span>
          <span className="min-w-0 flex-1">
            <span className={cn('block truncate text-[15px] leading-[1.35]', t.unread ? 'font-[760]' : 'font-semibold')}>{t.title}</span>
            <span className="block truncate text-[13px] leading-[1.45] text-[#66676c]">{line ?? C.noMessages}</span>
          </span>
          <span className="flex shrink-0 flex-col items-end gap-1 self-stretch text-[11px] tabular-nums text-[#727478]">
            {eventDates ? <span className="max-w-[8.5rem] whitespace-normal text-right">{eventDates}</span> : t.lastMessageAt && <span>{chatTime(t.lastMessageAt, timeZone)}</span>}
            {t.muted && <BellOff className="h-[13px] w-[13px]" aria-label={C.mutedLabel} role="img" />}
          </span>
        </Link>
      </SwipeRow>
    )
  }

  const requestRows = requests.incoming.map((r) => (
    <li key={r.requestId} className="flex items-center gap-3 border-b bg-white px-4 py-3">
      <Link href={`/messages/requests/${r.requestId}`} className="flex min-w-0 flex-1 items-center gap-3" data-log="chat.openRequest">
        <Avatar name={r.person.name} photoUrl={r.person.photoUrl} size={44} shape="square" />
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{r.person.name}</span>
          <span className="line-clamp-2 text-xs text-muted-foreground">{r.note ?? `@${r.person.username} · ${r.person.roleLabel}`}</span>
        </span>
      </Link>
      <span className="flex shrink-0 gap-2">
        <Button size="sm" disabled={busy !== null} data-log="request.accept"
          onClick={() => run(r.requestId, async () => { const { threadId } = await call('connections.accept', { requestId: r.requestId }); router.push(`/messages/${threadId}`) })}>{CONNECT_COPY.accept}</Button>
        <Button size="sm" variant="outline" disabled={busy !== null} data-log="request.decline"
          onClick={() => run(r.requestId, () => call('connections.decline', { requestId: r.requestId }), C.declined)}>{CONNECT_COPY.decline}</Button>
      </span>
    </li>
  ))

  const current = threads.filter((t) => !t.past)
  const past = threads.filter((t) => t.past)
  const shownView: View = view

  return (
    <div>
      {view === 'chat' && (
        <div role="search" className="flex h-[53px] items-center gap-2 bg-[#f0f0f1] px-3.5 py-2 text-[#67686d]">
          <Search className="h-4 w-4 shrink-0" aria-hidden />
          <label htmlFor="chat-search" className="sr-only">{C.search}</label>
          <input id="chat-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={C.search}
            className="h-11 min-w-0 max-w-[46rem] flex-1 rounded-lg border border-[#d9d9dd] bg-white px-2.5 py-[7px] text-base text-foreground" />
        </div>
      )}
      {found ? (
        <>
          {found.threads.length > 0 && <ul className="bg-white">{found.threads.map(threadRow)}</ul>}
          {found.people.length > 0 && (
            <section aria-label={C.people}>
              <h2 className={BAND}>{C.people}</h2>
              <ul className="divide-y bg-white">
                {found.people.map((p) => (
                  <li key={`${p.name}:${p.username ?? ''}:${p.playerId ?? ''}`}>
                    <button type="button" data-log="chat.startFromSearch" disabled={busy !== null}
                      onClick={() => run('start', async () => { const { threadId } = await call('messages.start', p.target); router.push(`/messages/${threadId}`) })}
                      className="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left hover:bg-[#fafafa]">
                      <Avatar name={p.name} size={44} shape="square" />
                      <span className="min-w-0"><span className="block truncate text-sm font-medium">{p.name}</span>{p.username && <span className="block text-xs text-muted-foreground">@{p.username}</span>}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {!found.threads.length && !found.people.length && <p className="px-4 py-3 text-sm text-muted-foreground">{C.nothingHere}</p>}
        </>
      ) : (
        <>
          {shownView === 'chat' && (
            <Link href={REQUESTS_HREF} data-log="chat.requestsRow"
              className="relative flex min-h-[57px] w-full items-center gap-[11px] bg-white px-3.5 py-2.5 text-left after:pointer-events-none after:absolute after:bottom-0 after:left-[74px] after:right-0 after:h-px after:bg-[#ededee] hover:bg-[#f9f9fa] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-court-500">
              <span className="mr-[9px] flex h-[39px] w-[39px] shrink-0 items-center justify-center rounded-[7px] bg-[#f3e6dd] text-clay-500"><Users className="h-5 w-5" aria-hidden /></span>
              <span className="min-w-0 flex-1 text-[15px] font-semibold leading-[1.35]">{C.requestsRow.replace('{n}', String(requests.incoming.length))}</span>
            </Link>
          )}
          {shownView === 'requests' && requests.incoming.length === 0 && <p className="px-4 py-3 text-sm text-muted-foreground">{C.noRequests}</p>}
          {shownView === 'requests' && requests.incoming.length > 0 && (
            <section aria-label={C.requests}>
              <h2 className={BAND}>{C.requests}</h2>
              <ul className="bg-white">{requestRows}</ul>
            </section>
          )}
          {shownView === 'requests' && requests.outgoing.length > 0 && (
            <section aria-label={C.sent}>
              <h2 className={BAND}>{C.sent}</h2>
              <ul className="bg-white">
                {requests.outgoing.map((r) => (
                  <li key={r.requestId} className="flex items-center gap-3 border-b px-4 py-3">
                    <Avatar name={r.person.name} photoUrl={r.person.photoUrl} size={44} shape="square" />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{r.person.name}</span>
                    <span className="text-xs text-muted-foreground">{CONNECT_COPY.pending}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {shownView === 'chat' && (
            current.length || past.length ? (
              <>
                {current.length > 0 && <ul aria-label={C.all} className="bg-white">{current.map(threadRow)}</ul>}
                {past.length > 0 && (
                  <section aria-label={C.past}>
                    <h2 className={BAND}>{C.past}</h2>
                    <ul className="bg-white">{past.map(threadRow)}</ul>
                  </section>
                )}
              </>
            ) : <p className="px-4 py-3 text-sm text-muted-foreground">{threads.length ? C.nothingHere : C.empty}</p>
          )}
        </>
      )}
    </div>
  )
}
