"use client"
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronRight } from 'lucide-react'
import { send } from '@/lib/client/actions'
import { listThreadDates, startThread } from '@/api/sdk.gen'
import type { ThreadDate } from '@/api/types.gen'
import { isCivilDate, threadDateLabel, threadDateTimeRange, threadSessionCivilDate } from '@/lib/thread-dates'
import { CHAT_LIST_COPY, THREAD_COPY } from '@/lib/format'

export type DateRow = ThreadDate & { archived?: boolean; past?: boolean }

export function generalUnread(seriesUnread: number | null | undefined, dates: { unread?: number | null }[]): number {
  const rest = (seriesUnread ?? 0) - dates.reduce((s, d) => s + (d.unread ?? 0), 0)
  return rest > 0 ? rest : 0
}

function UnreadPip({ count }: { count: number }) {
  if (count <= 0) return null
  return <span role="img" aria-label={`${count} unread`} className="grid h-[17px] min-w-[17px] shrink-0 place-items-center rounded-full bg-emerald-pearl-alert-red px-1 text-[10px] font-bold leading-[15px] text-white">{count > 99 ? '99+' : count}</span>
}

async function readDates(threadId: string, chatBoundary: string | null): Promise<DateRow[]> {
  try {
    const out = await send(listThreadDates, { path: { threadId }, headers: { 'X-Page-Session': chatBoundary } })
    const dates = Array.isArray(out?.dates) ? out.dates : []
    return dates.filter((d) => d && isCivilDate(d.date)) as DateRow[]
  } catch {
    return []
  }
}

export function ThreadDateRows({ threadId, chatBoundary, sessionStartsAt, sessionEndsAt, sessionTimezone, dates: given = null, archivedCount = 0, seriesThreadId = null, generalSub = null, seriesUnread = null }: {
  threadId: string; chatBoundary: string | null; sessionStartsAt?: string | null; sessionEndsAt?: string | null; sessionTimezone?: string | null
  dates?: DateRow[] | null; archivedCount?: number; seriesThreadId?: string | null; generalSub?: string | null; seriesUnread?: number | null
}) {
  const router = useRouter()
  const [dates, setDates] = useState<DateRow[] | null>(given)
  const [busy, setBusy] = useState<string | null>(null)
  const sessionDate = threadSessionCivilDate(sessionStartsAt, sessionTimezone)
  useEffect(() => {
    if (given) {
      setDates(given)
      return
    }
    let live = true
    void readDates(threadId, chatBoundary).then((rows) => { if (live) setDates(rows) })
    return () => { live = false }
  }, [threadId, chatBoundary, given])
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

  const generalLine = (() => {
    const trimmed = (generalSub ?? '').trim()
    return trimmed === '' || trimmed === THREAD_COPY.noMessages ? CHAT_LIST_COPY.noMessages : trimmed
  })()

  return (
    <ul aria-label="Lesson dates" className="ml-[66px] border-l-2 border-[#4F7463] pl-2">
      {seriesThreadId && (
        <li key="general">
          <Link href={`/messages/${seriesThreadId}`} data-log="chat.openGeneral"
            className="flex min-h-11 w-full items-center gap-2 py-1 text-left text-sm">
            <span className="min-w-0 flex-1 truncate font-semibold text-emerald-pearl-text-on-white">General chat<span className="block truncate text-xs font-normal text-emerald-pearl-readable">{generalLine}</span></span>
            <UnreadPip count={generalUnread(seriesUnread, dates)} />
            <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-emerald-pearl-readable" />
          </Link>
        </li>
      )}
      {dates.map((d) => {
        const label = threadDateLabel(d.date) ?? d.date
        const forSession = sessionDate !== null && d.date === sessionDate
        const range = threadDateTimeRange(forSession ? (d.startsAt ?? sessionStartsAt ?? null) : d.startsAt, forSession ? (d.endsAt ?? sessionEndsAt ?? null) : d.endsAt, forSession ? (d.timezone ?? sessionTimezone ?? null) : d.timezone)
        const title = range ? `${label} · ${range}` : label
        const sub = d.preview?.trim() ? d.preview : THREAD_COPY.noMessages
        const tone = d.past ? 'font-medium text-emerald-pearl-readable' : 'font-semibold text-emerald-pearl-text-on-white'
        return (
          <li key={d.date}>
            {d.threadId ? (
              <Link href={`/messages/${d.threadId}?date=${d.date}`} data-log="chat.openDate"
                className="flex min-h-11 w-full items-center gap-2 py-1 text-left text-sm">
                <span className={`min-w-0 flex-1 truncate ${tone}`}>{title}<span className="block truncate text-xs font-normal text-emerald-pearl-readable">{sub}</span></span>
                <UnreadPip count={d.unread ?? 0} />
                <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-emerald-pearl-readable" />
              </Link>
            ) : d.sessionId ? (
              <button type="button" disabled={busy !== null} data-log="chat.startDate"
                onClick={() => void startDate(d.date, d.sessionId!)}
                className="flex min-h-11 w-full items-center gap-2 py-1 text-left text-sm disabled:opacity-60">
                <span className={`min-w-0 flex-1 truncate ${tone}`}>{busy === d.date ? 'Opening…' : title}<span className="block truncate text-xs font-normal text-emerald-pearl-readable">{sub}</span></span>
                <UnreadPip count={d.unread ?? 0} />
                <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-emerald-pearl-readable" />
              </button>
            ) : (
              <span className="flex min-h-11 w-full items-center py-1 text-sm text-emerald-pearl-readable">{title}<span className="block truncate text-xs">{sub}</span></span>
            )}
          </li>
        )
      })}
      {seriesThreadId && archivedCount > 0 && (
        <li key="archived">
          <Link href={`/messages/${seriesThreadId}/dates/archived`} data-log="chat.openArchived"
            className="flex min-h-11 w-full items-center gap-2 py-1 text-left text-sm">
            <span className="min-w-0 flex-1 truncate font-medium text-emerald-pearl-readable">Archived<span className="block truncate text-xs font-normal text-emerald-pearl-readable">{archivedCount === 1 ? '1 chat' : `${archivedCount} chats`}</span></span>
            <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-emerald-pearl-readable" />
          </Link>
        </li>
      )}
    </ul>
  )
}
