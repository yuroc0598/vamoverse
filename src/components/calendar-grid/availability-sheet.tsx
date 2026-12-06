'use client'

import { useEffect, useId, useRef, type ReactNode } from 'react'
import { CALENDAR_DRAFT_COPY as COPY } from '@/lib/calendar-grid/copy'
import { BLOCK_NOTE_MAX, earliestUntil, offsetChoices, repeatSummary, type BlockDraft, type Draft, type FieldIssue } from '@/lib/calendar-grid/form'
import type { DayFrame } from '@/lib/calendar-grid/frame'
import { cn } from '@/lib/utils'

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

function Sheet({ title, onClose, children, titleId }: { title: string; onClose: () => void; children: ReactNode; titleId: string }) {
  const panel = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    const first = panel.current?.querySelector<HTMLElement>('[data-initial-focus]')
    ;(first ?? heading.current)?.focus()
  }, [])
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/30 p-0 sm:items-center sm:p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div
        ref={panel} role="dialog" aria-modal="true" aria-labelledby={titleId}
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-white p-5 shadow-xl sm:rounded-2xl"
        onKeyDown={(event) => {
          if (event.key === 'Escape') { event.stopPropagation(); onClose(); return }
          if (event.key !== 'Tab' || !panel.current) return
          const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)]
          if (!items.length) return
          const first = items[0]
          const last = items[items.length - 1]
          if (event.shiftKey && (document.activeElement === first || document.activeElement === heading.current)) { event.preventDefault(); last.focus() }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
        }}
      >
        <h3 id={titleId} ref={heading} tabIndex={-1} className="mb-1 text-lg font-semibold outline-none">{title}</h3>
        {children}
      </div>
    </div>
  )
}

const BUTTON = 'flex min-h-11 w-full items-center justify-center rounded-xl border px-4 text-sm font-semibold hover:bg-gray-50'

export function ViewSheet({ dateText, range, weekly, onEdit, onRemove, onClose }: { dateText: string; range: string; weekly: boolean; onEdit: () => void; onRemove: () => void; onClose: () => void }) {
  const titleId = useId()
  return (
    <Sheet title={COPY.available} titleId={titleId} onClose={onClose}>
      <p className="text-sm text-muted-foreground">{dateText} · {range}</p>
      {weekly && <p className="text-sm text-muted-foreground">{COPY.everyWeek}</p>}
      <div className="mt-4 space-y-2">
        <button type="button" data-initial-focus className={BUTTON} onClick={onEdit}>{COPY.editTime}</button>
        <button type="button" className={BUTTON} onClick={onRemove}>{COPY.remove}</button>
      </div>
    </Sheet>
  )
}

export function RemoveSheet({ onJustThis, onEveryWeek, onClose }: { onJustThis: () => void; onEveryWeek: () => void; onClose: () => void }) {
  const titleId = useId()
  return (
    <Sheet title={COPY.removeTitle} titleId={titleId} onClose={onClose}>
      <div className="mt-4 space-y-2">
        <button type="button" data-initial-focus className={BUTTON} onClick={onJustThis}>{COPY.justThisTime}</button>
        <button type="button" className={BUTTON} onClick={onEveryWeek}>{COPY.everyWeek}</button>
      </div>
    </Sheet>
  )
}

function TimeField({ id, label, wall, pass, frame, issue, onWall, onPass }: {
  id: string; label: string; wall: string; pass: 1 | 2 | null; frame: DayFrame; issue: FieldIssue | null
  onWall: (wall: string) => void; onPass: (pass: 1 | 2 | null) => void
}) {
  const choices = offsetChoices(frame, wall)
  const errorId = `${id}-error`
  return (
    <div className="mt-3">
      <label htmlFor={id} className="mb-1 block text-sm font-medium">{label}</label>
      <div className="flex gap-2">
        <input
          id={id} type="time" step={60} value={wall} aria-invalid={issue ? true : undefined} aria-describedby={issue ? errorId : undefined}
          className="min-h-11 w-full rounded-xl border px-3" onChange={(event) => onWall(event.target.value)}
        />
        {choices.length > 0 && (
          <select
            aria-labelledby={`${id}-label`} aria-invalid={pass === null ? true : undefined} value={pass ?? ''} className="min-h-11 rounded-xl border px-2"
            onChange={(event) => onPass(event.target.value === '' ? null : (Number(event.target.value) as 1 | 2))}
          >
            {pass === null && <option value="" />}
            {choices.map((choice) => <option key={choice.pass} value={choice.pass}>{choice.label}</option>)}
          </select>
        )}
      </div>
      <span id={`${id}-label`} hidden>{label}</span>
      {issue && <p id={errorId} role="alert" className="mt-1 text-sm text-red-700">{issue.text}</p>}
    </div>
  )
}

export interface EditorProps {
  draft: Draft
  frame: DayFrame
  dateText: string
  courts: { id: string; name: string }[]
  shownCourt: string | null
  issue: FieldIssue | null
  banner: string | null
  courtPrompt?: string | null
  saveDisabled: boolean
  busy: boolean
  onDraft: (draft: Draft) => void
  onSubmit: () => void
  onClose: () => void
}

export function EditorSheet({ draft, frame, dateText, courts, shownCourt, issue, banner, courtPrompt = null, saveDisabled, busy, onDraft, onSubmit, onClose }: EditorProps) {
  const titleId = useId()
  const base = useId()
  const at = (field: 'start' | 'end' | 'court' | 'recurrence'): FieldIssue | null => (issue && issue.field === field ? issue : null)
  const formLevel = issue && issue.field === 'none' ? issue.text : banner
  const weeklyLocked = draft.mode === 'edit' && draft.target?.ruleRecurrence === 'once'
  const wallChange = (key: 'startWall' | 'endWall', passKey: 'startPass' | 'endPass') => (wall: string) => onDraft({ ...draft, [key]: wall, [passKey]: null })
  return (
    <Sheet title={draft.mode === 'edit' ? COPY.editTime : COPY.makeAvailable} titleId={titleId} onClose={onClose}>
      <form noValidate onSubmit={(event) => { event.preventDefault(); onSubmit() }}>
        <p className="text-sm text-muted-foreground">{dateText}</p>
        {formLevel && <p role="alert" className="mt-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{formLevel}</p>}
        <TimeField id={`${base}-start`} label={COPY.start} wall={draft.startWall} pass={draft.startPass} frame={frame} issue={at('start')} onWall={wallChange('startWall', 'startPass')} onPass={(pass) => onDraft({ ...draft, startPass: pass })} />
        <TimeField id={`${base}-end`} label={COPY.end} wall={draft.endWall} pass={draft.endPass} frame={frame} issue={at('end')} onWall={wallChange('endWall', 'endPass')} onPass={(pass) => onDraft({ ...draft, endPass: pass })} />
        <div className="mt-3">
          <label htmlFor={`${base}-court`} className="mb-1 block text-sm font-medium">{COPY.court}</label>
          <select
            id={`${base}-court`} disabled={courts.length === 0} value={shownCourt ?? ''} aria-invalid={at('court') ? true : undefined} aria-describedby={at('court') ? `${base}-court-error` : courtPrompt ? `${base}-court-prompt` : undefined}
            className="min-h-11 w-full rounded-xl border px-3" onChange={(event) => onDraft({ ...draft, courtId: event.target.value || null, courtTouched: true })}
          >
            {shownCourt === null && <option value="" />}
            {courts.map((court) => <option key={court.id} value={court.id}>{court.name}</option>)}
          </select>
          {at('court') && <p id={`${base}-court-error`} role="alert" className="mt-1 text-sm text-red-700">{at('court')!.text}</p>}
          {!at('court') && courtPrompt && <p id={`${base}-court-prompt`} role="status" className="mt-1 text-sm text-amber-900">{courtPrompt}</p>}
        </div>
        <fieldset className="mt-3">
          <div role="radiogroup" className="grid grid-cols-2 gap-1 rounded-xl bg-gray-100 p-1" aria-describedby={at('recurrence') ? `${base}-recurrence-error` : undefined}>
            {([['once', COPY.once], ['weekly', COPY.everyWeek]] as const).map(([value, label]) => (
              <label key={value} className={cn('flex min-h-11 cursor-pointer items-center justify-center rounded-lg text-sm font-semibold', draft.recurrence === value ? 'bg-white shadow' : 'text-muted-foreground', value === 'weekly' && weeklyLocked && 'cursor-not-allowed opacity-50')}>
                <input
                  type="radio" name={`${base}-recurrence`} className="sr-only" checked={draft.recurrence === value} disabled={value === 'weekly' && weeklyLocked}
                  onChange={() => onDraft({ ...draft, recurrence: value })}
                />
                {label}
              </label>
            ))}
          </div>
          {at('recurrence') && <p id={`${base}-recurrence-error`} role="alert" className="mt-1 text-sm text-red-700">{at('recurrence')!.text}</p>}
        </fieldset>
        <button type="submit" disabled={saveDisabled} aria-disabled={busy || undefined} className="mt-4 flex min-h-11 w-full items-center justify-center rounded-xl bg-court-500 px-4 text-sm font-semibold text-white disabled:opacity-50 aria-disabled:opacity-50">{COPY.save}</button>
        {draft.mode !== 'edit' && <button type="button" onClick={onClose} className="mt-2 flex min-h-11 w-full items-center justify-center rounded-xl border px-4 text-sm font-semibold hover:bg-gray-50">{COPY.cancel}</button>}
      </form>
    </Sheet>
  )
}

export function SlotMenu({ below, top, onMake, onBlock, onClose }: { below: boolean; top: number; onMake: () => void; onBlock?: () => void; onClose: () => void }) {
  const first = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  useEffect(() => { first.current?.focus() }, [])
  useEffect(() => {
    const outside = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null
      if (menu.current && target && !menu.current.contains(target) && !target.closest('[data-slot]')) onClose()
    }
    document.addEventListener('mousedown', outside)
    return () => document.removeEventListener('mousedown', outside)
  }, [onClose])
  const item = 'flex min-h-11 w-full items-center rounded-md px-3 text-sm hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-court-500'
  return (
    <div
      ref={menu} role="menu" data-placement={below ? 'below' : 'above'} className="absolute left-12 z-30 w-56 rounded-[10px] border bg-white p-1 shadow-[0_6px_20px_rgba(0,0,0,.16)]" style={{ top }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') { event.stopPropagation(); onClose(); return }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
        const items = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
        if (!items.length) return
        event.preventDefault()
        const at = items.indexOf(document.activeElement as HTMLElement)
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : event.key === 'ArrowDown' ? Math.min(items.length - 1, at + 1) : Math.max(0, at - 1)
        items[next].focus()
      }}
    >
      <button ref={first} type="button" role="menuitem" className={item} onClick={onMake}>{COPY.makeAvailable}</button>
      {onBlock && <button type="button" role="menuitem" className={item} onClick={onBlock}>{COPY.blockThisTime}</button>}
    </div>
  )
}

export interface BlockSheetProps {
  draft: BlockDraft
  frame: DayFrame
  dateText: string
  issue: FieldIssue | null
  banner: string | null
  busy: boolean
  onDraft: (draft: BlockDraft) => void
  onSubmit: () => void
  onClose: () => void
}

export function BlockSheet({ draft, frame, dateText, issue, banner, busy, onDraft, onSubmit, onClose }: BlockSheetProps) {
  const titleId = useId()
  const base = useId()
  const at = (field: 'start' | 'end' | 'recurrence' | 'until' | 'note'): FieldIssue | null => (issue && issue.field === field ? issue : null)
  const formLevel = issue && (issue.field === 'none' || issue.field === 'court') ? issue.text : banner
  const wallChange = (key: 'startWall' | 'endWall', passKey: 'startPass' | 'endPass') => (wall: string) => onDraft({ ...draft, [key]: wall, [passKey]: null })
  const weekly = draft.recurrence === 'weekly'
  return (
    <Sheet title={COPY.blockThisTime} titleId={titleId} onClose={onClose}>
      <form noValidate onSubmit={(event) => { event.preventDefault(); onSubmit() }}>
        <p className="text-sm text-muted-foreground">{COPY.blockSub.replace('{date}', dateText)}</p>
        {formLevel && <p role="alert" className="mt-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{formLevel}</p>}
        <TimeField id={`${base}-start`} label={COPY.start} wall={draft.startWall} pass={draft.startPass} frame={frame} issue={at('start')} onWall={wallChange('startWall', 'startPass')} onPass={(pass) => onDraft({ ...draft, startPass: pass })} />
        <TimeField id={`${base}-end`} label={COPY.end} wall={draft.endWall} pass={draft.endPass} frame={frame} issue={at('end')} onWall={wallChange('endWall', 'endPass')} onPass={(pass) => onDraft({ ...draft, endPass: pass })} />
        <fieldset className="mt-3">
          <div role="radiogroup" className="grid grid-cols-2 gap-1 rounded-xl bg-gray-100 p-1" aria-describedby={at('recurrence') ? `${base}-recurrence-error` : undefined}>
            {([['once', COPY.once], ['weekly', COPY.weekly]] as const).map(([value, label]) => (
              <label key={value} className={cn('flex min-h-11 cursor-pointer items-center justify-center rounded-lg text-sm font-semibold', draft.recurrence === value ? 'bg-white shadow' : 'text-muted-foreground')}>
                <input type="radio" name={`${base}-recurrence`} className="sr-only" checked={draft.recurrence === value} onChange={() => onDraft({ ...draft, recurrence: value, ...(value === 'once' ? { until: '' } : {}) })} />
                {label}
              </label>
            ))}
          </div>
          {at('recurrence') && <p id={`${base}-recurrence-error`} role="alert" className="mt-1 text-sm text-red-700">{at('recurrence')!.text}</p>}
        </fieldset>
        {weekly ? (
          <div className="mt-3 space-y-2">
            <p className="text-sm text-muted-foreground">{repeatSummary(draft.date, draft.until)}</p>
            <div>
              <label htmlFor={`${base}-until`} className="mb-1 block text-sm font-medium">{COPY.untilLabel}</label>
              <input
                id={`${base}-until`} type="date" min={earliestUntil(draft.date)} value={draft.until} aria-invalid={at('until') ? true : undefined} aria-describedby={at('until') ? `${base}-until-error` : undefined}
                className="min-h-11 w-full rounded-xl border px-3" onChange={(event) => onDraft({ ...draft, until: event.target.value })}
              />
              {at('until') && <p id={`${base}-until-error`} role="alert" className="mt-1 text-sm text-red-700">{at('until')!.text}</p>}
            </div>
            {draft.until && <button type="button" className="flex min-h-11 items-center rounded-xl border px-4 text-sm font-semibold hover:bg-gray-50" onClick={() => onDraft({ ...draft, until: '' })}>{COPY.clearDate}</button>}
          </div>
        ) : <p className="mt-3 text-sm text-muted-foreground">{COPY.justThisDay}</p>}
        <div className="mt-3">
          <textarea
            rows={2} maxLength={BLOCK_NOTE_MAX} value={draft.note} placeholder={COPY.notePlaceholder} aria-label={COPY.notePlaceholder} aria-invalid={at('note') ? true : undefined}
            className="w-full rounded-xl border px-3 py-2 text-base sm:text-sm" onChange={(event) => onDraft({ ...draft, note: event.target.value })}
          />
          {at('note') && <p role="alert" className="mt-1 text-sm text-red-700">{at('note')!.text}</p>}
        </div>
        <button type="submit" aria-disabled={busy || undefined} className="mt-4 flex min-h-11 w-full items-center justify-center rounded-xl bg-court-500 px-4 text-sm font-semibold text-white aria-disabled:opacity-50">{COPY.blockButton}</button>
      </form>
    </Sheet>
  )
}
