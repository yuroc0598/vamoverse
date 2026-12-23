"use client"
import { useEffect, useId, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { CalendarX, Info, MoreHorizontal, Search, Settings } from 'lucide-react'
import { toast } from 'sonner'
import { CHAT_SEARCH_COPY as S } from '@/lib/chat-search'
import { EP } from '@/components/emerald/styles'
import { THREAD_COPY as C } from '@/lib/format'
import { ask } from '@/lib/client/ask'
import { send } from '@/lib/client/actions'
import { hideThreadDate } from '@/api/sdk.gen'
import { threadDateLabel } from '@/lib/thread-dates'
import { cn } from '@/lib/utils'

export function ThreadMenu({ searchHref, detailsHref, detailsLabel = C.details, settingsHref, dateRemove, plain = false, tone = 'default', chatBoundary }: { searchHref: string; detailsHref?: string; detailsLabel?: string; settingsHref: string; dateRemove?: { threadId: string; date: string }; plain?: boolean; tone?: 'default' | 'emerald'; chatBoundary?: string | null }) {
  const emerald = tone === 'emerald'
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [removing, setRemoving] = useState(false)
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
    if (!(await ask(C.removeDateConfirm.replace('{date}', label)))) return
    setRemoving(true)
    try {
      await send(hideThreadDate, { path: { threadId: dateRemove.threadId, date: dateRemove.date }, headers: { 'X-Page-Session': chatBoundary } })
      toast.success(C.dateRemoved)
      setOpen(false)
      router.push('/messages')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setRemoving(false)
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
        className={emerald ? cn('flex h-11 w-11 items-center justify-center rounded-[10px] border border-white/45 bg-transparent text-white', EP.focusOnGreen) : cn('flex h-11 w-11 items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-500', plain ? cn('rounded-lg text-clay-500 hover:bg-gray-50 active:bg-clay-50', open && 'bg-clay-50') : 'rounded-xl bg-clay-50 text-clay-500 hover:bg-clay-100')}>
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
      </div>
    </div>
  )
}
