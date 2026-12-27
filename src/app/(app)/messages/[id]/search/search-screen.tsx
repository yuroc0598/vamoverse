"use client"
import { useRef, useState } from 'react'
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { EpBack } from '@/components/emerald/controls'
import { EP } from '@/components/emerald/styles'
import { cn } from '@/lib/utils'
import { BackLink } from '@/components/back-to-me'
import { MentionText } from '@/components/chat/mention-text'
import { Button } from '@/components/ui/button'
import { send } from '@/lib/client/actions'
import { searchMessages } from '@/api/sdk.gen'
import { appendHits, failurePhase, moreFailed, type Phase } from '@/lib/chat-search-state'
import { CHAT_SEARCH_COPY as C, searchHitHref } from '@/lib/chat-search'
import { ME_TABS_COPY } from '@/lib/format'
import { messageTime } from '@/lib/message-time'

export function SearchScreen({ threadId, threadTitle, chatBoundary, zone }: { threadId: string; threadTitle: string; chatBoundary: string | null; zone: string }) {
  const [draft, setDraft] = useState('')
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const submitted = useRef('')
  const run = useRef(0)
  const back = `/messages/${threadId}`

  async function search() {
    const q = draft.trim()
    if (!q) return
    const mine = ++run.current
    submitted.current = q
    setPhase({ kind: 'loading' })
    try {
      const page = await send(searchMessages, { path: { threadId }, body: { q, after: null }, headers: { 'X-Page-Session': chatBoundary } })
      if (run.current === mine) setPhase({ kind: 'results', hits: page.items, next: page.next, more: 'idle' })
    } catch (error) {
      if (run.current === mine) setPhase(failurePhase(error))
    }
  }

  async function more() {
    if (phase.kind !== 'results' || !phase.next || phase.more === 'loading') return
    const mine = ++run.current
    const { next, hits } = phase
    setPhase({ ...phase, more: 'loading' })
    try {
      const page = await send(searchMessages, { path: { threadId }, body: { q: submitted.current, after: next }, headers: { 'X-Page-Session': chatBoundary } })
      if (run.current !== mine) return
      setPhase({ kind: 'results', hits: appendHits(hits, page.items), next: page.next, more: 'idle' })
    } catch (error) {
      if (run.current !== mine) return
      setPhase(moreFailed(hits, next, error))
    }
  }

  if (phase.kind === 'ended') return <BackLink href="/messages" label={ME_TABS_COPY.chat} prefetch={false} />
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div data-ep-header className={cn(EP.hero, 'flex items-center gap-2 px-4 pb-[13px] pt-[calc(8px+env(safe-area-inset-top))]')}>
        <EpBack href={back} label={C.back} />
        <div className="min-w-0 flex-1">
          <h1 className={cn(EP.title.thread, '[overflow-wrap:anywhere]')}>{C.title}</h1>
          <p className={cn('truncate text-xs', EP.text.secondary)}>{threadTitle}</p>
        </div>
      </div>
      <form className="flex gap-2" role="search" autoComplete="off" onSubmit={(e) => { e.preventDefault(); void search() }}>
        <label htmlFor="chat-query" className="sr-only">{C.label}</label>
        <input id="chat-query" type="search" value={draft} placeholder={C.placeholder} maxLength={80} autoComplete="off" autoCorrect="off" spellCheck={false}
          onChange={(e) => setDraft(e.target.value)}
          className="min-h-11 min-w-0 flex-1 rounded-lg border border-[#d9d9dd] bg-white px-4 py-2.5 text-base sm:text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-500" />
        <Button type="submit" disabled={!draft.trim() || phase.kind === 'loading'}>{C.submit}</Button>
      </form>
      <div aria-live="polite">
        {phase.kind === 'idle' && <p className="px-1 text-sm text-muted-foreground">{C.idle}</p>}
        {phase.kind === 'loading' && <p role="status" className="px-1 text-sm text-muted-foreground">{C.searching}</p>}
        {phase.kind === 'unavailable' && <p role="alert" className="px-1 text-sm">{C.unavailable}</p>}
        {phase.kind === 'failed' && (
          <div role="alert" className="space-y-2 px-1">
            <p className="text-sm">{C.failed}</p>
            <Button variant="outline" onClick={() => void search()}>{C.tryAgain}</Button>
          </div>
        )}
        {phase.kind === 'results' && (phase.hits.length === 0
          ? <p className="px-1 text-sm text-muted-foreground">{C.none}</p>
          : (
            <>
              <ul className="divide-y overflow-hidden rounded-2xl border bg-white">
                {phase.hits.map((h) => (
                  <li key={h.messageId}>
                    <Link href={searchHitHref(threadId, h.messageId)} prefetch={false} data-log="chat.searchHit" className="flex min-h-12 items-center gap-2 px-4 py-3 hover:bg-gray-50">
                      <span className="min-w-0 flex-1">
                        <span className="block whitespace-pre-wrap break-words text-sm"><MentionText text={h.text} spans={h.mentionSpans} /></span>
                        <span className="block text-xs text-muted-foreground">{messageTime(h.sentAt, zone)}</span>
                      </span>
                      <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
                    </Link>
                  </li>
                ))}
              </ul>
              {phase.more === 'failed' && <p role="alert" className="mt-2 px-1 text-sm">{C.moreFailed}</p>}
              {phase.next && <Button variant="outline" className="mt-2 w-full" disabled={phase.more === 'loading'} onClick={() => void more()}>{phase.more === 'failed' ? C.tryAgain : C.more}</Button>}
            </>
          ))}
      </div>
    </div>
  )
}
