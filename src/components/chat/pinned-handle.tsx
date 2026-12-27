"use client"
import { useEffect, useRef, useState } from 'react'
import { GripVertical } from 'lucide-react'
import { CHAT_LABELS as L } from '@/lib/format'
import { pinMoveTarget } from '@/lib/pin-order'
import { cn } from '@/lib/utils'

// Build 83 (pin reorder): the drag handle on a pinned chat. Drag it onto
// another pinned row to move above that row; the handle menu carries
// Move up / Move down / Unpin for pointer and keyboard alike.
export function PinnedHandle({ title, threadId, pinnedIds, onMove, onUnpin }: {
  title: string; threadId: string; pinnedIds: readonly string[]; onMove: (threadId: string, beforeThreadId: string | null) => void; onUnpin: (threadId: string) => void
}) {
  const [menu, setMenu] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!menu) return
    const onDown = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) setMenu(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false) }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [menu])
  const up = pinMoveTarget(pinnedIds, threadId, 'up')
  const down = pinMoveTarget(pinnedIds, threadId, 'down')
  const item = 'flex min-h-11 w-full items-center px-4 text-sm hover:bg-gray-50 disabled:opacity-40'
  return (
    <div ref={box} className="relative shrink-0">
      <button type="button" aria-label={`Reorder ${title}`} aria-haspopup="menu" aria-expanded={menu} data-log="chat.pinHandle"
        draggable onClick={() => setMenu((v) => !v)}
        onDragStart={(e) => { e.dataTransfer.setData('text/plain', threadId); e.dataTransfer.effectAllowed = 'move' }}
        className="flex min-h-11 min-w-11 cursor-grab items-center justify-center rounded-lg text-emerald-pearl-readable active:cursor-grabbing">
        <GripVertical className="h-5 w-5" aria-hidden />
      </button>
      {menu && (
        <div role="menu" aria-label={`Reorder ${title}`} className="absolute right-0 top-12 z-30 min-w-44 overflow-hidden rounded-xl border bg-white py-1 text-emerald-pearl-text-on-white shadow-lg">
          <button type="button" role="menuitem" disabled={!up} data-log="chat.pinUp" onClick={() => { setMenu(false); if (up) onMove(threadId, up.before) }} className={cn(item, 'text-left')}>{L.moveUp}</button>
          <button type="button" role="menuitem" disabled={!down} data-log="chat.pinDown" onClick={() => { setMenu(false); if (down) onMove(threadId, down.before) }} className={cn(item, 'text-left')}>{L.moveDown}</button>
          <button type="button" role="menuitem" data-log="chat.pinUnpin" onClick={() => { setMenu(false); onUnpin(threadId) }} className={cn(item, 'text-left')}>{L.unpin}</button>
        </div>
      )}
    </div>
  )
}
