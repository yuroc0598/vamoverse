import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { SessionKindChip } from '@/components/session-kind-icon'
import { withFrom } from '@/lib/back'
import type { CalendarKind } from '@/lib/calendar-format'
import { PERSON_COPY as C } from '@/lib/format'
import type { ComingLesson, HistoryRow } from '@/api/types.gen'

const rowLink = 'flex min-h-[60px] items-center gap-3 py-2'
const title = 'block truncate text-[16px] text-[#1D2124]'
const sub = 'block truncate text-[13px] text-[#646B6F]'
const chevron = <ChevronRight className="h-4 w-4 shrink-0 text-[#a8a9ae]" aria-hidden />

export function historyKindLabel(kind: string): string {
  if (kind === 'private') return C.historyKindPrivate
  if (kind === 'hitting') return C.historyKindHitting
  return C.historyKindGroup
}

export function shortDate(dateText: string): string {
  return dateText.replace(/^[A-Za-z]+, /, '')
}

export function compactRange(whenText: string): string {
  const parts = whenText.split(' · ')
  if (parts.length < 2) return whenText
  const range = parts[parts.length - 1].split('–')
  if (range.length !== 2) return whenText
  const m1 = range[0].trim().match(/^(\d+)(?::(\d+))?\s*([AP]M)$/i)
  const m2 = range[1].trim().match(/^(\d+)(?::(\d+))?\s*([AP]M)$/i)
  if (!m1 || !m2) return whenText
  const t1 = m1[2] && m1[2] !== '00' ? `${m1[1]}:${m1[2]}` : m1[1]
  const t2 = m2[2] && m2[2] !== '00' ? `${m2[1]}:${m2[2]}` : m2[1]
  const first = m1[3].toUpperCase()
  const second = m2[3].toUpperCase()
  const clock = first === second ? `${t1}–${t2} ${second}` : `${t1} ${first}–${t2} ${second}`
  return [...parts.slice(0, -1), clock].join(' · ')
}

export function paymentWhen(whenText: string): string {
  return whenText.split(' · ')[0] || whenText
}

export function markPaidBill(o: { title: string; day: string; childFirst: string | null; registration: boolean }): string {
  if (o.registration) return o.title
  if (!o.childFirst) return `${o.title} · ${o.day}`
  if (o.title.startsWith(`${o.childFirst}’s`) || o.title.startsWith(`${o.childFirst}'s`)) return `${o.title} · ${o.day}`
  return `${o.childFirst}’s ${o.title.charAt(0).toLowerCase()}${o.title.slice(1)} · ${o.day}`
}

export function showAddToGroup({ junior, connected, blocked }: { junior: boolean; connected: boolean; blocked: string }): boolean {
  if (blocked !== 'none') return false
  if (junior) return true
  return connected
}

export function lessonKindChip(kind: string): CalendarKind {
  if (kind === 'private') return 'lesson'
  if (kind === 'hitting') return 'hitting'
  if (kind === 'camp') return 'camp'
  if (kind === 'tournament') return 'tournament'
  return 'group_lesson'
}

type ComingDay = ComingLesson & { eventId?: string | null }

export function upcomingDayHref(r: ComingLesson): string {
  const eventId = (r as ComingDay).eventId
  return eventId ? `/events/${eventId}/days/${r.sessionId}` : `/sessions/${r.sessionId}`
}

export function UpcomingRows({ rows, here }: { rows: readonly ComingLesson[]; here: string }) {
  return (
    <>
      {rows.map((r) => (
        <li key={r.sessionId} className="border-b border-[#ECEEEE] last:border-b-0">
          <Link href={withFrom(upcomingDayHref(r), here)} className={rowLink}>
            <SessionKindChip kind={lessonKindChip(r.kind)} />
            <span className="min-w-0 flex-1">
              <span className={title}>{r.title}</span>
              <span className={sub}>{compactRange(r.whenText)}</span>
            </span>
            {chevron}
          </Link>
        </li>
      ))}
    </>
  )
}

export function HistoryRows({ rows, hitter, here }: { rows: readonly HistoryRow[]; hitter: boolean; here: string }) {
  return (
    <>
      {rows.map((r) => {
        const kind = historyKindLabel(r.kind)
        return (
          <li key={r.sessionId} className="border-b border-[#ECEEEE] last:border-b-0">
            <Link href={withFrom(`/sessions/${r.sessionId}`, here)} className={rowLink}>
              <SessionKindChip kind={lessonKindChip(r.kind)} />
              <span className="min-w-0 flex-1">
                {hitter
                  ? <><span className={title}>{kind}</span><span className={sub}>{`${r.dateText} · ${r.timeText}`}</span></>
                  : <><span className={title}>{`${shortDate(r.dateText)} · ${kind}`}</span>
                      {r.workedOnText && <span className={sub}>{r.workedOnText}</span>}
                      {r.recapPreview && <span className={sub}>{r.recapPreview}</span>}</>}
              </span>
              {chevron}
            </Link>
          </li>
        )
      })}
    </>
  )
}
