import Link from 'next/link'
import { threadDateLabel } from '@/lib/thread-dates'
import { cn } from '@/lib/utils'
import { EP } from '@/components/emerald/styles'

export function ThreadDateBanner({ date, range, seriesThreadId, juniors = false }: { date: string; range: string | null; seriesThreadId: string | null; juniors?: boolean }) {
  const label = threadDateLabel(date) ?? date
  return (
    <div className="mb-2 rounded-[10px] border border-emerald-pearl-jade-mint/60 bg-emerald-pearl-pearl-white px-3 py-2">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <b className={cn('block text-sm', EP.text.title)}>{range ? `${label} · ${range}` : label}</b>
          <small className={cn('block truncate text-xs', EP.text.secondary)}>{juniors ? 'Only families booked on this date.' : 'Only players booked on this date.'}</small>
        </div>
        {seriesThreadId && (
          <Link href={`/messages/${seriesThreadId}`} data-log="chat.openGeneral"
            className="flex min-h-11 shrink-0 items-center text-sm font-semibold text-emerald-pearl-emerald-green">General chat</Link>
        )}
      </div>
    </div>
  )
}
