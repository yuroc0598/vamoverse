"use client"
import { useState } from 'react'
import { Avatar } from '@/components/avatar'
import { MentionText } from '@/components/chat/mention-text'
import { Sheet } from '@/components/sheet'
import { Button } from '@/components/ui/button'
import { GROUP_DETAILS_COPY as C } from '@/lib/format'
import { clampPinIndex, nextPinIndex, pinCounter } from '@/lib/group-pins'
import { formatDateTime } from '@/lib/time'
import { usePins } from './pins-context'

export function PinBar({ timeZone }: { timeZone: string }) {
  const { items } = usePins()
  const [index, setIndex] = useState(0)
  const [open, setOpen] = useState(false)
  if (!items.length) return null
  const at = clampPinIndex(index, items.length)
  const pin = items[at]
  return (
    <div className="mb-3 flex items-center gap-1 rounded-[11px] bg-emerald-pearl-pearl-white px-[9px] text-emerald-pearl-text-on-white" data-pinbar>
      <button type="button" onClick={() => setOpen(true)} data-log="chat.pin.open"
        className="flex min-h-11 min-w-0 flex-1 items-center gap-[5px] text-left text-sm">
        <Avatar name={pin.author.label} photoUrl={pin.author.photoUrl} size={22} />
        <span className="min-w-0 flex-1 truncate"><MentionText text={pin.text} spans={pin.mentionSpans} /></span>
      </button>
      {items.length > 1 && (
        <>
          <button type="button" aria-label={C.prevPin} disabled={at === 0} onClick={() => setIndex(at - 1)} data-log="chat.pin.prev"
            className="flex min-h-11 shrink-0 items-center whitespace-nowrap text-sm font-medium tabular-nums text-emerald-pearl-emerald-green disabled:opacity-40">‹</button>
          <button type="button" aria-label={C.nextPin} disabled={at === items.length - 1} onClick={() => setIndex(nextPinIndex(at, items.length))} data-log="chat.pin.next"
            className="flex min-h-11 shrink-0 items-center whitespace-nowrap text-sm font-medium tabular-nums text-emerald-pearl-emerald-green disabled:opacity-40">{pinCounter(C.pinOf, at, items.length)}</button>
        </>
      )}
      <Sheet title={C.pinnedMessage} open={open} onClose={() => setOpen(false)}>
        <div className="space-y-3">
          <div className="rounded-xl border bg-white p-3">
            <div className="mb-2 flex items-center gap-2">
              <Avatar name={pin.author.label} photoUrl={pin.author.photoUrl} size={32} />
              <b className="text-sm">{pin.author.label}</b>
            </div>
            <p className="whitespace-pre-wrap text-sm"><MentionText text={pin.text} spans={pin.mentionSpans} /></p>
            <small className="mt-2 block text-xs text-emerald-pearl-readable">{formatDateTime(pin.sentAt, timeZone)}</small>
          </div>
          <Button variant="secondary" className="w-full" onClick={() => setOpen(false)}>{C.backToChat}</Button>
        </div>
      </Sheet>
    </div>
  )
}
