"use client"
import { useEffect, useId, useRef, useState } from 'react'
import Link from 'next/link'
import { MoreHorizontal, Settings } from 'lucide-react'
import { THREAD_COPY as C } from '@/lib/format'

export function ThreadMenu({ settingsHref }: { settingsHref: string }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const panel = useId()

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
        className="flex h-11 w-11 items-center justify-center rounded-xl bg-clay-50 text-clay-500 hover:bg-clay-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-500">
        <MoreHorizontal className="h-6 w-6" aria-hidden />
      </button>
      <div id={panel} hidden={!open} className="absolute right-0 top-12 z-30 min-w-48 overflow-hidden rounded-xl bg-gray-900 py-1 text-white shadow-lg">
        <Link href={settingsHref} data-log="thread.settings" tabIndex={open ? 0 : -1} onClick={() => setOpen(false)}
          className="flex min-h-11 items-center gap-3 px-4 text-sm hover:bg-gray-800 focus-visible:bg-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white">
          <Settings className="h-4 w-4" aria-hidden />{C.settings}
        </Link>
      </div>
    </div>
  )
}
