'use client'

import Link from 'next/link'
import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { EmptyState } from '@/components/page'
import { DayGrid } from '@/components/calendar-grid/day-grid'
import { agendaTitle, buildAgenda, isDashed, whoseColor } from '@/lib/calendar-agenda'
import { dayModelOf, toneFor, weekDatesOf, weekRangeOf } from '@/lib/calendar-days'
import { gutterFor, lineTop } from '@/lib/calendar-grid/geometry'
import { hourLines } from '@/lib/calendar-grid/frame'
import { CALENDAR_LIST_COPY } from '@/lib/calendar-format'
import { monthModel, MONTH_DOTS, nextMonth, prevMonth } from '@/lib/calendar-month'
import { inScope, selectedKey, type CalendarScope, type ScopeItem } from '@/lib/calendar-scope'
import { calendarHref, inCalendarRange } from '@/lib/calendar-view'
import { addDays, formatTime } from '@/lib/time'
import { cn } from '@/lib/utils'

const clock = (at: string, zone: string) => formatTime(at, zone).replace(':00 ', ' ')
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export type CalendarMode = 'list' | 'day' | 'week' | 'month'

export function CalendarContent({ scope, mode, zone, date, hideToday = false }: { scope: CalendarScope; mode: CalendarMode; zone: string; date: string; hideToday?: boolean }) {
  const [picked, setPicked] = useState<{ signature: string; key: string } | null>(null)
  const selected = selectedKey(scope.chips, picked && picked.signature === scope.signature ? picked.key : null)
  const items = inScope(scope.items, selected)
  return (
    <div className="space-y-6">
      {scope.chips.length > 1 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
          {scope.chips.map((c) => (
            <button key={c.key} type="button" aria-pressed={selected === c.key} onClick={() => setPicked({ signature: scope.signature, key: c.key })}
              className={cn('flex min-h-11 items-center rounded-2xl border px-3 text-[0.82rem] font-medium', selected === c.key ? 'border-clay-500 bg-clay-50 text-clay-700' : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50')}>
              {c.label}
            </button>
          ))}
        </div>
      )}
      {mode === 'list' && <Agenda scope={scope} items={items} zone={zone} />}
      {mode === 'day' && <Day scope={scope} items={items} zone={zone} date={date} />}
      {mode === 'week' && <Week scope={scope} items={items} zone={zone} date={date} />}
      {mode === 'month' && <Month scope={scope} items={items} date={date} hideToday={hideToday} />}
    </div>
  )
}

function Agenda({ scope, items, zone }: { scope: CalendarScope; items: ScopeItem[]; zone: string }) {
  if (scope.empty) return <EmptyState title={scope.empty.text} action={{ href: scope.empty.action.path, label: scope.empty.action.label }} />
  const days = buildAgenda(items, scope.today)
  return (
    <div className="space-y-4">
      {days.map((d) => (
        <section key={d.date} aria-label={d.title} className="space-y-2">
          <h2 className="text-sm font-semibold text-muted-foreground">{d.title}</h2>
          {d.emptyToday ? <p className="text-sm text-muted-foreground">{CALENDAR_LIST_COPY.nothingToday}</p>
            : d.items.map((i) => <AgendaRow key={i.id} item={i} zone={zone} />)}
        </section>
      ))}
    </div>
  )
}

function AgendaRow({ item, zone }: { item: ScopeItem; zone: string }) {
  const color = whoseColor(item.whose.color)
  const dashed = isDashed(item)
  const cancelled = item.status?.key === 'cancelled'
  const sub = [item.place, item.who].filter(Boolean).join(' · ')
  return (
    <Link href={item.path} className={cn('flex w-full items-start gap-2.5 rounded-xl px-3 py-2.5', dashed ? cn('border-[1.5px] border-dashed bg-white', color.ink, color.edge) : cn(color.fill, color.ink), cancelled && 'line-through opacity-50')}>
      <div className="w-[62px] flex-none text-xs tabular-nums">
        <b className="block text-[0.82rem]">{clock(item.startsAt, zone)}</b>
        {clock(item.endsAt, zone)}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex items-start gap-1.5">
          <b className="flex-1 text-sm font-semibold">{item.title}</b>
          {item.pay && <span className={cn('self-start whitespace-nowrap rounded-lg bg-white px-[7px] py-0.5 text-[11px] font-semibold', item.pay.key === 'not_paid' ? 'bg-red-100 text-red-700' : 'text-gray-500')}>{item.pay.label}</span>}
        </div>
        {sub && <small className="text-xs text-gray-500">{sub}</small>}
        {item.zoneNote && <small className="text-xs text-gray-500">{item.zoneNote}</small>}
        {item.status && !cancelled && <div className="text-xs font-medium">{item.status.label}</div>}
        {item.clash && <div className="text-xs font-semibold text-red-700">{item.clash}</div>}
      </div>
    </Link>
  )
}

function Month({ scope, items, date, hideToday }: { scope: CalendarScope; items: ScopeItem[]; date: string; hideToday: boolean }) {
  const model = monthModel(date, scope.today, items)
  const prev = prevMonth(date)
  const next = nextMonth(date)
  const arrow = 'flex h-11 w-11 items-center justify-center rounded-lg text-clay-500 hover:bg-gray-100'
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        {inCalendarRange(prev, scope.today)
          ? <Link href={calendarHref({ view: 'month', date: prev })} className={arrow} aria-label="Earlier"><ChevronLeft className="h-5 w-5" aria-hidden /></Link>
          : <span className={cn(arrow, 'opacity-30')} aria-hidden><ChevronLeft className="h-5 w-5" /></span>}
        <h2 className="text-center text-[1.06rem] font-bold tracking-[-0.02em]">{model.title}</h2>
        <div className="flex items-center gap-1">
          {!hideToday && <Link href={calendarHref({ view: 'month', date: scope.today })} className="flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold text-court-500 hover:bg-gray-100">Today</Link>}
          {inCalendarRange(next, scope.today)
            ? <Link href={calendarHref({ view: 'month', date: next })} className={arrow} aria-label="Later"><ChevronRight className="h-5 w-5" aria-hidden /></Link>
            : <span className={cn(arrow, 'opacity-30')} aria-hidden><ChevronRight className="h-5 w-5" /></span>}
        </div>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center" role="grid" aria-label={model.title}>
        {WEEKDAYS.map((w) => <div key={w} role="columnheader" className="py-1 text-xs font-semibold text-muted-foreground">{w}</div>)}
        {model.weeks.flat().map((cell, i) => cell === null
          ? <div key={`blank-${i}`} role="gridcell" aria-hidden />
          : (
            <Link key={cell.date} role="gridcell" href={calendarHref({ view: 'day', date: cell.date })} data-date={cell.date}
              aria-label={`${cell.date}${cell.items ? `, ${cell.items} ${cell.items === 1 ? 'item' : 'items'}` : ''}`}
              className={cn('flex min-h-11 flex-col items-center justify-center rounded-lg text-sm hover:bg-gray-100', cell.isToday && 'bg-clay-50 font-bold text-clay-700')}>
              {cell.day}
              <span className="mt-0.5 flex h-1.5 gap-0.5" aria-hidden>
                {cell.marks.map((m) => <i key={m} className={cn('block h-1.5 w-1.5 rounded-full', MONTH_DOTS[m])} />)}
              </span>
            </Link>
          ))}
      </div>
    </div>
  )
}

const ARROW = 'flex h-11 w-11 items-center justify-center rounded-lg text-clay-500 hover:bg-gray-100'
const LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']
const shortDay = (date: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(new Date(`${date}T00:00:00Z`))

function Arrow({ href, label, side }: { href: string | null; label: string; side: 'left' | 'right' }) {
  const Icon = side === 'left' ? ChevronLeft : ChevronRight
  return href
    ? <Link href={href} className={ARROW} aria-label={label}><Icon className="h-5 w-5" aria-hidden /></Link>
    : <span className={cn(ARROW, 'opacity-30')} aria-hidden><Icon className="h-5 w-5" /></span>
}

function ViewNav({ view, date, today, title, step }: { view: 'day' | 'week'; date: string; today: string; title: string; step: number }) {
  const hop = (to: string) => (inCalendarRange(to, today) ? calendarHref({ view, date: to }) : null)
  return (
    <div className="flex items-center justify-between gap-2">
      <Arrow href={hop(addDays(date, -step))} label="Earlier" side="left" />
      <h2 className="text-center text-[1.06rem] font-bold tracking-[-0.02em] tabular-nums">{title}</h2>
      <div className="flex items-center gap-1">
        <Link href={calendarHref({ view, date: today })} className="flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold text-court-500 hover:bg-gray-100">Today</Link>
        <Arrow href={hop(addDays(date, step))} label="Later" side="right" />
      </div>
    </div>
  )
}

function Day({ scope, items, zone, date }: { scope: CalendarScope; items: ScopeItem[]; zone: string; date: string }) {
  const dates = weekDatesOf(date)
  const dayItems = items.filter((i) => i.date === date)
  const model = dayModelOf(date, zone, dayItems)
  const live = dayItems.filter((i) => i.status?.key !== 'cancelled')
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-0.5">
        <Arrow href={inCalendarRange(addDays(date, -7), scope.today) ? calendarHref({ view: 'day', date: addDays(date, -7) }) : null} label="Earlier week" side="left" />
        {dates.map((d, i) => {
          const marks = new Set(items.filter((x) => x.date === d && x.status?.key !== 'cancelled').map((x) => x.whose.color)).size
          return (
            <Link key={d} href={calendarHref({ view: 'day', date: d })} data-date={d} aria-current={d === date ? 'date' : undefined} aria-label={d}
              className={cn('flex min-h-11 flex-1 flex-col items-center justify-center rounded-lg py-1 text-center', d === date ? 'bg-gray-900 text-white' : d === scope.today ? 'bg-clay-50' : 'hover:bg-gray-100')}>
              <small className={cn('text-[11px]', d === date ? 'text-white' : 'text-muted-foreground')}>{LETTERS[i]}</small>
              <b className="text-[0.95rem]">{Number(d.slice(8))}</b>
              <i className={cn('block h-3.5 text-xs not-italic', d === date ? 'text-white' : 'text-clay-700')} aria-hidden>{marks ? '•' : ''}</i>
            </Link>
          )
        })}
        <Arrow href={inCalendarRange(addDays(date, 7), scope.today) ? calendarHref({ view: 'day', date: addDays(date, 7) }) : null} label="Later week" side="right" />
      </div>
      <ViewNav view="day" date={date} today={scope.today} title={agendaTitle(date, scope.today)} step={1} />
      {scope.empty ? <EmptyState title={scope.empty.text} action={{ href: scope.empty.action.path, label: scope.empty.action.label }} />
        : !live.length ? <p className="text-sm text-muted-foreground">{CALENDAR_LIST_COPY.nothingOnDay}</p>
          : model.status === 'ok' ? <DayGrid model={model} toneOf={toneFor(dayItems)} />
            : <div className="space-y-2">{dayItems.map((i) => <AgendaRow key={i.id} item={i} zone={zone} />)}</div>}
    </div>
  )
}

function Week({ scope, items, zone, date }: { scope: CalendarScope; items: ScopeItem[]; zone: string; date: string }) {
  const dates = weekDatesOf(date)
  const models = dates.map((d) => dayModelOf(d, zone, items.filter((i) => i.date === d)))
  const range = weekRangeOf(models)
  const anchor = models.find((m) => m.status === 'ok' && m.frame.lengthMin === 24 * 60)
  const lines = anchor && range ? hourLines(anchor.frame, range.fromMin, range.toMin) : []
  const gutter = gutterFor(lines.map((l) => l.label))
  const tone = toneFor(items)
  const anyLive = items.some((i) => dates.includes(i.date) && i.status?.key !== 'cancelled')
  return (
    <div className="space-y-3">
      <ViewNav view="week" date={date} today={scope.today} title={`${shortDay(dates[0])} – ${shortDay(dates[6])}`} step={7} />
      {scope.empty && <EmptyState title={scope.empty.text} action={{ href: scope.empty.action.path, label: scope.empty.action.label }} />}
      <div className="flex rounded-[7px] border bg-white" role="group" aria-label={`${shortDay(dates[0])} – ${shortDay(dates[6])}`}>
        {range && lines.length > 0 && (
          <div className="shrink-0" style={{ width: gutter }} aria-hidden="true">
            <div className="h-11" />
            <div className="relative" style={{ height: lineTop(range.fromMin, range.toMin) }}>
              {lines.map((line) => line.label && <div key={line.key} className="absolute left-0 text-[10px] leading-tight text-muted-foreground" style={{ top: lineTop(range.fromMin, line.atMin) + 2 }}>{line.label}</div>)}
            </div>
          </div>
        )}
        <div className="grid min-w-0 flex-1 grid-cols-7">
          {dates.map((d, i) => (
            <section key={d} className={cn('min-w-0 px-px', d === scope.today && 'rounded-lg bg-clay-50')} aria-label={agendaTitle(d, scope.today)}>
              <Link href={calendarHref({ view: 'day', date: d })} data-date={d} className="flex h-11 flex-col items-center justify-center text-center">
                <small className="text-[10px] text-muted-foreground">{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][i]}</small>
                <b className={cn('text-sm', d === scope.today && 'text-clay-700')}>{Number(d.slice(8))}</b>
              </Link>
              {range && models[i].status === 'ok' && models[i].frame.lengthMin === 24 * 60 && <DayGrid model={models[i]} bare range={range} toneOf={tone} />}
            </section>
          ))}
        </div>
      </div>
      {!anyLive && !scope.empty && <p className="text-sm text-muted-foreground">{CALENDAR_LIST_COPY.nothingThisWeek}</p>}
    </div>
  )
}
