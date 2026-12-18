import Link from 'next/link'
import { THREAD_COPY as C } from '@/lib/format'
import { threadDateLabel } from '@/lib/thread-dates'
import { cn } from '@/lib/utils'
import { EP } from '@/components/emerald/styles'

// Build 83 (F): the date banner at the top of a date-specific thread:
// the date, the thread title, and the way back to every date.
export function ThreadDateBanner({ date, title }: { date: string; title: string }) {
  return (
    <div className="mb-2 flex items-center gap-2 rounded-[10px] border border-emerald-pearl-jade-mint/60 bg-emerald-pearl-pearl-white px-3 py-2">
      <div className="min-w-0 flex-1">
        <b className={cn('block text-sm', EP.text.title)}>{threadDateLabel(date) ?? date}</b>
        <small className={cn('block truncate text-xs', EP.text.secondary)}>{title}</small>
      </div>
      <Link href="/messages" data-log="chat.allDates"
        className="flex min-h-11 shrink-0 items-center text-sm font-semibold text-emerald-pearl-emerald-green">{C.allDates}</Link>
    </div>
  )
}
