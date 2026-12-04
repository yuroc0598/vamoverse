'use client'

import Link from 'next/link'
import { useState } from 'react'
import { EmptyState } from '@/components/page'
import { buildAgenda, isDashed, whoseColor } from '@/lib/calendar-agenda'
import { CALENDAR_LIST_COPY } from '@/lib/calendar-format'
import { inScope, selectedKey, type CalendarScope, type ScopeItem } from '@/lib/calendar-scope'
import { formatTime } from '@/lib/time'
import { cn } from '@/lib/utils'

const clock = (at: string, zone: string) => formatTime(at, zone).replace(':00 ', ' ')

export function CalendarContent({ scope, zone }: { scope: CalendarScope; zone: string }) {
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
      <Agenda scope={scope} items={items} zone={zone} />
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
