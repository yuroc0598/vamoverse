"use client"
import { useEffect, useId, useRef, useState } from 'react'
import Link from 'next/link'
import { MessageCircle, Plus, Mail, Sparkles, Users } from 'lucide-react'
import { EP, epButton } from '@/components/emerald/styles'
import { ADULT_GROUP_COPY as G, CHAT_LIST_COPY as C } from '@/lib/format'
import { cn } from '@/lib/utils'

export function NewMenu({ groups = false, pendingInvitations = 0 }: { groups?: boolean; pendingInvitations?: number }) {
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
      <button ref={button} type="button" aria-label={pendingInvitations > 0 ? `${C.newMenu}, ${C.pendingDot}` : C.newMenu} aria-expanded={open} aria-controls={panel} data-log="chat.plus" onClick={() => setOpen((v) => !v)}
        className={cn(epButton({ surface: 'green', variant: 'primary' }), 'relative h-11 w-11 min-h-0 px-0')}>
        <Plus className="h-6 w-6" aria-hidden />
        {pendingInvitations > 0 && <span aria-hidden className="absolute -right-[1px] -top-[1px] inline-block h-[10px] w-[10px] rounded-full border-2 border-white bg-emerald-pearl-alert-red" />}
      </button>
      <div id={panel} hidden={!open} className={cn(EP.menu.panel, 'absolute right-0 top-12')}>
        <Link href="/messages/new" data-log="chat.new" tabIndex={open ? 0 : -1} onClick={() => setOpen(false)}
          className={EP.menu.item}>
          <MessageCircle className="h-4 w-4" aria-hidden />{C.newMessage}
        </Link>
        {groups && (
          <Link href="/messages/new-group" data-log="chat.newGroup" tabIndex={open ? 0 : -1} onClick={() => setOpen(false)}
            className={EP.menu.item}>
            <Users className="h-4 w-4" aria-hidden />{G.newGroup}
          </Link>
        )}
        <Link href="/settings/connections" data-log="chat.connectAgent" tabIndex={open ? 0 : -1} onClick={() => setOpen(false)}
          className={EP.menu.item}>
          <Sparkles className="h-4 w-4" aria-hidden />{C.connectAgent}
        </Link>
        <Link href="/messages?view=requests" data-log="chat.invitations" tabIndex={open ? 0 : -1} onClick={() => setOpen(false)}
          className={EP.menu.item}>
          <Mail className="h-4 w-4" aria-hidden />{C.invitations}
          {pendingInvitations > 0 && <span aria-hidden className="ml-2 inline-block h-[9px] w-[9px] rounded-full bg-emerald-pearl-alert-red" />}
        </Link>
      </div>
    </div>
  )
}
