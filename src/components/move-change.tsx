'use client'
import { useState } from 'react'
import { Bandage, Briefcase, CalendarClock, Check, ChevronDown, CloudRain, Ellipsis, MapPinOff, MapPinX, Thermometer, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { MoveEndpoint } from '@/lib/moves-api'
import { spanText } from '@/lib/move-format'

export const MOVE_REASON_ICONS: Record<string, LucideIcon> = {
  court_availability: MapPinOff,
  weather: CloudRain,
  sick: Thermometer,
  injury: Bandage,
  work_school: Briefcase,
  other: Ellipsis,
  new_time_doesnt_work: CalendarClock,
  new_place_doesnt_work: MapPinX,
}

export function MoveReasonIcon({ reasonKey, className }: { reasonKey: string; className?: string }) {
  const Icon = MOVE_REASON_ICONS[reasonKey] ?? Ellipsis
  return <Icon className={cn('h-4 w-4 shrink-0', className)} aria-hidden />
}

export function MoveChangeRows({ date }: { date: { changes: ('time' | 'place')[]; old: MoveEndpoint; new: MoveEndpoint; timezone: string } }) {
  const time = date.changes.includes('time')
  const place = date.changes.includes('place')
  return (
    <dl className="space-y-2 text-sm">
      {time && (
        <>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-muted-foreground">Current time</dt>
            <dd className="text-right line-through">{spanText(date.old.startsAt, date.old.endsAt, date.timezone)}</dd>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-muted-foreground">New time</dt>
            <dd className="rounded bg-yellow-100 px-1 text-right font-medium">{spanText(date.new.startsAt, date.new.endsAt, date.timezone)}</dd>
          </div>
        </>
      )}
      {place && (
        <>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-muted-foreground">Current place</dt>
            <dd className="text-right line-through">{date.old.place}</dd>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-muted-foreground">New place</dt>
            <dd className="rounded bg-yellow-100 px-1 text-right font-medium">{date.new.place}</dd>
          </div>
        </>
      )}
    </dl>
  )
}

export function MoveReasonLine({ reason, note, seenBy }: { reason: { key: string; label: string } | null; note: string | null; seenBy?: string | null }) {
  if (!reason) return null
  return (
    <div className="space-y-1 text-sm">
      <p className="flex items-center gap-2"><span className="text-muted-foreground">Reason</span><MoveReasonIcon reasonKey={reason.key} /><span className="font-medium">{reason.label}</span></p>
      {note && <p className="text-muted-foreground">{note}</p>}
      {seenBy && <p className="text-muted-foreground">{seenBy}</p>}
    </div>
  )
}

export function WhatChangedBox({ line }: { line: string }) {
  return (
    <div className="space-y-1 rounded-xl bg-yellow-100 p-4">
      <p className="text-sm font-semibold">What changed</p>
      <p className="text-sm">{line}</p>
    </div>
  )
}

export function ReasonPicker({ value, onPick, note, onNote, options, labels, seenBy, missing }: {
  value: string | null; onPick: (key: string) => void; note: string; onNote: (note: string) => void
  options: string[]; labels: Record<string, string>; seenBy?: string | null; missing: boolean
}) {
  const [open, setOpen] = useState(false)
  const picked = value ? options.find((key) => key === value) ?? null : null
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">Reason</p>
      <button type="button" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)}
        className={`flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border bg-white px-3 text-sm ${missing && !value ? 'border-red-500' : ''}`}>
        {picked
          ? <span className="flex items-center gap-3"><MoveReasonIcon reasonKey={picked} />{labels[picked] ?? picked}</span>
          : <span className="text-muted-foreground">Choose a reason</span>}
        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      </button>
      {open && (
        <div role="listbox" aria-label="Reason" className="space-y-1 rounded-xl border bg-white p-2">
          {options.map((key) => (
            <button key={key} type="button" role="option" aria-selected={value === key} onClick={() => { onPick(key); setOpen(false) }}
              className={`flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-sm ${value === key ? 'bg-gray-100 font-medium' : 'hover:bg-gray-50'}`}>
              <MoveReasonIcon reasonKey={key} />
              {labels[key] ?? key}
            </button>
          ))}
        </div>
      )}
      {missing && !value && <p role="alert" className="text-sm font-medium text-red-700">Choose a reason first.</p>}
      {value && (
        <input type="text" value={note} maxLength={120} onChange={(e) => onNote(e.target.value)} placeholder="Add a note (optional)"
          className="h-11 w-full rounded-xl border bg-white px-3 text-sm" />
      )}
      {seenBy && <p className="text-sm text-muted-foreground">{seenBy}</p>}
    </div>
  )
}

export function ChoiceRows<T extends string>({ name, options, value, onPick }: { name: string; options: { value: T; label: string }[]; value: T | null; onPick: (value: T) => void }) {
  return (
    <div role="radiogroup" aria-label={name} className="space-y-1 rounded-xl border p-2">
      {options.map((o) => {
        const picked = value === o.value
        return (
          <button key={o.value} type="button" role="radio" aria-checked={picked} onClick={() => onPick(o.value)}
            className={`flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-sm ${picked ? 'bg-gray-100 font-medium' : 'hover:bg-gray-50'}`}>
            <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${picked ? 'border-clay-600 bg-clay-600 text-white' : 'border-gray-300 text-transparent'}`} aria-hidden>
              <Check className="h-3 w-3" />
            </span>
            {o.label}
          </button>
        )
      })}
    </div>
  )
}
