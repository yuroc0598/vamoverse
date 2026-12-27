"use client"
import { useEffect, useId, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { CalendarX, Info, LogOut, MoreHorizontal, Search, Settings } from 'lucide-react'
import { toast } from 'sonner'
import { CHAT_SEARCH_COPY as S } from '@/lib/chat-search'
import { EP } from '@/components/emerald/styles'
import { CHAT_LABELS as L, THREAD_COPY as C, THREAD_INFO_COPY as I } from '@/lib/format'
import { ask } from '@/lib/client/ask'
import { choose } from '@/lib/client/choose'
import { send } from '@/lib/client/actions'
import { hideThreadDate, leaveThread, listThreadDates } from '@/api/sdk.gen'
import { hideThreadSession } from '@/lib/chat-actions'
import { threadDateLabel, threadDateTimeRange } from '@/lib/thread-dates'
import { cn } from '@/lib/utils'

export function ThreadMenu({ searchHref, detailsHref, detailsLabel = C.details, settingsHref, dateRemove, leave, plain = false, tone = 'default', chatBoundary }: { searchHref: string; detailsHref?: string; detailsLabel?: string; settingsHref: string; dateRemove?: { threadId: string; date: string; sessionId?: string | null }; leave?: { threadId: string; canLeave: boolean }; plain?: boolean; tone?: 'default' | 'emerald'; chatBoundary?: string | null }) {
  const emerald = tone === 'emerald'
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [dateSessionId, setDateSessionId] = useState<string | null | undefined>(undefined)
  const [dateWhen, setDateWhen] = useState<string | null>(null)
  useEffect(() => {
    if (!dateRemove || dateRemove.sessionId !== undefined) return
    let live = true
    void send(listThreadDates, { path: { threadId: dateRemove.threadId }, headers: { 'X-Page-Session': chatBoundary } })
      .then((out) => {
        if (!live) return
        const row = out.dates.find((d) => d.date === dateRemove.date)
        setDateSessionId(row?.sessionId ?? null)
        const range = row ? threadDateTimeRange(row.startsAt, row.endsAt, row.timezone) : null
        const day = threadDateLabel(dateRemove.date)
        setDateWhen(row && day ? (range ? `${day} · ${range}` : day) : null)
      }, () => { if (live) { setDateSessionId(null); setDateWhen(null) } })
    return () => { live = false }
  }, [dateRemove, chatBoundary])
  const box = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const panel = useId()
  const items = [
    { href: searchHref, label: S.menu, log: 'thread.search', Icon: Search },
    ...(detailsHref ? [{ href: detailsHref, label: detailsLabel, log: 'thread.details', Icon: Info }] : []),
    { href: settingsHref, label: C.settings, log: 'thread.settings', Icon: Settings },
  ]

  const removeDate = async () => {
    if (!dateRemove || removing) return
    const label = threadDateLabel(dateRemove.date) ?? dateRemove.date
    const title = C.removeDateTitle.replace('{when}', dateWhen ?? label)
    if ((await choose(C.removeDateBody, { yes: C.removeDateGo, no: C.removeDateCancel }, ['yes', 'no'], title, { tones: { yes: 'danger' } })) !== 'yes') return
    setRemoving(true)
    try {
      const sessionId = dateRemove.sessionId ?? dateSessionId ?? null
      if (sessionId) await send(hideThreadSession, { path: { threadId: dateRemove.threadId, sessionId }, headers: { 'X-Page-Session': chatBoundary } })
      else await send(hideThreadDate, { path: { threadId: dateRemove.threadId, date: dateRemove.date }, headers: { 'X-Page-Session': chatBoundary } })
      toast.success(C.dateRemoved.replace('{date}', label))
      setOpen(false)
      router.push('/messages')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setRemoving(false)
    }
  }

  const leaveGroup = async () => {
    if (!leave || leaving || !leave.canLeave) return
    if (!(await ask(I.leaveBody, L.leave, I.leaveTitle, 'danger'))) return
    setLeaving(true)
    try {
      await send(leaveThread, { path: { threadId: leave.threadId }, headers: { 'X-Page-Session': chatBoundary } })
      toast.success(I.left)
      setOpen(false)
      router.push('/messages')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setLeaving(false)
    }
  }

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      button.current?.focus()
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div ref={box} className="relative" onBlur={(e) => { if (open && !box.current?.contains(e.relatedTarget as Node | null)) setOpen(false) }}>
      <button ref={button} type="button" aria-label={C.more} aria-expanded={open} aria-controls={panel} data-log="thread.more" onClick={() => setOpen((v) => !v)}
        className={emerald ? cn('flex h-11 w-11 items-center justify-center rounded-full bg-white text-emerald-pearl-fir', 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green') : cn('flex h-11 w-11 items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-500', plain ? cn('rounded-lg text-clay-500 hover:bg-gray-50 active:bg-clay-50', open && 'bg-clay-50') : 'rounded-xl bg-clay-50 text-clay-500 hover:bg-clay-100')}>
        <MoreHorizontal className="h-6 w-6" aria-hidden />
      </button>
      <div id={panel} hidden={!open} className={emerald ? cn(EP.menu.panel, 'absolute right-0 top-12') : 'absolute right-0 top-12 z-30 min-w-48 overflow-hidden rounded-xl bg-gray-900 py-1 text-white shadow-lg'}>
        {items.map(({ href, label, log, Icon }) => (
          <Link key={log} href={href} data-log={log} tabIndex={open ? 0 : -1} onClick={() => setOpen(false)}
            className={emerald ? EP.menu.item : 'flex min-h-11 items-center gap-3 px-4 text-sm hover:bg-gray-800 focus-visible:bg-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white'}>
            <Icon className="h-4 w-4" aria-hidden />{label}
          </Link>
        ))}
        {dateRemove && (
          <button type="button" data-log="thread.removeDate" tabIndex={open ? 0 : -1} disabled={removing} onClick={() => void removeDate()}
            className={emerald ? EP.menu.item : 'flex min-h-11 w-full items-center gap-3 px-4 text-left text-sm hover:bg-gray-800 focus-visible:bg-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white'}>
            <CalendarX className="h-4 w-4" aria-hidden />{C.removeDate}
          </button>
        )}
        {leave && (
          <button type="button" data-log="thread.leave" tabIndex={open ? 0 : -1} disabled={!leave.canLeave || leaving} onClick={() => void leaveGroup()}
            className={cn(emerald ? EP.menu.item : 'flex min-h-11 w-full items-center gap-3 px-4 text-left text-sm hover:bg-gray-800 focus-visible:bg-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white', !leave.canLeave && 'opacity-60')}>
            <LogOut className="h-4 w-4 shrink-0" aria-hidden />
            <span>{L.leave}{!leave.canLeave && <span className="block text-xs font-normal opacity-80">{I.leaveWait}</span>}</span>
          </button>
        )}
      </div>
    </div>
  )
}
