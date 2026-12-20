"use client"
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronRight } from 'lucide-react'
import { call } from '@/lib/client/api'
import { isCivilDate, threadDateLabel, threadDateTimeRange, threadSessionCivilDate, type ThreadDate } from '@/lib/thread-dates'
import { THREAD_COPY } from '@/lib/format'

// Build 83 (F): per-date rows under a series thread. Dates come from the
// thread's own series (messages.threadDates); until that command lands the
// read fails and no rows render. A row with a thread opens that date's chat;
// a lesson date with no thread yet starts it (server-gated per-date chat).
async function readDates(threadId: string): Promise<ThreadDate[]> {
  try {
    const out = await (call as unknown as (name: string, input: { threadId: string }) => Promise<{ dates: ThreadDate[] }>)('messages.threadDates', { threadId })
    const dates = Array.isArray(out?.dates) ? out.dates : []
    return dates.filter((d) => d && isCivilDate(d.date))
  } catch {
    return []
  }
}

export function ThreadDateRows({ threadId, sessionStartsAt, sessionEndsAt, sessionTimezone }: {
  threadId: string; sessionStartsAt?: string | null; sessionEndsAt?: string | null; sessionTimezone?: string | null
}) {
  const router = useRouter()
  const [dates, setDates] = useState<ThreadDate[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  // Web contract: the thread's session times fill a missing time only on
  // the expanded row for that session's own date; other rows stay date-only.
  const sessionDate = threadSessionCivilDate(sessionStartsAt, sessionTimezone)
  useEffect(() => {
    let live = true
    void readDates(threadId).then((rows) => { if (live) setDates(rows) })
    return () => { live = false }
  }, [threadId])
  if (!dates || dates.length === 0) return null

  const startDate = async (date: string, sessionId: string) => {
    setBusy(date)
    try {
      const out = await (call as unknown as (name: string, input: { sessionId: string }) => Promise<{ threadId: string }>)('messages.start', { sessionId })
      router.push(`/messages/${out.threadId}?date=${date}`)
    } catch {
      setBusy(null)
    }
  }

  return (
    <ul aria-label="Lesson dates" className="ml-[66px] border-l-2 border-emerald-pearl-jade-mint/60 pl-2">
      {dates.map((d) => {
        const label = threadDateLabel(d.date) ?? d.date
        const forSession = sessionDate !== null && d.date === sessionDate
        const range = threadDateTimeRange(forSession ? (d.startsAt ?? sessionStartsAt ?? null) : d.startsAt, forSession ? (d.endsAt ?? sessionEndsAt ?? null) : d.endsAt, forSession ? (d.timezone ?? sessionTimezone ?? null) : d.timezone)
        const title = range ? `${label} · ${range}` : label
        // HOLD-83: per-date preview when the route provides it; the empty
        // line until then (never blank, never a bare date once provided).
        const sub = d.preview?.trim() ? d.preview : THREAD_COPY.noMessages
        return (
          <li key={d.date}>
            {d.threadId ? (
              <Link href={`/messages/${d.threadId}?date=${d.date}`} data-log="chat.openDate"
                className="flex min-h-11 w-full items-center gap-2 py-1 text-left text-sm">
                <span className="min-w-0 flex-1 truncate font-medium text-emerald-pearl-text-on-white">{title}<span className="block truncate text-xs font-normal text-emerald-pearl-readable">{sub}</span></span>
                <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-emerald-pearl-readable" />
              </Link>
            ) : d.sessionId ? (
              <button type="button" disabled={busy !== null} data-log="chat.startDate"
                onClick={() => void startDate(d.date, d.sessionId!)}
                className="flex min-h-11 w-full items-center gap-2 py-1 text-left text-sm disabled:opacity-60">
                <span className="min-w-0 flex-1 truncate font-medium text-emerald-pearl-text-on-white">{busy === d.date ? 'Opening…' : title}<span className="block truncate text-xs font-normal text-emerald-pearl-readable">{sub}</span></span>
                <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-emerald-pearl-readable" />
              </button>
            ) : (
              <span className="flex min-h-11 w-full items-center py-1 text-sm text-emerald-pearl-readable">{title}<span className="block truncate text-xs">{sub}</span></span>
            )}
          </li>
        )
      })}
    </ul>
  )
}
