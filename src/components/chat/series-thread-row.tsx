"use client"
import { useEffect, useState } from 'react'
import { send } from '@/lib/client/actions'
import { listThreadDates } from '@/api/sdk.gen'
import { listThreadDatesFull } from '@/lib/chat-actions'
import type { Thread, ThreadDate } from '@/api/types.gen'
import Link from 'next/link'
import { ThreadRowBody } from '@/components/chat/thread-row-body'
import { ThreadDateRows, type DateRow } from '@/components/chat/thread-date-rows'
import { PinnedHandle } from '@/components/chat/pinned-handle'
import { SwipeRow, type RowAction } from '@/components/chat/swipe-row'
import { chatEventDayList } from '@/lib/chat-event-dates'
import { comingDateCount, dateChatMode, datesToggleLabel, visibleDateRows } from '@/lib/date-chats'
import { cn } from '@/lib/utils'

export function SeriesThreadRow({ thread, title, line, timeZone, now, chatBoundary, needsAnswer, busy, swipe, pin, sessionStartsAt, sessionEndsAt, sessionTimezone, linkRow, active = false, sender = null }: {
  thread: Thread
  title: string
  line: string | null
  timeZone: string
  now: Date
  chatBoundary: string | null
  needsAnswer: boolean
  busy: boolean
  swipe: { left: RowAction; right: RowAction }
  pin: { pinned: boolean; pinnedIds: string[]; onMovePin: (threadId: string, beforeThreadId: string | null) => void; onUnpin: (threadId: string) => void; onDropPin: (e: React.DragEvent, targetId: string) => void } | null
  sessionStartsAt: string | null
  sessionEndsAt: string | null
  sessionTimezone: string | null; active?: boolean; sender?: string | null
  linkRow: React.ReactNode
}) {
  const [dates, setDates] = useState<DateRow[] | null>(null)
  const [chat, setChat] = useState<'one' | 'dates' | undefined>(undefined)
  const [archivedCount, setArchivedCount] = useState(0)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    let live = true
    void send(listThreadDates, { path: { threadId: thread.id }, headers: { 'X-Page-Session': chatBoundary } })
      .then((out) => {
        if (!live) return
        setDates(((out as unknown as { dates?: ThreadDate[] }).dates ?? []) as DateRow[])
        setChat((out as unknown as { chat?: 'one' | 'dates' }).chat)
      }, () => { if (live) setDates([]) })
    return () => { live = false }
  }, [thread.id, chatBoundary])
  useEffect(() => {
    if (!open) return
    let live = true
    void send(listThreadDatesFull, { path: { threadId: thread.id }, query: { archived: true }, headers: { 'X-Page-Session': chatBoundary } })
      .then((out) => { if (live) setArchivedCount(out.dates.length) }, () => undefined)
    return () => { live = false }
  }, [open, thread.id, chatBoundary])
  const visible = dates ? visibleDateRows(dates) : []
  const isEvent = thread.kind === 'event'
  const expandable = !isEvent && dates !== null && dateChatMode(chat, dates) === 'dates' && visible.length > 0
  const coming = comingDateCount(dates ?? [])
  const wrap = (row: React.ReactNode) => (
    <SwipeRow left={swipe.left} right={swipe.right} tone="emerald">
      <div className={cn(pin?.pinned && 'flex items-center gap-1', pin?.pinned && active && 'bg-[#E8F6EF] shadow-[inset_3px_0_0_#4F7463]')}
        onDragOver={pin?.pinned ? (e) => e.preventDefault() : undefined}
        onDrop={pin?.pinned && pin ? (e) => pin.onDropPin(e, thread.id) : undefined}>
        {row}
        {pin?.pinned && pin && <PinnedHandle title={thread.title} threadId={thread.id} pinnedIds={pin.pinnedIds} onMove={pin.onMovePin} onUnpin={pin.onUnpin} />}
      </div>
    </SwipeRow>
  )
  if (isEvent) {
    const dayList = dates ? chatEventDayList(dates.map((d) => d.date)) : null
    return <>{wrap(
      <Link href={`/messages/${thread.id}`} data-log="chat.open" className={cn('flex min-h-[74px] items-center gap-3 py-2 hover:bg-emerald-pearl-pearl-white focus-visible:bg-emerald-pearl-pearl-white', pin?.pinned && 'min-w-0 flex-1 bg-[#E8F6EF]', !pin?.pinned && active && 'bg-[#E8F6EF] shadow-[inset_3px_0_0_#4F7463]', busy && 'opacity-60')}>
        <ThreadRowBody thread={thread} title={title} line={line} timeZone={timeZone} now={now} needsAnswer={needsAnswer} datesBadge={dayList} sender={sender} pinned={pin?.pinned ?? false} />
      </Link>,
    )}</>
  }
  if (!expandable) return <>{wrap(linkRow)}</>
  return (
    <>
      {wrap(
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} data-log="chat.dates.toggle"
          className={cn('flex min-h-[74px] w-full items-center gap-3 py-2 text-left hover:bg-emerald-pearl-pearl-white focus-visible:bg-emerald-pearl-pearl-white', pin?.pinned && 'min-w-0 flex-1 bg-[#E8F6EF]', !pin?.pinned && active && 'bg-[#E8F6EF] shadow-[inset_3px_0_0_#4F7463]', busy && 'opacity-60')}>
          <ThreadRowBody thread={thread} title={title} line={line} timeZone={timeZone} now={now} needsAnswer={needsAnswer} datesBadge={`${datesToggleLabel(coming)} ${open ? '▴' : '▾'}`} sender={sender} pinned={pin?.pinned ?? false} />
        </button>,
      )}
      {open && (
        <ThreadDateRows threadId={thread.id} chatBoundary={chatBoundary} sessionStartsAt={sessionStartsAt} sessionEndsAt={sessionEndsAt} sessionTimezone={sessionTimezone}
          dates={visible} archivedCount={archivedCount} seriesThreadId={thread.id} generalSub={line} seriesUnread={thread.unread} />
      )}
    </>
  )
}
