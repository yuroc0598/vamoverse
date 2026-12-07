"use client"
import { useEffect, useId, useRef, useState } from 'react'
import Link from 'next/link'
import { MessageSquare, Plus, Users } from 'lucide-react'
import { ADULT_GROUP_COPY as G, CHAT_LIST_COPY as C } from '@/lib/format'

export function NewMenu({ groups = false }: { groups?: boolean }) {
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
      <button ref={button} type="button" aria-label={C.newMenu} aria-expanded={open} aria-controls={panel} data-log="chat.plus" onClick={() => setOpen((v) => !v)}
        className="flex h-11 w-11 items-center justify-center rounded-xl bg-clay-50 text-clay-500 hover:bg-clay-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-500">
        <Plus className="h-6 w-6" aria-hidden />
      </button>
      <div id={panel} hidden={!open} className="absolute right-0 top-12 z-30 min-w-48 overflow-hidden rounded-xl bg-gray-900 py-1 text-white shadow-lg">
        <Link href="/messages/new" data-log="chat.new" tabIndex={open ? 0 : -1} onClick={() => setOpen(false)}
          className="flex min-h-11 items-center gap-3 px-4 text-sm hover:bg-gray-800 focus-visible:bg-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white">
          <MessageSquare className="h-4 w-4" aria-hidden />{C.newMessage}
        </Link>
        {groups && (
          <Link href="/messages/new-group" data-log="chat.newGroup" tabIndex={open ? 0 : -1} onClick={() => setOpen(false)}
            className="flex min-h-11 items-center gap-3 px-4 text-sm hover:bg-gray-800 focus-visible:bg-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white">
            <Users className="h-4 w-4" aria-hidden />{G.newGroup}
          </Link>
        )}
      </div>
    </div>
  )
}
