'use client'

import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { httpWriter, type RefreshRange, type Writer } from '@/lib/calendar-grid/availability-client'
import { CALENDAR_DRAFT_COPY as COPY, slotLabel } from '@/lib/calendar-grid/copy'
import { blockedMessage, draftForBlock, draftForFragment, draftForSlot, resolvedCourtId, resolveWall, type BlockDraft, type Draft, type FieldIssue } from '@/lib/calendar-grid/form'
import { planBlock, planRemove, planWrite, seedFromHeld, settleBlock, settleWrite, type LiveRead, type Mode, type Settle } from '@/lib/calendar-grid/controller'
import { focusAfterClose, mayMoveFocus, rovingNext, targetAfterRemoval } from '@/lib/calendar-grid/focus'
import { clockLabel, dateLabel, hourLines, rangeLabel } from '@/lib/calendar-grid/frame'
import { gutterFor, lineTop, rectOf } from '@/lib/calendar-grid/geometry'
import { gridFrom, type FragmentInfo, type GridDay, type SourceDay } from '@/lib/calendar-grid/read'
import { NO_SELECTION, selectionReducer, slotKey } from '@/lib/calendar-grid/selection'
import { emptySlots, type EmptySlot } from '@/lib/calendar-grid/slots'
import type { SelectionState } from '@/lib/calendar-grid/selection'
import { visibleRange } from '@/lib/calendar-grid/model'
import { dayToneOf, dismissForScope, scopedModel, writesAllowed } from '@/lib/calendar-day-scope'
import { gridPermissions } from '@/lib/calendar-grid/permissions'
import { CALENDAR_VIEW_LABELS } from '@/lib/calendar-view'
import { cn } from '@/lib/utils'
import { DayGrid, type OverlayContext } from './day-grid'
import { BlockSheet, EditorSheet, RemoveSheet, SlotMenu, ViewSheet } from './availability-sheet'
import { useDayScope } from '@/components/calendar-day/day-scope'

export interface CalendarGridProps {
  view: 'day' | 'week'
  dates: string[]
  read: LiveRead
  sources: SourceDay[]
  today: string
  fallback: ReactNode
  writer?: Writer
  dayHrefs?: Record<string, string>
  now?: () => number
}

interface Target { day: GridDay; fragment: FragmentInfo; startMin: number; endMin: number }

const MENU_ITEM = 44
const MENU_PAD = 8
const MENU_GAP = 6

export function CalendarGrid({ view, dates, read: initial, sources, today, fallback, writer = httpWriter, dayHrefs, now = Date.now }: CalendarGridProps) {
  const scope = useDayScope()
  const [read, setRead] = useState<LiveRead>(initial)
  const grid = useMemo(() => gridFrom({ read, days: sources, dates }), [read, sources, dates])
  const [selection, dispatch] = useReducer(selectionReducer, NO_SELECTION)
  const [mode, setMode] = useState<Mode>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [blockDraft, setBlockDraft] = useState<BlockDraft | null>(null)
  const [issue, setIssue] = useState<FieldIssue | null>(null)
  const [banner, setBanner] = useState<string | null>(null)
  const [held, setHeld] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  const [target, setTarget] = useState<Target | null>(null)
  const [tabKey, setTabKey] = useState<string | null>(null)
  const trigger = useRef<HTMLElement | null>(null)
  const slotEls = useRef(new Map<string, HTMLElement>())
  const container = useRef<HTMLDivElement>(null)
  const bannerEl = useRef<HTMLParagraphElement>(null)
  const [refocus, setRefocus] = useState<{ date: string; startsAt: string } | null>(null)
  const [refocusFree, setRefocusFree] = useState<{ date: string; startMin: number } | null>(null)

  const range: RefreshRange = { from: dates[0], to: dates[dates.length - 1] }
  const revision = read.revision

  useEffect(() => {
    if (banner && mode === null) bannerEl.current?.focus()
  }, [banner, mode])

  useEffect(() => {
    if (!refocusFree) return
    const root = container.current
    const active = document.activeElement
    if (root && mayMoveFocus({ activeIsBody: !active || active === document.body, activeInsideClosingSurface: Boolean(active && active.closest('[role="dialog"], [role="menu"]')) })) {
      const keys = [...root.querySelectorAll<HTMLElement>('[data-slot]')].map((el) => el.dataset.slot as string)
      const target = targetAfterRemoval(keys, refocusFree.date, refocusFree.startMin)
      const el = target.kind === 'slot' ? root.querySelector<HTMLElement>(`[data-slot="${target.key}"]`) : root.querySelector<HTMLElement>(`[data-day="${refocusFree.date}"]`)
      el?.focus()
    }
    setRefocusFree(null)
  }, [refocusFree, read])

  useEffect(() => {
    if (!refocus) return
    const el = container.current?.querySelector<HTMLElement>(`[data-span-date="${refocus.date}"][data-span-starts-at="${refocus.startsAt}"]`)
    el?.focus()
    setRefocus(null)
  }, [refocus, read])

  const restoreFocus = useCallback(() => {
    const el = trigger.current
    const active = document.activeElement
    const verdict = focusAfterClose({ triggerStillVisible: Boolean(el && el.isConnected), focusInsideSurface: Boolean(active && active.closest('[role="dialog"], [role="menu"]')), focusOnBody: active === document.body || active === null })
    if (verdict === 'trigger') el?.focus()
  }, [])

  const registerSlot = useCallback((key: string, el: HTMLElement | null) => {
    if (el) slotEls.current.set(key, el)
    else slotEls.current.delete(key)
  }, [])

  const slotKeys = useCallback(() => [...slotEls.current.keys()], [])

  const close = useCallback(() => {
    dispatch({ type: 'dismiss' })
    setMode(null)
    setDraft(null)
    setIssue(null)
    setBanner(null)
    setHeld(null)
    setTarget(null)
    setBlockDraft(null)
    restoreFocus()
  }, [restoreFocus])

  const surface = { mode, draft, blockDraft, target, slot: selection.slot }
  const dismissNow = dismissForScope({ scope, busy, surface })
  useEffect(() => {
    if (dismissNow) close()
  }, [dismissNow, close])

  if (!grid.ok) return <>{fallback}</>
  const { meta, days } = grid
  const can = gridPermissions(meta)
  const minimum = meta.minimumMinutes

  const byDate = new Map(days.map((d) => [d.date, d]))
  const selectedDay = selection.slot ? byDate.get(selection.slot.date) ?? null : null
  const frame = selectedDay?.model.frame ?? null

  const seed = (next: Draft): Draft => seedFromHeld(next, held)

  const pickSlot = (slot: EmptySlot, el: HTMLElement) => {
    if (!writesAllowed(scope)) return
    trigger.current = el
    setBanner(null)
    dispatch({ type: 'pick-empty', slot: { date: slot.date, startMin: slot.startMin, endMin: slot.endMin } })
    setTabKey(slot.key)
  }

  const pickSpan = (day: GridDay, span: { key: string; startMin: number; endMin: number }, el: HTMLElement) => {
    if (!writesAllowed(scope) || !can.editSpans) return
    const fragment = day.fragments[span.key]
    if (!fragment) return
    trigger.current = el
    setBanner(null)
    dispatch({ type: 'pick-fragment', slot: { date: day.date, startMin: span.startMin, endMin: span.endMin } })
    setTarget({ day, fragment, startMin: span.startMin, endMin: span.endMin })
    if (held && held.mode === 'edit') {
      setDraft(seed(draftForFragment(day.model.frame, { startMin: span.startMin, endMin: span.endMin, startsAt: fragment.startsAt, endsAt: fragment.endsAt, occurrenceKey: fragment.occurrenceKey, recurrence: fragment.recurrence, court: fragment.court })))
      setHeld(null)
      setMode('edit')
    } else {
      setMode('view')
    }
  }

  const makeAvailable = () => {
    if (!writesAllowed(scope) || !can.make) return
    if (!selection.slot || !selectedDay) return
    dispatch({ type: 'menu-choose' })
    setDraft(seed(draftForSlot(selectedDay.model.frame, selection.slot.startMin, minimum)))
    setHeld(null)
    setMode('make')
  }

  const makeBlock = () => {
    if (!writesAllowed(scope)) return
    if (!selection.slot || !selectedDay || !meta.blockAllowed || !selectedDay.blockable) return
    dispatch({ type: 'menu-choose' })
    setBlockDraft(draftForBlock(selectedDay.model.frame, selection.slot.startMin))
    setHeld(null)
    setMode('block')
  }

  const startEdit = () => {
    if (!writesAllowed(scope) || !can.editSpans) return
    if (!target) return
    setDraft(seed(draftForFragment(target.day.model.frame, { startMin: target.startMin, endMin: target.endMin, startsAt: target.fragment.startsAt, endsAt: target.fragment.endsAt, occurrenceKey: target.fragment.occurrenceKey, recurrence: target.fragment.recurrence, court: target.fragment.court })))
    setHeld(null)
    setMode('edit')
  }

  const currentCourt = target ? target.fragment.court : null
  const shownCourt = draft ? resolvedCourtId(draft, meta.courts.list, currentCourt) : null

  const reconcile = async () => {
    const fresh = await writer.read(range, meta.role)
    if (fresh.ok) setRead(fresh.read)
  }

  const settle = (s: Settle, removedStartMin: number | null = null) => {
    setRead(s.read)
    setMode(s.mode)
    setDraft(s.draft)
    setIssue(s.issue)
    setBanner(s.banner)
    setHeld(s.held)
    if (s.selection === 'dismiss') dispatch({ type: 'dismiss' })
    if (s.selection === 'hold') dispatch({ type: 'hold' })
    if (s.clearTarget) setTarget(null)
    if (s.toast) toast.success(s.toast)
    if (s.refocusStartsAt && selectedDay) setRefocus({ date: selectedDay.date, startsAt: s.refocusStartsAt })
    else if (s.selection === 'dismiss' && removedStartMin !== null && selectedDay) setRefocusFree({ date: selectedDay.date, startMin: removedStartMin })
    else if (s.selection === 'dismiss') restoreFocus()
  }

  const submit = async () => {
    if (!writesAllowed(scope) || !can.save) return
    if (!draft || !selectedDay || busy) return
    const plan = planWrite({ draft, frame: selectedDay.model.frame, nowMs: now(), minimumMinutes: minimum, courtResolved: shownCourt !== null, revision, role: meta.role })
    if (plan.kind === 'blocked') { setIssue(plan.issue); return }
    setBusy(true)
    setIssue(null)
    setBanner(null)
    const outcome = plan.kind === 'add' ? await writer.add(plan.input) : await writer.edit(plan.input)
    setBusy(false)
    settle(settleWrite({ outcome, kind: plan.kind, draft, mode, read, savedStartsAt: plan.startsAt }))
    void reconcile()
  }

  const remove = async (repeat: 'once' | 'every_week') => {
    if (!writesAllowed(scope) || !can.editSpans || !target || busy) return
    const input = planRemove({ target: { occurrenceKey: target.fragment.occurrenceKey, startsAt: target.fragment.startsAt, endsAt: target.fragment.endsAt }, scope: repeat, revision, role: meta.role })
    if (!input) return
    setBusy(true)
    const outcome = await writer.remove(input)
    setBusy(false)
    settle(settleWrite({ outcome, kind: 'remove', draft: null, mode, read, savedStartsAt: null }), target.startMin)
    void reconcile()
  }

  const submitBlock = async () => {
    if (!writesAllowed(scope)) return
    if (!blockDraft || !selectedDay || busy) return
    const plan = planBlock({ draft: blockDraft, frame: selectedDay.model.frame, nowMs: now(), revision, role: meta.role })
    if (plan.kind === 'blocked') { setIssue(plan.issue); return }
    setBusy(true)
    setIssue(null)
    setBanner(null)
    const outcome = await writer.block(plan.input)
    setBusy(false)
    const settled = settleBlock({ outcome, read, message: blockedMessage(blockDraft) })
    if (settled.mode === null) setBlockDraft(null)
    settle(settled, outcome.ok ? plan.startMin : null)
    void reconcile()
  }

  const overlayFor = (day: GridDay) => {
    return function SlotOverlay(ctx: OverlayContext) {
      return (
        <SlotLayer
          day={day} ctx={ctx} today={today} nowMs={nowMs} selection={selection} stopKey={stopKey} onPick={pickSlot} onTab={setTabKey} register={registerSlot} keys={slotKeys}
          menu={selection.surface === 'menu' && selection.slot && selection.slot.date === day.date ? selection.slot : null} onMake={makeAvailable} onBlock={meta.blockAllowed && day.blockable ? makeBlock : undefined} onCloseMenu={close}
        />
      )
    }
  }

  const renderSpan = (day: GridDay) => {
    return function SpanRender(span: { key: string; startMin: number; endMin: number }, label: string) {
      return (
        <SpanButton interactive={can.editSpans} day={day} span={span} label={label} fragment={day.fragments[span.key]} selected={selection.slot ? slotKey(selection.slot) === slotKey({ date: day.date, startMin: span.startMin, endMin: span.endMin }) : false} onPick={pickSpan} />
      )
    }
  }

  const week = view === 'week'
  const normal = days.filter((d) => d.model.frame.lengthMin === 24 * 60)
  const union = normal.length
    ? normal.map((d) => visibleRange(d.model.frame, [...d.model.items, ...d.model.busy, ...d.model.availability.spans]))
    : []
  const weekRange = union.length ? { fromMin: Math.min(...union.map((r) => r.fromMin)), toMin: Math.max(...union.map((r) => r.toMin)) } : null
  const gutterFrame = normal[0]?.model.frame ?? null
  const gutterLines = gutterFrame && weekRange ? hourLines(gutterFrame, weekRange.fromMin, weekRange.toMin) : []
  const gutterPx = gutterFor(gutterLines.map((l) => l.label))

  const nowMs = now()
  const rangeOfDay = (d: GridDay) => (week && weekRange && d.model.frame.lengthMin === 24 * 60
    ? weekRange
    : visibleRange(d.model.frame, [...[...d.model.items, ...d.model.busy].filter((i) => !i.cancelled), ...d.model.availability.spans]))
  const allSlots = days.flatMap((d) => (!week || d.model.frame.lengthMin === 24 * 60 ? emptySlots(d.model, { today, nowMs, range: rangeOfDay(d) }) : []))
  const stopKey = tabKey && allSlots.some((slot) => slot.key === tabKey) ? tabKey : allSlots[0]?.key ?? null

  const sheet = (() => {
    if (!selectedDay || !frame) return null
    if (mode === 'view' && target) {
      return <ViewSheet dateText={dateLabel(frame)} range={rangeLabel(frame, target.startMin, target.endMin)} weekly={target.fragment.recurrence === 'weekly'} onEdit={startEdit} onRemove={() => (target.fragment.recurrence === 'weekly' ? setMode('remove') : void remove('once'))} onClose={close} />
    }
    if (mode === 'block' && blockDraft) {
      return (
        <BlockSheet draft={blockDraft} frame={frame} dateText={dateLabel(frame)} issue={issue} banner={banner} busy={busy}
          onDraft={(next) => { setBlockDraft(next); if (issue && issue.field !== 'none') setIssue(null) }} onSubmit={() => void submitBlock()} onClose={close} />
      )
    }
    if (mode === 'remove') return <RemoveSheet onJustThis={() => void remove('once')} onEveryWeek={() => void remove('every_week')} onClose={close} />
    if ((mode === 'make' || mode === 'edit') && draft) {
      const start = resolveWall(frame, draft.startWall, draft.startPass)
      const end = resolveWall(frame, draft.endWall, draft.endPass)
      return (
        <EditorSheet
          draft={draft} frame={frame} dateText={dateLabel(frame)} courts={meta.courts.list} shownCourt={shownCourt} issue={issue} banner={banner}
          courtPrompt={can.prompt ? COPY.pickCourt : null} saveDisabled={!can.save || shownCourt === null || !start.ok || !end.ok || revision === undefined} busy={busy}
          onDraft={(next) => { setDraft(next); if (issue && issue.field !== 'none') setIssue(null) }} onSubmit={() => void submit()} onClose={close}
        />
      )
    }
    return null
  })()

  return (
    <div ref={container} data-calendar-view={view}>
      {banner && mode === null && <p ref={bannerEl} tabIndex={-1} role="alert" data-grid-banner className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 outline-none">{banner}</p>}
      {!week && days[0] && (
        <DayGrid model={scopedModel(days[0].model, scope)} range={rangeOfDay(days[0])} toneOf={dayToneOf} renderSpan={scope === 'play' ? undefined : renderSpan(days[0])} overlay={scope === 'play' ? undefined : overlayFor(days[0])} />
      )}
      {week && (
        <div className="overflow-x-auto rounded-[7px] border bg-white focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-court-500" role="region" tabIndex={0} aria-label={`${days[0].title} – ${days[days.length - 1].title}`} data-week>
          <div className="flex min-w-max">
            {gutterLines.length > 0 && weekRange && gutterFrame && (
              <div className="sticky left-0 z-10 shrink-0 bg-white" style={{ width: gutterPx }} aria-hidden="true">
                <div className="h-8" />
                <div className="relative" style={{ height: lineTop(weekRange.fromMin, weekRange.toMin) }}>
                  {gutterLines.map((line) => line.label && <div key={line.key} className="absolute left-0 text-xs text-muted-foreground" style={{ top: lineTop(weekRange.fromMin, line.atMin) + 2 }}>{line.label}</div>)}
                </div>
              </div>
            )}
            {days.map((day) => (
              <section key={day.date} className={cn('w-40 shrink-0 px-1', day.isToday && 'rounded-2xl bg-clay-50')} aria-label={day.title}>
                {day.model.frame.lengthMin === 24 * 60 && weekRange
                  ? (
                    <>
                      <h2 className={cn('mb-1 h-8 truncate text-sm font-semibold', day.isToday ? 'text-clay-700' : 'text-muted-foreground')}>{day.title}</h2>
                      <DayGrid model={scopedModel(day.model, scope)} bare range={weekRange} toneOf={dayToneOf} renderSpan={scope === 'play' ? undefined : renderSpan(day)} overlay={scope === 'play' ? undefined : overlayFor(day)} />
                    </>
                  )
                  : (
                    <>
                      <h2 className="mb-1 flex h-8 items-center text-sm font-semibold">
                        {dayHrefs?.[day.date] ? <Link href={dayHrefs[day.date]} data-day-fallback={day.date} className="truncate text-court-500 underline underline-offset-2">{day.title} · {CALENDAR_VIEW_LABELS.day}</Link> : <span className="truncate">{day.title}</span>}
                      </h2>
                      <div aria-hidden="true" data-day-fallback-box={day.date} className="rounded-lg border border-dashed border-gray-300" style={{ height: weekRange ? lineTop(weekRange.fromMin, weekRange.toMin) : 120 }} />
                    </>
                  )}
              </section>
            ))}
          </div>
        </div>
      )}
      {writesAllowed(scope) && sheet}
    </div>
  )
}

interface SlotLayerProps {
  day: GridDay
  ctx: OverlayContext
  today: string
  nowMs: number
  selection: SelectionState
  stopKey: string | null
  onPick: (slot: EmptySlot, el: HTMLElement) => void
  onTab: (key: string) => void
  register: (key: string, el: HTMLElement | null) => void
  keys: () => string[]
  menu: { date: string; startMin: number; endMin: number } | null
  onMake: () => void
  onBlock?: () => void
  onCloseMenu: () => void
}

function SlotLayer({ day, ctx, today, nowMs, selection, stopKey, onPick, onTab, register, keys, menu, onMake, onBlock, onCloseMenu }: SlotLayerProps) {
  const slots = emptySlots(day.model, { today, nowMs, range: { fromMin: ctx.fromMin, toMin: ctx.toMin } })
  const menuRect = menu ? rectOf(ctx.fromMin, menu) : null
  const menuHeight = MENU_PAD + MENU_ITEM * (onBlock ? 2 : 1)
  const below = menuRect ? menuRect.top + menuRect.height + MENU_GAP + menuHeight <= ctx.height : true
  const frame = day.model.frame
  return (
    <>
      {slots.map((slot) => {
        const selected = selection.slot ? slotKey(selection.slot) === slotKey(slot) : false
        const rect = rectOf(ctx.fromMin, slot)
        return (
          <button
            key={slot.key} type="button" data-slot={slot.key} data-selected={selected || undefined} tabIndex={stopKey === slot.key ? 0 : -1}
            aria-label={slotLabel(dateLabel(frame), clockLabel(frame, slot.startMin))} aria-haspopup="menu" aria-expanded={selected && selection.surface === 'menu'}
            ref={(el) => register(slot.key, el)}
            className={cn('absolute rounded-lg hover:bg-[#f4f5f7] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-court-500', selected && 'bg-[#e8edf3] shadow-[inset_0_0_0_1px_#737982]')}
            style={{ top: rect.top, height: rect.height, left: ctx.gutter + 2, right: 2 }}
            onFocus={() => onTab(slot.key)}
            onClick={(event) => onPick(slot, event.currentTarget)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
                const next = rovingNext(keys(), slot.key, event.key)
                if (next) { event.preventDefault(); document.querySelector<HTMLElement>(`[data-slot="${next}"]`)?.focus() }
              }
            }}
          />
        )
      })}
      {menu && menuRect && <SlotMenu below={below} top={below ? menuRect.top + menuRect.height + MENU_GAP : Math.max(0, menuRect.top - menuHeight - MENU_GAP)} onMake={onMake} onBlock={onBlock} onClose={onCloseMenu} />}
    </>
  )
}

function SpanButton({ interactive, day, span, label, fragment, selected, onPick }: {
  interactive: boolean; day: GridDay; span: { key: string; startMin: number; endMin: number }; label: string; fragment: FragmentInfo | undefined; selected: boolean
  onPick: (day: GridDay, span: { key: string; startMin: number; endMin: number }, el: HTMLElement) => void
}) {
  return (
    <>
      <b>{COPY.available}</b>
      {fragment && interactive && (
        <button
          type="button" data-span-date={day.date} data-span-starts-at={fragment.startsAt} data-selected={selected || undefined} aria-label={label} aria-haspopup="dialog"
          className={cn('absolute inset-0 rounded-lg text-left focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-court-500', selected && 'bg-[#e8edf3] shadow-[inset_0_0_0_1px_#737982]')}
          onClick={(event) => onPick(day, span, event.currentTarget)}
        />
      )}
    </>
  )
}
