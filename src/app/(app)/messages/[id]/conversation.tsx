"use client"
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { AvatarTap } from '@/components/chat/avatar-tap'
import { Button } from '@/components/ui/button'
import { useThreadSurface } from '@/components/chat/thread-surface'
import { call } from '@/lib/client/api'
import { MESSAGE_COPY, THREAD_COPY as C } from '@/lib/format'
import { resolveTap, tapPhoto } from '@/lib/photo-tap'
import { runWhileLive } from '@/lib/surface-life'
import { isSessionChanged, startThreadPolling, type ThreadPollHandle } from '@/lib/thread-poll'
import { cn } from '@/lib/utils'

export interface Item { id: string; kind: 'text' | 'system'; senderName: string; senderPhotoUrl: string | null; body: string; createdAt: string; mine: boolean; fromCoach: boolean; senderShownAs: unknown; senderProfile: unknown }

const POLL_MS = 5000
const toItem = (m: Omit<Item, 'createdAt'> & { createdAt: Date | string }): Item => ({
  id: m.id, kind: m.kind, senderName: m.senderName, senderPhotoUrl: m.senderPhotoUrl, body: m.body, createdAt: new Date(m.createdAt).toISOString(), mine: m.mine, fromCoach: m.fromCoach,
  senderShownAs: m.senderShownAs, senderProfile: m.senderProfile,
})

export function Conversation({ threadId, chatBoundary, initial, initialDraft = '', group, cantSend, replyPrivately }: {
  threadId: string; chatBoundary: string | null; initial: Item[]; initialDraft?: string; group: boolean; cantSend: string | null; replyPrivately: { providerId: string; coach: string } | null
}) {
  const router = useRouter()
  const [messages, setMessages] = useState(initial)
  const [draft, setDraft] = useState(initialDraft)
  const [denied, setDenied] = useState(false)
  const [sending, setSending] = useState(false)
  const surface = useThreadSurface()
  const poll = useRef<ThreadPollHandle | null>(null)
  const bottom = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const handle = startThreadPolling({
      threadId,
      chatBoundary,
      intervalMs: POLL_MS,
      read: (id, boundary) => call('messages.read', { threadId: id, chatBoundary: boundary }),
      isHidden: () => document.hidden,
      onMessages: (latest) => setMessages(latest.map(toItem)),
      onDenied: () => {
        setMessages([])
        setDenied(true)
        router.refresh()
      },
      onSessionChanged: () => surface.invalidate(),
    })
    poll.current = handle
    return () => {
      handle.stop()
      if (poll.current === handle) poll.current = null
    }
  }, [threadId, chatBoundary, router, surface])

  async function submit() {
    const body = draft.trim()
    const handle = poll.current
    if (!body || !handle) return
    const current = () => poll.current === handle && handle.live()
    setSending(true)
    try {
      const sent = await call('messages.send', { threadId, body, chatBoundary })
      if (!current()) return
      setDraft('')
      setMessages((list) => [...list, toItem(sent)])
    } catch (error) {
      if (isSessionChanged(error)) return handle.invalidate()
      if (!current()) return
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setSending(false)
    }
  }

  useEffect(() => { bottom.current?.scrollIntoView({ block: 'end' }) }, [messages.length])

  async function replyToCoach() {
    if (!replyPrivately) return
    await runWhileLive(surface.live, () => call('messages.start', { providerId: replyPrivately.providerId }), {
      onSuccess: ({ threadId: direct }) => router.push(`/messages/${direct}`),
      onError: (error) => toast.error(error instanceof Error ? error.message : 'Something went wrong.'),
    })
  }

  if (denied) return null
  return (
    <>
      <ol className="flex-1 space-y-3 overflow-y-auto rounded-lg border bg-muted p-4" aria-live="polite">
        {messages.length === 0 && <li className="text-center text-sm text-muted-foreground">{C.noMessages}</li>}
        {messages.map((m) => m.kind === 'system' ? (
          <li key={m.id} className="text-center text-xs text-muted-foreground">{m.body}</li>
        ) : (
          <li key={m.id} className={cn('flex items-end gap-2', m.mine ? 'justify-end' : 'justify-start')}>
            {group && !m.mine && <AvatarTap action={resolveTap({ shownAs: m.senderShownAs, profile: m.senderProfile, mine: m.mine, row: m.kind, name: m.senderName, from: `/messages/${threadId}` })} name={m.senderName} photoUrl={tapPhoto(m.senderShownAs, m.senderPhotoUrl)} size={28} />}
            <span className={cn('flex max-w-[80%] flex-col', m.mine ? 'items-end' : 'items-start')}>
              {group && !m.mine && <span className="text-xs text-muted-foreground">{m.senderName}</span>}
              <span className={cn('whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm', m.mine ? 'bg-clay-500 text-white' : 'border bg-white')}>{m.body}</span>
            </span>
          </li>
        ))}
        <div ref={bottom} />
      </ol>
      {cantSend ? (
        <p className="mt-3 pb-3 text-center text-sm text-muted-foreground">{cantSend}</p>
      ) : replyPrivately ? (
        <div className="mt-3 space-y-2 pb-3 text-center">
          <p className="text-sm text-muted-foreground">{MESSAGE_COPY.announcement.replace('{coach}', replyPrivately.coach)}</p>
          <Button variant="outline" onClick={replyToCoach} data-log="chat.replyPrivately">{C.replyPrivately.replace('{coach}', replyPrivately.coach)}</Button>
        </div>
      ) : (
        <form className="mt-3 flex gap-2 pb-3" onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}>
          <label htmlFor="composer" className="sr-only">{C.message}</label>
          <textarea id="composer" rows={1} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={C.message}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.currentTarget.form?.requestSubmit() } }}
            className="min-h-11 flex-1 resize-none rounded-lg border border-[#d9d9dd] bg-white px-4 py-2.5 text-base sm:text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-500" />
          <Button disabled={sending || !draft.trim()} data-log="chat.send">{C.send}</Button>
        </form>
      )}
    </>
  )
}
