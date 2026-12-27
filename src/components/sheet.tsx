"use client"
import { useEffect, useRef, useState } from 'react'
import { ME_EDIT_COPY } from '@/lib/format'
import { SheetBody } from '@/components/sticky-actions'

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

function useVisibleArea(active: boolean): { top: number; height: number } | null {
  const [area, setArea] = useState<{ top: number; height: number } | null>(null)
  useEffect(() => {
    const vv = window.visualViewport
    if (!active || !vv) return
    const update = () => setArea({ top: vv.offsetTop, height: vv.height })
    update()
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
      setArea(null)
    }
  }, [active])
  return area
}

export function Sheet({ title, open, onClose, coversBar = false, children }: { title: string; open: boolean; onClose: () => void; coversBar?: boolean; children: React.ReactNode }) {
  const area = useVisibleArea(open)
  const panel = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  useEffect(() => {
    if (!open) return
    const first = panel.current?.querySelector<HTMLElement>('[data-initial-focus]')
    ;(first ?? heading.current)?.focus()
  }, [open])
  if (!open) return null
  return (
    <div className="fixed inset-x-0 top-0 z-50 flex h-full items-end justify-center bg-emerald-pearl-text-on-white/[0.28] sm:items-center sm:p-4 md:pl-[166px] md:pr-0"
      style={area ? { top: area.top, height: area.height } : undefined}
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={panel} role="dialog" aria-modal="true" aria-label={title}
        className="max-h-[90%] w-full overflow-y-auto overscroll-contain rounded-t-[20px] bg-white shadow-xl sm:max-w-[480px] sm:rounded-[20px]"
        onKeyDown={(event) => {
          if (event.key !== 'Tab' || !panel.current) return
          const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)]
          if (!items.length) return
          const first = items[0]
          const last = items[items.length - 1]
          if (event.shiftKey && (document.activeElement === first || document.activeElement === heading.current)) { event.preventDefault(); last.focus() }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
        }}>
        <div className="flex items-center justify-between gap-3 rounded-t-[20px] bg-ep-hero px-5 py-4">
          <h2 ref={heading} tabIndex={-1} className="text-[20px] font-bold leading-[1.3] text-emerald-pearl-text-on-white outline-none">{title}</h2>
          <button type="button" onClick={onClose} className="flex min-h-11 shrink-0 items-center text-[15px] font-semibold text-emerald-pearl-fir">{ME_EDIT_COPY.close}</button>
        </div>
        <div className="px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-4">
          <SheetBody.Provider value={{ inSheet: true, coversBar }}>
            {children}
          </SheetBody.Provider>
        </div>
      </div>
    </div>
  )
}
