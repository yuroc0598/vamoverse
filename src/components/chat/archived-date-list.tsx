import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import type { ThreadDateFull } from '@/lib/chat-actions'
import { isCivilDate, threadDateLabel, threadDateTimeRange } from '@/lib/thread-dates'
import { THREAD_COPY } from '@/lib/format'

export function ArchivedDateList({ dates }: { dates: ThreadDateFull[] }) {
  const rows = dates.filter((d) => d && isCivilDate(d.date))
  if (rows.length === 0) return <p className="px-1 py-3 text-sm text-emerald-pearl-readable">No archived chats.</p>
  return (
    <ul aria-label="Archived chats" className="divide-y divide-emerald-pearl-jade-mint/30">
      {rows.map((d) => {
        const label = threadDateLabel(d.date) ?? d.date
        const range = threadDateTimeRange(d.startsAt, d.endsAt, d.timezone)
        const title = range ? `${label} · ${range}` : label
        const sub = d.preview?.trim() ? d.preview : THREAD_COPY.noMessages
        const body = (
          <span className="min-w-0 flex-1 truncate font-medium text-emerald-pearl-text-on-white">{title}<span className="block truncate text-xs font-normal text-emerald-pearl-readable">{sub}</span></span>
        )
        return (
          <li key={d.date}>
            {d.threadId ? (
              <Link href={`/messages/${d.threadId}?date=${d.date}`} data-log="chat.openArchivedDate"
                className="flex min-h-11 w-full items-center gap-2 py-1 text-left text-sm">
                {body}
                <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-emerald-pearl-readable" />
              </Link>
            ) : (
              <span className="flex min-h-11 w-full items-center py-1 text-sm text-emerald-pearl-readable">{body}</span>
            )}
          </li>
        )
      })}
    </ul>
  )
}
