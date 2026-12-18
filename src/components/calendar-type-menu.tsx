'use client'
import { useEffect, useRef, useState, type ComponentType } from 'react'
import { Check, CircleDot, Tent, Trophy, User, Users } from 'lucide-react'
import { cn } from '@/lib/utils'
import { epChip } from '@/components/emerald/styles'
import { TYPE_DOT, TYPE_TEXT } from '@/lib/calendar-type-color'
import { TYPE_OPTIONS, type CalendarTypeKey } from '@/lib/calendar-scope'

// Build 83 A-web (CTO): the type filter is an anchored in-place dropdown,
// not a Sheet. Each type carries its calendar glyph in its calendar colour;
// the selected row carries a check. Shared with Past Sessions (D-web) and
// creation: consume TYPE_GLYPH / TYPE_OPTION_DOT / TypeFilterMenu directly.

export const TYPE_GLYPH: Record<Exclude<CalendarTypeKey, 'all'>, ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>> = {
  private: User,
  group: Users,
  hitting: CircleDot,
  camp: Tent,
  tournament: Trophy,
}

const DOT_OF: Record<CalendarTypeKey, string | null> = {
  all: null,
  private: TYPE_DOT.lesson,
  group: TYPE_DOT.group,
  hitting: TYPE_DOT.hitting,
  camp: TYPE_DOT.camp,
  tournament: TYPE_DOT.tournament,
}

const TEXT_OF: Record<CalendarTypeKey, string | null> = {
  all: null,
  private: TYPE_TEXT.lesson,
  group: TYPE_TEXT.group,
  hitting: TYPE_TEXT.hitting,
  camp: TYPE_TEXT.camp,
  tournament: TYPE_TEXT.tournament,
}

export const TYPE_OPTION_DOT: Record<CalendarTypeKey, string | null> = DOT_OF

export function TypeFilterItems({ value, onSelect }: { value: CalendarTypeKey; onSelect: (t: CalendarTypeKey) => void }) {
  return (
    <ul className="overflow-hidden rounded-xl border bg-white shadow-lg" role="menu" aria-label="Show">
      {TYPE_OPTIONS.map((o) => {
        const Glyph = o.key === 'all' ? null : TYPE_GLYPH[o.key]
        const dot = DOT_OF[o.key]
        const text = TEXT_OF[o.key]
        const selected = value === o.key
        return (
          <li key={o.key}>
            <button type="button" role="menuitemradio" aria-checked={selected} onClick={() => onSelect(o.key)}
              className={cn('flex min-h-11 w-full items-center gap-3 px-3 text-left text-sm', selected ? 'bg-emerald-pearl-pearl-white font-semibold' : 'hover:bg-emerald-pearl-pearl-white')}>
              {dot && <span aria-hidden className={dot} />}
              {Glyph && text && <Glyph aria-hidden className={cn('h-4 w-4 shrink-0', text)} />}
              <span className="min-w-0 flex-1 truncate">{o.label}</span>
              {selected && <Check aria-hidden className="h-4 w-4 shrink-0" />}
            </button>
          </li>
        )
      })}
    </ul>
  )
}

export function TypeFilterMenu({ value, onChange }: { value: CalendarTypeKey; onChange: (t: CalendarTypeKey) => void }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open ])
  const current = TYPE_OPTIONS.find((o) => o.key === value) ?? TYPE_OPTIONS[0]
  return (
    <div ref={ref} className="relative">
      <button type="button" aria-haspopup="menu" aria-expanded={open} aria-label={`Show: ${current.label}`} onClick={() => setOpen((o) => !o)}
        className={cn(epChip({ surface: 'green', selected: value !== 'all' }), 'min-h-11')}>
        {value === 'all' ? 'All types ▾' : current.short}
      </button>
      {open && (
        <div className="absolute left-0 z-30 mt-2 w-56 max-w-[calc(100vw-2rem)]">
          <TypeFilterItems value={value} onSelect={(t) => { onChange(t); setOpen(false) }} />
        </div>
      )}
    </div>
  )
}
