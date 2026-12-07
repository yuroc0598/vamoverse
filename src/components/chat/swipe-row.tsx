"use client"
import { useRef, useState } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { CHAT_LIST_COPY } from '@/lib/format'
import { cn } from '@/lib/utils'

export interface RowAction { key: string; label: string; tone?: 'danger' | 'plain'; run: () => void }

const WIDTH = 88

export function SwipeRow({ left, right, children, tone = 'default' }: { left: RowAction | null; right: RowAction | null; children: React.ReactNode; tone?: 'default' | 'emerald' }) {
  const emerald = tone === 'emerald'
  const [dx, setDx] = useState(0)
  const [menu, setMenu] = useState(false)
  const start = useRef<{ x: number; y: number; base: number; locked: boolean | null } | null>(null)
  const open = dx > WIDTH / 2 ? 'left' : dx < -WIDTH / 2 ? 'right' : null

  const onTouchStart = (e: React.TouchEvent) => { const t = e.touches[0]; start.current = { x: t.clientX, y: t.clientY, base: dx, locked: null } }
  const onTouchMove = (e: React.TouchEvent) => {
    const s = start.current; if (!s) return
    const t = e.touches[0]; const mx = t.clientX - s.x; const my = t.clientY - s.y
    if (s.locked === null && (Math.abs(mx) > 8 || Math.abs(my) > 8)) s.locked = Math.abs(mx) > Math.abs(my)
    if (!s.locked) return
    const next = Math.max(right ? -WIDTH : 0, Math.min(left ? WIDTH : 0, s.base + mx))
    setDx(next)
  }
  const onTouchEnd = () => {
    if (!start.current) return
    start.current = null
    setDx((d) => (d > WIDTH / 2 ? WIDTH : d < -WIDTH / 2 ? -WIDTH : 0))
  }
  const act = (a: RowAction) => { setDx(0); setMenu(false); a.run() }
  const actionClass = (a: RowAction) => cn('flex h-full w-[88px] items-center justify-center text-sm font-semibold text-white', a.tone === 'danger' ? (emerald ? 'bg-emerald-pearl-alert-red' : 'bg-red-600') : (emerald ? 'bg-emerald-pearl-deep-emerald' : 'bg-gray-700'))

  return (
    <li className={cn('relative overflow-hidden after:pointer-events-none after:absolute after:bottom-0 after:right-0 after:z-10 after:h-px last:after:hidden', emerald ? 'after:left-0 after:bg-emerald-pearl-jade-mint/30' : 'after:left-[74px] after:bg-[#ededee]')}>
      {left && <button type="button" tabIndex={open === 'left' ? 0 : -1} aria-hidden={open !== 'left'} className={cn(actionClass(left), 'absolute inset-y-0 left-0', emerald ? 'bg-emerald-pearl-emerald-green' : 'bg-court-500')} onClick={() => act(left)}>{left.label}</button>}
      {right && <button type="button" tabIndex={open === 'right' ? 0 : -1} aria-hidden={open !== 'right'} className={cn(actionClass(right), 'absolute inset-y-0 right-0')} onClick={() => act(right)}>{right.label}</button>}
      <div className="relative flex items-stretch bg-white transition-transform duration-150" style={{ transform: `translateX(${dx}px)` }}
        onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd}
        onClickCapture={(e) => { if (dx !== 0) { e.preventDefault(); e.stopPropagation(); setDx(0) } }}>
        <div className="min-w-0 flex-1">{children}</div>
        {(left || right) && (
          <div className="relative hidden items-center pr-2 md:flex">
            <button type="button" aria-label={CHAT_LIST_COPY.more} aria-expanded={menu} onClick={() => setMenu((m) => !m)}
              className="flex h-11 w-11 items-center justify-center rounded-lg text-muted-foreground hover:bg-gray-100"><MoreHorizontal className="h-5 w-5" aria-hidden /></button>
            {menu && (
              <div role="menu" className="absolute right-2 top-12 z-20 w-40 rounded-xl border bg-white p-1 shadow-lg">
                {[left, right].filter((a): a is RowAction => Boolean(a)).map((a) => (
                  <button key={a.key} role="menuitem" type="button" onClick={() => act(a)}
                    className={cn('flex min-h-11 w-full items-center rounded-lg px-3 text-left text-sm hover:bg-gray-50', a.tone === 'danger' && 'text-red-700')}>{a.label}</button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </li>
  )
}
