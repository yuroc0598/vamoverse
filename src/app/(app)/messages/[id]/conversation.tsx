"use client"
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Avatar } from '@/components/avatar'
import { Button } from '@/components/ui/button'
import { call, useCommand } from '@/lib/client/api'
import { MESSAGE_COPY, THREAD_COPY as C } from '@/lib/format'
import { cn } from '@/lib/utils'

export interface Item { id: string; kind: 'text' | 'system'; senderName: string; senderPhotoUrl: string | null; body: string; createdAt: string; mine: boolean; fromCoach: boolean }

const POLL_MS = 5000
const toItem = (m: Omit<Item, 'createdAt'> & { createdAt: Date | string }): Item => ({
  id: m.id, kind: m.kind, senderName: m.senderName, senderPhotoUrl: m.senderPhotoUrl, body: m.body, createdAt: new Date(m.createdAt).toISOString(), mine: m.mine, fromCoach: m.fromCoach,
})

export function Conversation({ threadId, initial, initialDraft = '', group, cantSend, replyPrivately }: {
  threadId: string; initial: Item[]; initialDraft?: string; group: boolean; cantSend: string | null; replyPrivately: { providerId: string; coach: string } | null
}) {
  const router = useRouter()
  const [messages, setMessages] = useState(initial)
  const [draft, setDraft] = useState(initialDraft)
  const send = useCommand('messages.send')
  const bottom = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const timer = setInterval(async () => {
      if (document.hidden) return
      const { messages: latest } = await call('messages.read', { threadId }).catch(() => ({ messages: null }))
      if (latest) setMessages(latest.map(toItem))
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [threadId])

  useEffect(() => { bottom.current?.scrollIntoView({ block: 'end' }) }, [messages.length])

  async function replyToCoach() {
    if (!replyPrivately) return
    try {
      const { threadId: direct } = await call('messages.start', { providerId: replyPrivately.providerId })
      router.push(`/messages/${direct}`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    }
  }

  return (
    <>
      <ol className="flex-1 space-y-3 overflow-y-auto rounded-2xl border bg-white p-4" aria-live="polite">
        {messages.length === 0 && <li className="text-center text-sm text-muted-foreground">{C.noMessages}</li>}
        {messages.map((m) => m.kind === 'system' ? (
          <li key={m.id} className="text-center text-xs text-muted-foreground">{m.body}</li>
        ) : (
          <li key={m.id} className={cn('flex items-end gap-2', m.mine ? 'justify-end' : 'justify-start')}>
            {group && !m.mine && <Avatar name={m.senderName} photoUrl={m.senderPhotoUrl} size={28} />}
            <span className={cn('flex max-w-[80%] flex-col', m.mine ? 'items-end' : 'items-start')}>
              {group && !m.mine && <span className="text-xs text-muted-foreground">{m.senderName}</span>}
              <span className={cn('whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm', m.mine ? 'bg-clay-500 text-white' : 'bg-gray-100')}>{m.body}</span>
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
        <form className="mt-3 flex gap-2 pb-3" onSubmit={async (e) => {
          e.preventDefault()
          const body = draft.trim()
          if (!body) return
          const sent = await send.run({ threadId, body })
          if (!sent) return
          setDraft('')
          setMessages((list) => [...list, toItem(sent)])
        }}>
          <label htmlFor="composer" className="sr-only">{C.message}</label>
          <textarea id="composer" rows={1} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={C.message}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.currentTarget.form?.requestSubmit() } }}
            className="min-h-11 flex-1 resize-none rounded-xl border px-4 py-2.5 text-base sm:text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-500" />
          <Button disabled={send.pending || !draft.trim()} data-log="chat.send">{C.send}</Button>
        </form>
      )}
    </>
  )
}
