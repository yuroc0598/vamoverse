"use client"
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { MessageSquare, Plus } from 'lucide-react'
import { CHAT_LIST_COPY as C } from '@/lib/format'

export function NewMenu() {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent | TouchEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('touchstart', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('touchstart', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div ref={box} className="relative">
      <button type="button" aria-label={C.newMenu} aria-haspopup="menu" aria-expanded={open} data-log="chat.plus" onClick={() => setOpen((v) => !v)}
        className="flex h-11 w-11 items-center justify-center rounded-xl bg-clay-50 text-clay-500 hover:bg-clay-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-500">
        <Plus className="h-6 w-6" aria-hidden />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-12 z-30 min-w-48 overflow-hidden rounded-xl bg-gray-900 py-1 text-white shadow-lg">
          <Link role="menuitem" href="/messages/new" data-log="chat.new" onClick={() => setOpen(false)} className="flex min-h-11 items-center gap-3 px-4 text-sm hover:bg-gray-800 focus-visible:bg-gray-800 focus-visible:outline-none">
            <MessageSquare className="h-4 w-4" aria-hidden />{C.newMessage}
          </Link>
        </div>
      )}
    </div>
  )
}
