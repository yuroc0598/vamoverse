'use client'

import Link from 'next/link'
import { useState, type ReactNode } from 'react'
import { EmeraldPage } from '@/components/emerald/page'
import { EP, epChip } from '@/components/emerald/styles'
import { EmptyState } from '@/components/page'
import { DayGrid } from '@/components/calendar-grid/day-grid'
import { ScrollToNow } from '@/components/calendar-day/scroll-to-now'
import { visibleRange } from '@/lib/calendar-grid/model'
import { LOOK } from '@/components/calendar-grid/look'
import { DayStrip, Nav } from '@/components/calendar-day/date-nav'
import { agendaTitle, buildAgenda, isDashed } from '@/lib/calendar-agenda'
import { dayModelOf, weekDatesOf, weekRangeOf } from '@/lib/calendar-days'
import { gutterFor, lineTop } from '@/lib/calendar-grid/geometry'
import { hourLines } from '@/lib/calendar-grid/frame'
import { CALENDAR_LIST_COPY } from '@/lib/calendar-format'
import { monthModel, nextMonth, prevMonth } from '@/lib/calendar-month'
import { heldChip, holdChip, inScope, selectedKey, type CalendarScope, type ScopeItem } from '@/lib/calendar-scope'
import { todayOffScreen } from '@/lib/calendar-today'
import { calendarHref, inCalendarRange } from '@/lib/calendar-view'
import { addDays, formatTime } from '@/lib/time'
import { cn } from '@/lib/utils'

const clock = (at: string, zone: string) => formatTime(at, zone).replace(':00 ', ' ')
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export type CalendarMode = 'list' | 'day' | 'week' | 'month'

export interface CalendarFrame {
  actions?: ReactNode
  tabs: ReactNode
  above?: ReactNode
}

const PILL = cn(epChip({ surface: 'sheet', selected: false }), 'min-h-0 rounded-lg px-[7px] py-0.5 text-[11px]')

export const tonedBlock = (item: ScopeItem) => (isDashed(item) ? EP.pendingBlock : EP.block)

export function CalendarContent({ scope, mode, zone, date, hideToday = false, frame, after, nowMin = null }: { scope: CalendarScope; mode: CalendarMode; zone: string; date: string; hideToday?: boolean; frame: CalendarFrame; after?: ReactNode; nowMin?: number | null }) {
  const [picked, setPicked] = useState<{ signature: string; key: string } | null>(() => { const key = heldChip(scope.signature); return key ? { signature: scope.signature, key } : null })
  const selected = selectedKey(scope.chips, picked && picked.signature === scope.signature ? picked.key : null)
  const items = inScope(scope.items, selected)
  const chips = scope.chips.length > 1 && (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
      {scope.chips.map((c) => (
        <button key={c.key} type="button" aria-pressed={selected === c.key} onClick={() => { holdChip(scope.signature, c.key); setPicked({ signature: scope.signature, key: c.key }) }} className={epChip({ surface: 'green', selected: selected === c.key })}>
          {c.label}
        </button>
      ))}
    </div>
  )
  const nav = mode === 'day' ? <DayNav scope={scope} items={items} date={date} hideToday={hideToday} />
    : mode === 'week' ? <WeekNav scope={scope} date={date} hideToday={hideToday} />
      : mode === 'month' ? <MonthNav scope={scope} date={date} hideToday={hideToday} /> : null
  return (
    <EmeraldPage title="Calendar" size="calendar" actions={frame.actions} controls={<>{frame.tabs}{chips}{nav}</>}>
      <div className="space-y-4">
        {frame.above}
        {mode === 'list' && <Agenda scope={scope} items={items} zone={zone} />}
        {mode === 'day' && <Day scope={scope} items={items} zone={zone} date={date} nowMin={nowMin} />}
        {mode === 'week' && <Week scope={scope} items={items} zone={zone} date={date} />}
        {mode === 'month' && <Month scope={scope} items={items} date={date} />}
        {after}
      </div>
    </EmeraldPage>
  )
}

function Agenda({ scope, items, zone }: { scope: CalendarScope; items: ScopeItem[]; zone: string }) {
  if (scope.empty) return <EmptyState title={scope.empty.text} action={{ href: scope.empty.action.path, label: scope.empty.action.label }} />
  const days = buildAgenda(items, scope.today)
  return (
    <div className="space-y-4">
      {days.map((d) => (
        <section key={d.date} aria-label={d.title}>
          <h2 className={cn('pb-1 text-[0.79rem] font-[670] tracking-[0.008em]', EP.text.title)}>{d.title}</h2>
          {d.emptyToday ? <p className={cn('text-sm', EP.text.secondary)}>{CALENDAR_LIST_COPY.nothingToday}</p>
            : <div>{d.items.map((i) => <AgendaRow key={i.id} item={i} zone={zone} />)}</div>}
        </section>
      ))}
    </div>
  )
}

function AgendaRow({ item, zone }: { item: ScopeItem; zone: string }) {
  const dashed = isDashed(item)
  const cancelled = item.status?.key === 'cancelled'
  const sub = [item.place, item.who].filter(Boolean).join(' · ')
  return (
    <Link href={item.path} className={cn('flex w-full items-start gap-2.5 py-2.5 tabular-nums', dashed ? cn('my-1 px-3', EP.pendingBlock) : cn(EP.row, 'last:border-b'), cancelled && 'line-through')}>
      <div className={cn('w-[62px] flex-none text-xs tabular-nums', EP.text.secondary)}>
        <b className={cn('block text-[0.82rem]', EP.text.title)}>{clock(item.startsAt, zone)}</b>
        {clock(item.endsAt, zone)}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex items-start gap-1.5">
          <b className={cn('flex-1 text-sm font-semibold', EP.text.title)}>{item.title}</b>
          {item.pay && <span className={cn('self-start whitespace-nowrap', PILL)}>{item.pay.label}</span>}
        </div>
        {sub && <small className={cn('text-xs', EP.text.secondary)}>{sub}</small>}
        {item.zoneNote && <small className={cn('text-xs', EP.text.secondary)}>{item.zoneNote}</small>}
        {item.status && <div className={cn('text-xs font-medium', EP.text.title)}>{item.status.label}</div>}
        {item.clash && <div className={cn('text-xs font-semibold', EP.text.title)}>{item.clash}</div>}
      </div>
    </Link>
  )
}

function MonthNav({ scope, date, hideToday }: { scope: CalendarScope; date: string; hideToday: boolean }) {
  const model = monthModel(date, scope.today, [])
  const prev = prevMonth(date)
  const next = nextMonth(date)
  return (
    <Nav title={model.title} prev={inCalendarRange(prev, scope.today) ? calendarHref({ view: 'month', date: prev }) : null} next={inCalendarRange(next, scope.today) ? calendarHref({ view: 'month', date: next }) : null}
      today={!hideToday && todayOffScreen('month', date, scope.today) ? calendarHref({ view: 'day', date: scope.today, now: '1' }) : null} />
  )
}

function Month({ scope, items, date }: { scope: CalendarScope; items: ScopeItem[]; date: string }) {
  const model = monthModel(date, scope.today, items)
  return (
    <div className="grid grid-cols-7 gap-0.5 text-center" role="grid" aria-label={model.title}>
      {WEEKDAYS.map((w) => <div key={w} role="columnheader" className={cn('py-1 text-[11px] font-semibold', EP.text.secondary)}>{w}</div>)}
      {model.weeks.flat().map((cell, i) => cell === null
        ? <div key={`blank-${i}`} role="gridcell" aria-hidden />
        : (
          <Link key={cell.date} role="gridcell" href={calendarHref({ view: 'day', date: cell.date })} data-date={cell.date}
            aria-label={`${cell.date}${cell.items ? `, ${cell.items} ${cell.items === 1 ? 'item' : 'items'}` : ''}`} aria-current={cell.isToday ? 'date' : undefined}
            className={cn('flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-lg text-[13px]', EP.text.title, cell.isToday ? EP.cellSelected : LOOK.hover)}>
            {cell.day}
            <span className="flex h-1.5 gap-0.5" aria-hidden>
              {cell.marks.map((m) => <i key={m} className={cn('block h-1.5 w-1.5 rounded-full', EP.dot)} />)}
            </span>
          </Link>
        ))}
    </div>
  )
}

const shortDay = (date: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(new Date(`${date}T00:00:00Z`))

function DayNav({ scope, items, date, hideToday }: { scope: CalendarScope; items: ScopeItem[]; date: string; hideToday: boolean }) {
  const hop = (to: string) => (inCalendarRange(to, scope.today) ? calendarHref({ view: 'day', date: to }) : null)
  const marked = new Set(items.filter((x) => x.status?.key !== 'cancelled').map((x) => x.date))
  return (
    <div className="space-y-2">
      <DayStrip date={date} today={scope.today} marked={marked} />
      <Nav title={agendaTitle(date, scope.today)} prev={hop(addDays(date, -1))} next={hop(addDays(date, 1))} tabular
        today={!hideToday && todayOffScreen('day', date, scope.today) ? calendarHref({ view: 'day', date: scope.today, now: '1' }) : null} />
    </div>
  )
}

function Day({ scope, items, zone, date, nowMin = null }: { scope: CalendarScope; items: ScopeItem[]; zone: string; date: string; nowMin?: number | null }) {
  const dayItems = items.filter((i) => i.date === date)
  const model = dayModelOf(date, zone, dayItems)
  const live = dayItems.filter((i) => i.status?.key !== 'cancelled')
  return scope.empty ? <EmptyState title={scope.empty.text} action={{ href: scope.empty.action.path, label: scope.empty.action.label }} />
    : !live.length ? <p className={cn('text-sm', EP.text.secondary)}>{CALENDAR_LIST_COPY.nothingOnDay}</p>
      : model.status === 'ok' ? <><DayGrid model={model} toneOf={toneOf(dayItems)} />{nowMin != null && date === scope.today && <ScrollToNow date={date} nowMin={nowMin} {...visibleRange(model.frame, [...model.items.filter((i) => !i.cancelled), ...model.busy.filter((i) => !i.cancelled), ...model.availability.spans])} />}</>
        : <div>{dayItems.map((i) => <AgendaRow key={i.id} item={i} zone={zone} />)}</div>
}

function toneOf(items: ScopeItem[]): (item: { id: string }) => string | null {
  const byId = new Map(items.map((i) => [i.id, i]))
  return (item) => { const source = byId.get(item.id); return source ? tonedBlock(source) : null }
}

function WeekNav({ scope, date, hideToday }: { scope: CalendarScope; date: string; hideToday: boolean }) {
  const dates = weekDatesOf(date)
  const hop = (to: string) => (inCalendarRange(to, scope.today) ? calendarHref({ view: 'week', date: to }) : null)
  return (
    <Nav title={`${shortDay(dates[0])} – ${shortDay(dates[6])}`} prev={hop(addDays(date, -7))} next={hop(addDays(date, 7))} tabular
      today={!hideToday && todayOffScreen('week', date, scope.today) ? calendarHref({ view: 'day', date: scope.today, now: '1' }) : null} />
  )
}

function Week({ scope, items, zone, date }: { scope: CalendarScope; items: ScopeItem[]; zone: string; date: string }) {
  const dates = weekDatesOf(date)
  const models = dates.map((d) => dayModelOf(d, zone, items.filter((i) => i.date === d)))
  const range = weekRangeOf(models)
  const anchor = models.find((m) => m.status === 'ok' && m.frame.lengthMin === 24 * 60)
  const lines = anchor && range ? hourLines(anchor.frame, range.fromMin, range.toMin) : []
  const gutter = gutterFor(lines.map((l) => l.label))
  const tone = toneOf(items)
  const anyLive = items.some((i) => dates.includes(i.date) && i.status?.key !== 'cancelled')
  return (
    <div className="space-y-3">
      {scope.empty && <EmptyState title={scope.empty.text} action={{ href: scope.empty.action.path, label: scope.empty.action.label }} />}
      <div className={cn('flex rounded-[7px] border', EP.hairline)} role="group" aria-label={`${shortDay(dates[0])} – ${shortDay(dates[6])}`}>
        {range && lines.length > 0 && (
          <div className="shrink-0" style={{ width: gutter }} aria-hidden="true">
            <div className="h-11" />
            <div className="relative" style={{ height: lineTop(range.fromMin, range.toMin) }}>
              {lines.map((line) => line.label && <div key={line.key} className={cn('absolute left-0 text-[10px] leading-tight', EP.text.secondary)} style={{ top: lineTop(range.fromMin, line.atMin) + 2 }}>{line.label}</div>)}
            </div>
          </div>
        )}
        <div className="grid min-w-0 flex-1 grid-cols-7">
          {dates.map((d, i) => (
            <section key={d} className={cn('min-w-0 px-px', d === scope.today && cn('rounded-lg', EP.block))} aria-label={agendaTitle(d, scope.today)}>
              <Link href={calendarHref({ view: 'day', date: d })} data-date={d} className="flex h-11 flex-col items-center justify-center text-center">
                <small className={cn('text-[10px]', EP.text.secondary)}>{WEEKDAYS[i]}</small>
                <b className={cn('text-sm', d === scope.today ? EP.text.link : EP.text.title)}>{Number(d.slice(8))}</b>
              </Link>
              {range && models[i].status === 'ok' && models[i].frame.lengthMin === 24 * 60 && <DayGrid model={models[i]} bare range={range} toneOf={tone} />}
            </section>
          ))}
        </div>
      </div>
      {!anyLive && !scope.empty && <p className={cn('text-sm', EP.text.secondary)}>{CALENDAR_LIST_COPY.nothingThisWeek}</p>}
    </div>
  )
}
