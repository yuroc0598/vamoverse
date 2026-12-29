"use client"
import { useEffect, useRef, useState } from 'react'
import { COACH_CALENDAR_COPY } from '@/lib/calendar-format'
import { GAP_HOURS, GAP_STEPS, GapController, type GapSnapshot, type GapView } from '@/lib/calendar-gap'
import { useRefreshBehind } from '@/lib/client/refresh-behind'
import { GAP_WHEELS_COPY as C } from '@/lib/format'
import { cn } from '@/lib/utils'
import { gapCalls } from '@/lib/client/calendar-gap'

export function gapText(total: number): string {
  if (total === 0) return C.none
  const parts: string[] = []
  const hours = Math.floor(total / 60)
  const minutes = total % 60
  if (hours > 0) parts.push(C.hourShort.replace('{n}', String(hours)))
  if (minutes > 0) parts.push(C.minuteShort.replace('{n}', String(minutes)))
  return parts.join(' ')
}

export function gapAfter(total: number, session: boolean): string {
  if (total === 0) return session ? C.freeSession : C.freeLesson
  const at = new Date(2026, 11, 2, 16, 0 + total)
  const hour = at.getHours()
  const h = hour % 12 === 0 ? 12 : hour % 12
  const when = `${h}:${String(at.getMinutes()).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`
  return (session ? C.afterSession : C.afterLesson).replace('{when}', when)
}

function Wheel({ label, unit, options, value, disabled, onPick }: {
  label: string; unit: string; options: readonly number[]; value: number; disabled: boolean; onPick: (value: number) => void
}) {
  const refs = useRef(new Map<number, HTMLButtonElement>())
  useEffect(() => {
    if (!disabled) refs.current.get(value)?.scrollIntoView({ block: 'center' })
  }, [value, disabled])
  return (
    <div role="listbox" aria-label={label} className="h-[180px] flex-1 overflow-y-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <div aria-hidden="true" className="h-[72px]" />
      {options.map((option) => {
        const selected = option === value
        return (
          <button key={option} type="button" role="option" aria-selected={selected} disabled={disabled}
            ref={(el) => { if (el) refs.current.set(option, el); else refs.current.delete(option) }}
            onClick={() => onPick(option)}
            onKeyDown={(event) => {
              if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown' && event.key !== 'Home' && event.key !== 'End') return
              event.preventDefault()
              const at = options.indexOf(option)
              const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : event.key === 'ArrowUp' ? Math.max(0, at - 1) : Math.min(options.length - 1, at + 1)
              refs.current.get(options[next])?.focus()
              onPick(options[next])
            }}
            className={cn('relative z-10 flex h-9 w-full items-center justify-center text-xl focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green',
              selected ? 'font-semibold text-emerald-pearl-text-on-white' : 'text-emerald-pearl-readable')}>
            {option} {unit}
          </button>
        )
      })}
      <div aria-hidden="true" className="h-[72px]" />
    </div>
  )
}

export function GapPicker({ value, session, onPick }: {
  value: number; session: boolean; onPick: (value: number) => void
}) {
  const hours = Math.floor(value / 60)
  const minutes = value % 60
  return (
    <div className="space-y-3">
      <div className="rounded-2xl bg-white px-4 py-5">
        <div className="text-center text-[28px] font-semibold text-emerald-pearl-text-on-white" aria-live="polite">
          {gapText(value)}
        </div>
        <div className="relative mt-4 flex gap-3">
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-[72px] z-0 h-9 rounded-lg bg-[#EEF1F0]" />
          <Wheel label={C.hours} unit="h" options={GAP_HOURS} value={hours} disabled={false} onPick={(h) => onPick(h * 60 + minutes)} />
          <Wheel label={C.minutes} unit="min" options={GAP_STEPS} value={minutes} disabled={false} onPick={(m) => onPick(hours * 60 + m)} />
        </div>
      </div>
      <p className="px-1 text-[13px] text-emerald-pearl-readable">{gapAfter(value, session)}</p>
    </div>
  )
}

export function GapWheels({ initial, today, chatBoundary, session }: {
  initial: GapSnapshot; today: string; chatBoundary: string | null; session: boolean
}) {
  const [view, setView] = useState<GapView>({ snapshot: initial, phase: 'idle', note: null })
  const [controller] = useState(() => new GapController(initial, today, chatBoundary, gapCalls, setView))
  useEffect(() => {
    controller.open()
    return () => controller.close()
  }, [controller])
  const total = view.snapshot.gapMinutes
  const hours = Math.floor(total / 60)
  const minutes = total % 60
  const saved = useRefreshBehind()
  const pick = (next: number) => void controller.choose(next).then(saved)
  return (
    <div className="space-y-3">
      <div className="rounded-2xl bg-white px-4 py-5">
        <div className="text-center text-[28px] font-semibold text-emerald-pearl-text-on-white" aria-live="polite">
          {gapText(total)}
        </div>
        <div className="relative mt-4 flex gap-3">
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-[72px] z-0 h-9 rounded-lg bg-[#EEF1F0]" />
          <Wheel label={C.hours} unit="h" options={GAP_HOURS} value={hours} disabled={view.phase !== 'idle'} onPick={(h) => pick(h * 60 + minutes)} />
          <Wheel label={C.minutes} unit="min" options={GAP_STEPS} value={minutes} disabled={view.phase !== 'idle'} onPick={(m) => pick(hours * 60 + m)} />
        </div>
      </div>
      <p className="px-1 text-[13px] text-emerald-pearl-readable">{gapAfter(total, session)}</p>
      {view.note && (
        <p role={view.note.tone === 'error' || view.note.tone === 'conflict' ? 'alert' : 'status'} className="px-1 text-[13px] text-emerald-pearl-readable">
          {view.note.text}
        </p>
      )}
      {view.phase === 'unconfirmed' && (
        <button type="button" onClick={() => void controller.check().then(saved)} className="flex min-h-11 items-center px-1 text-[15px] font-semibold text-emerald-pearl-emerald-green">{COACH_CALENDAR_COPY.gapCheck}</button>
      )}
    </div>
  )
}
