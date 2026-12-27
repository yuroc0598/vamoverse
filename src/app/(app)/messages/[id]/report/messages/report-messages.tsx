"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { epButton } from '@/components/emerald/styles'
import { send } from '@/lib/client/actions'
import { ask } from '@/lib/client/ask'
import { reportThread } from '@/api/sdk.gen'
import { PERSON_REPORT_COPY as C, THREAD_INFO_COPY as I } from '@/lib/format'
import { messageTime } from '@/lib/message-time'
import { cn } from '@/lib/utils'

type Item = { id: string; body: string; senderName: string; createdAt: string; mine: boolean }

export function ReportMessages({ threadId, reason, name, first, items, zone, initial = [], chatBoundary, sentCopy }: { threadId: string; reason: string; name: string; first: string; items: Item[]; zone: string; initial?: string[]; chatBoundary: string | null; sentCopy: string }) {
  const router = useRouter()
  const [picked, setPicked] = useState<string[]>(initial)
  const [sending, setSending] = useState(false)
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
  const peerCount = picked.filter((id) => items.find((m) => m.id === id && !m.mine)).length
  const ready = peerCount > 0

  async function submit() {
    if (!ready || sending) return
    if (!(await ask(C.sendBody.replace('{name}', name), C.send, C.sendTitle))) return
    setSending(true)
    try {
      await send(reportThread, { path: { threadId }, body: { reason, evidenceMessageIds: picked }, headers: { 'X-Page-Session': chatBoundary } })
      toast.success(sentCopy)
      router.push(`/messages/${threadId}?reported=1`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      setSending(false)
    }
  }

  return (
    <div className="flex min-h-[60dvh] flex-col space-y-4">
      <p className="px-1 text-sm">{C.selectHint}</p>
      <ul className="flex-1 space-y-2">
        {items.map((m) => {
          const on = picked.includes(m.id)
          return (
            <li key={m.id} className={'rounded-2xl border bg-white px-4 py-3'}>
              <label className="flex cursor-pointer items-start gap-3">
                <input type="checkbox" checked={on} onChange={() => toggle(m.id)} data-log="report.pick"
                  className="mt-1 h-5 w-5 shrink-0 accent-emerald-pearl-emerald-green" />
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-emerald-pearl-readable">{m.mine ? I.you : m.senderName} · {messageTime(m.createdAt, zone)}</span>
                  <span className="block truncate text-sm">{m.body}</span>
                </span>
              </label>
            </li>
          )
        })}
      </ul>
      <div className="sticky bottom-[var(--tab-bar-height,calc(62px+env(safe-area-inset-bottom)))] space-y-2 bg-emerald-pearl-pure-white py-2 md:bottom-0">
        <p className="text-sm text-emerald-pearl-readable">{ready ? C.selected.replace('{n}', String(picked.length)) : C.selectNone.replace('{name}', first)}</p>
        <button type="button" disabled={!ready || sending} onClick={() => void submit()} data-log="report.send"
          className={cn(epButton({ surface: 'sheet', variant: 'destructiveFilled' }), 'w-full disabled:opacity-40')}>{C.send}</button>
      </div>
    </div>
  )
}
