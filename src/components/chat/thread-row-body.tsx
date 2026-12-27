import { BellOff } from 'lucide-react'
import { EP } from '@/components/emerald/styles'
import { EventDatesBadge } from '@/components/chat/event-dates-badge'
import { AnswerDot } from '@/components/chat/answer-dot'
import { ThreadThumb } from '@/components/chat/thread-thumb'
import type { Thread } from '@/api/types.gen'
import { CHAT_LIST_COPY as C } from '@/lib/format'
import { chatTime } from '@/lib/time'
import { cn } from '@/lib/utils'

export function ThreadRowBody({ thread, title, line, timeZone, now, needsAnswer, datesBadge, sender, pinned = false, chatBoundary }: {
  thread: Thread
  title: string
  line: string | null
  timeZone: string
  now: Date
  needsAnswer: boolean
  datesBadge?: string | null; sender?: string | null; pinned?: boolean; chatBoundary?: string | null
}) {
  return (
    <>
      <span className="relative shrink-0">
        <ThreadThumb thread={thread} />
        {thread.unread > 0 && <span className="absolute -right-1.5 -top-[5px] grid h-[17px] min-w-[17px] place-items-center rounded-full border border-white bg-emerald-pearl-alert-red px-1 text-[10px] font-bold leading-[15px] text-white">{thread.unread}</span>}
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn('block text-[15.68px] leading-[1.35] line-clamp-2', EP.text.title, thread.unread ? 'font-[760]' : 'font-semibold')}>{title}</span>
        <span className={cn('block text-[13px] leading-[1.45] line-clamp-2', EP.text.secondary)}>{sender ? <b className="font-semibold">{sender}: </b> : null}{line ?? C.noMessages}</span>
      </span>
      <span className={cn('flex shrink-0 flex-col items-end gap-1 self-stretch text-[11px] tabular-nums', EP.text.secondary)}>
        {!pinned && thread.lastMessageAt && <span>{chatTime(thread.lastMessageAt, timeZone, now)}</span>}
        {needsAnswer && <AnswerDot className="mt-1 block" />}
        {thread.muted && <BellOff className="h-[13px] w-[13px]" aria-label={C.mutedLabel} role="img" />}
        {datesBadge ? <span className="font-semibold">{datesBadge}</span>
          : thread.kind === 'event' && chatBoundary !== undefined ? <EventDatesBadge threadId={thread.id} chatBoundary={chatBoundary} /> : null}
      </span>
    </>
  )
}
