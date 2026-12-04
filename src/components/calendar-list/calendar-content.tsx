'use client'

import Link from 'next/link'
import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { EmptyState } from '@/components/page'
import { buildAgenda, isDashed, whoseColor } from '@/lib/calendar-agenda'
import { CALENDAR_LIST_COPY } from '@/lib/calendar-format'
import { monthModel, MONTH_DOTS, nextMonth, prevMonth } from '@/lib/calendar-month'
import { inScope, selectedKey, type CalendarScope, type ScopeItem } from '@/lib/calendar-scope'
import { calendarHref, inCalendarRange } from '@/lib/calendar-view'
import { formatTime } from '@/lib/time'
import { cn } from '@/lib/utils'

const clock = (at: string, zone: string) => formatTime(at, zone).replace(':00 ', ' ')
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function CalendarContent({ scope, mode, zone, date }: { scope: CalendarScope; mode: 'list' | 'month'; zone: string; date: string }) {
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
      {mode === 'list' ? <Agenda scope={scope} items={items} zone={zone} /> : <Month scope={scope} items={items} date={date} />}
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

function Month({ scope, items, date }: { scope: CalendarScope; items: ScopeItem[]; date: string }) {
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
          <Link href={calendarHref({ view: 'month', date: scope.today })} className="flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold text-court-500 hover:bg-gray-100">Today</Link>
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
