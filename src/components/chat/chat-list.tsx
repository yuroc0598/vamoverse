"use client"
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronLeft, ChevronRight, Users } from 'lucide-react'
import { toast } from 'sonner'
import { Avatar } from '@/components/avatar'
import { SwipeRow, type RowAction } from '@/components/chat/swipe-row'
import { Button } from '@/components/ui/button'
import { call } from '@/lib/client/api'
import { CHAT_LABELS, CHAT_LIST_COPY as C, CONNECT_COPY } from '@/lib/format'
import { chatTime } from '@/lib/time'
import { cn } from '@/lib/utils'
import type { CommandOutput } from '@/server/commands/registry'

type Thread = CommandOutput<'messages.threads'>[number]
type Requests = CommandOutput<'connections.requests'>
type Found = CommandOutput<'messages.search'>
type View = 'chat' | 'requests'

const REQUESTS_HREF = '/messages?view=requests'

const isGroup = (t: Thread) => t.kind !== 'direct' && t.kind !== 'pair'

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
    const group = isGroup(t)
    const line = group ? (t.subtitle ?? t.lastMessage) : (t.lastMessage ?? t.subtitle)
    const { left, right } = actionsFor(t)
    return (
      <SwipeRow key={t.id} left={left} right={right}>
        <Link href={`/messages/${t.id}`} data-log="chat.open" className={cn('flex min-h-16 items-center gap-3 px-4 py-3 hover:bg-gray-50', busy === t.id && 'opacity-60')}>
          <Avatar name={t.title} photoUrl={group ? null : t.photoUrl} size={44} />
          <span className="min-w-0 flex-1">
            <span className={cn('block truncate text-sm', t.unread ? 'font-bold' : 'font-medium')}>{t.title}</span>
            <span className="block truncate text-xs text-muted-foreground">{line ?? C.noMessages}</span>
          </span>
          <span className="flex shrink-0 flex-col items-end gap-1">
            {t.lastMessageAt && <span className="text-xs text-muted-foreground">{chatTime(t.lastMessageAt, timeZone)}</span>}
            {t.unread > 0 && <span className="rounded-full bg-red-600 px-1.5 text-[11px] font-bold leading-4 text-white">{t.unread}</span>}
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        </Link>
      </SwipeRow>
    )
  }

  const requestRows = requests.incoming.map((r) => (
    <li key={r.requestId} className="flex items-center gap-3 px-4 py-3">
      <Link href={`/messages/requests/${r.requestId}`} className="flex min-w-0 flex-1 items-center gap-3" data-log="chat.openRequest">
        <Avatar name={r.person.name} photoUrl={r.person.photoUrl} size={44} />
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
  const hasRequests = requests.incoming.length > 0 || requests.outgoing.length > 0
  const shownView: View = view === 'requests' && hasRequests ? 'requests' : 'chat'
  const staleRequests = view === 'requests' && !hasRequests

  useEffect(() => {
    if (staleRequests) router.replace('/messages')
  }, [staleRequests, router])

  return (
    <div className="space-y-4">
      <div role="search">
        <label htmlFor="chat-search" className="sr-only">{C.search}</label>
        <input id="chat-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={C.search}
          className="h-11 w-full rounded-xl border px-4 text-base sm:text-sm" />
      </div>
      {found ? (
        <>
          {found.threads.length > 0 && <ul className="divide-y">{found.threads.map(threadRow)}</ul>}
          {found.people.length > 0 && (
            <section aria-label={C.people}>
              <h2 className="mb-2 px-1 text-sm font-semibold text-muted-foreground">{C.people}</h2>
              <ul className="divide-y">
                {found.people.map((p) => (
                  <li key={`${p.name}:${p.username ?? ''}:${p.playerId ?? ''}`}>
                    <button type="button" data-log="chat.startFromSearch" disabled={busy !== null}
                      onClick={() => run('start', async () => { const { threadId } = await call('messages.start', p.target); router.push(`/messages/${threadId}`) })}
                      className="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left hover:bg-gray-50">
                      <Avatar name={p.name} size={40} />
                      <span className="min-w-0"><span className="block truncate text-sm font-medium">{p.name}</span>{p.username && <span className="block text-xs text-muted-foreground">@{p.username}</span>}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {!found.threads.length && !found.people.length && <p className="px-1 text-sm text-muted-foreground">{C.nothingHere}</p>}
        </>
      ) : (
        <>
          {shownView === 'chat' && hasRequests && (
            <Link href={REQUESTS_HREF} data-log="chat.requestsRow"
              className="flex min-h-14 w-full items-center gap-3 rounded-xl px-1 py-2 text-left hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-500">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-clay-50 text-clay-500"><Users className="h-5 w-5" aria-hidden /></span>
              <span className="min-w-0 flex-1 text-sm font-semibold">{requests.incoming.length ? C.requestsRow.replace('{n}', String(requests.incoming.length)) : C.requests}</span>
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            </Link>
          )}
          {shownView === 'requests' && (
            <Link href="/messages" data-log="chat.requestsBack" className="-my-1 -ml-1 flex min-h-11 w-fit items-center gap-0.5 pr-3 text-sm font-medium text-clay-600 hover:underline">
              <ChevronLeft className="h-4 w-4" aria-hidden /> {C.back}
            </Link>
          )}
          {shownView === 'requests' && requests.incoming.length > 0 && (
            <section aria-label={C.requests}>
              <h2 className="mb-2 px-1 text-sm font-semibold text-muted-foreground">{C.requests}</h2>
              <ul className="divide-y">{requestRows}</ul>
            </section>
          )}
          {shownView === 'requests' && requests.outgoing.length > 0 && (
            <section aria-label={C.sent}>
              <h2 className="mb-2 px-1 text-sm font-semibold text-muted-foreground">{C.sent}</h2>
              <ul className="divide-y">
                {requests.outgoing.map((r) => (
                  <li key={r.requestId} className="flex items-center gap-3 px-4 py-3">
                    <Avatar name={r.person.name} photoUrl={r.person.photoUrl} size={44} />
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
                {current.length > 0 && <ul aria-label={C.all} className="divide-y">{current.map(threadRow)}</ul>}
                {past.length > 0 && (
                  <section aria-label={C.past}>
                    <h2 className="mb-2 px-1 text-sm font-semibold text-muted-foreground">{C.past}</h2>
                    <ul className="divide-y">{past.map(threadRow)}</ul>
                  </section>
                )}
              </>
            ) : <p className="px-1 text-sm text-muted-foreground">{threads.length ? C.nothingHere : C.empty}</p>
          )}
        </>
      )}
    </div>
  )
}
