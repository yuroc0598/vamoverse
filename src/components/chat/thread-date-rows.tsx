"use client"
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronRight } from 'lucide-react'
import { send } from '@/lib/client/actions'
import { listThreadDates, startThread } from '@/api/sdk.gen'
import type { ThreadDate } from '@/api/types.gen'
import { isCivilDate, threadDateLabel, threadDateTimeRange, threadSessionCivilDate } from '@/lib/thread-dates'
import { THREAD_COPY } from '@/lib/format'

// Build 83 (F): per-date rows under a series thread. Dates come from the
// thread's own series (messages.threadDates); until that command lands the
// read fails and no rows render. A row with a thread opens that date's chat;
// a lesson date with no thread yet starts it (server-gated per-date chat).
async function readDates(threadId: string, chatBoundary: string | null): Promise<ThreadDate[]> {
  try {
    const out = await send(listThreadDates, { path: { threadId }, headers: { 'X-Page-Session': chatBoundary } })
    const dates = Array.isArray(out?.dates) ? out.dates : []
    return dates.filter((d) => d && isCivilDate(d.date))
  } catch {
    return []
  }
}

export function ThreadDateRows({ threadId, chatBoundary, sessionStartsAt, sessionEndsAt, sessionTimezone }: {
  threadId: string; chatBoundary: string | null; sessionStartsAt?: string | null; sessionEndsAt?: string | null; sessionTimezone?: string | null
}) {
  const router = useRouter()
  const [dates, setDates] = useState<ThreadDate[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const sessionDate = threadSessionCivilDate(sessionStartsAt, sessionTimezone)
  useEffect(() => {
    let live = true
    void readDates(threadId, chatBoundary).then((rows) => { if (live) setDates(rows) })
    return () => { live = false }
  }, [threadId, chatBoundary])
  if (!dates || dates.length === 0) return null

  const startDate = async (date: string, sessionId: string) => {
    setBusy(date)
    try {
      const out = await send(startThread, { body: { sessionId }, headers: { 'X-Page-Session': chatBoundary } })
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
