import Link from 'next/link'
import { CircleUser, Info, Tent, Trophy, User, Users, CircleDot } from 'lucide-react'
import type { CalendarKind } from '@/lib/calendar-format'
import type { CalendarItem } from '@/server/modules/calendar/coach'
import { cn } from '@/lib/utils'
import { EP, epButton, epChip } from '@/components/emerald/styles'
import { bookingPath } from '@/server/modules/bookings/links'
import { originPath, withCalendarOrigin } from '@/lib/calendar-origin'

const KIND_ICON: Record<CalendarKind, typeof User> = { lesson: User, group_lesson: Users, hitting: CircleDot, camp: Tent, tournament: Trophy, booking: CircleUser }

const PILL = cn(epChip({ surface: 'sheet', selected: false }), 'min-h-0 gap-1 rounded-full px-2 py-0.5 text-xs font-medium')

function KindTag({ kind, label }: { kind: CalendarKind; label: string }) {
  const Icon = KIND_ICON[kind]
  return <span className={PILL}><Icon className="h-3 w-3" aria-hidden />{label}</span>
}

export const calendarItemHref = ({ link }: CalendarItem) => link.sessionId ? `/sessions/${link.sessionId}` : link.bookingId ? bookingPath(link.bookingId)
  : link.registrationId ? `/r/${link.registrationId}` : `/events/${link.eventId}/days/${link.dayId}`

export function CalendarCard({ item, origin }: { item: CalendarItem; origin?: string }) {
  return (
    <Link href={originPath(calendarItemHref(item), origin)} className={cn(EP.row, 'block py-3', (item.open || item.cancelled) && 'opacity-60')}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className={cn('font-semibold tabular-nums', EP.text.title)}>{item.timeText}</span>
        <KindTag kind={item.kind} label={item.kindLabel} />
        {item.statusLabel && <span className={cn('text-xs font-medium', EP.text.danger)}>{item.statusLabel}</span>}
        {item.dayText && <span className={cn('text-xs', EP.text.secondary)}>{item.dayText}</span>}
      </div>
      <div className={cn('mt-1 font-bold', EP.text.title, item.cancelled && 'line-through')}>{item.title}</div>
      {item.place && <div className={cn('text-sm', EP.text.secondary)}>{item.place}</div>}
      {item.who && <div className={cn('text-sm', EP.text.title)}>{item.who}</div>}
      {(item.notPaid || item.alerts.length > 0) && (
        <div className="mt-1 flex flex-wrap gap-2 text-xs font-medium">
          {item.notPaid && <span className={PILL}>{item.notPaid}</span>}
          {item.alerts.map((a) => <span key={a} className={cn(PILL, EP.text.danger)}>{a}</span>)}
        </div>
      )}
    </Link>
  )
}

export function Segments({ options, light = false, full = false }: { options: { href: string; label: string; active: boolean }[]; light?: boolean; full?: boolean }) {
  return (
    <div className={light ? cn(full ? 'grid w-full' : 'inline-grid', 'auto-cols-fr grid-flow-col gap-1 rounded-xl border border-white/30 p-0.5 text-[0.85rem]') : 'inline-flex rounded-xl border bg-white p-1 text-sm'} role="tablist">
      {options.map((o) => (
        <Link key={o.href} href={o.href} role="tab" aria-selected={o.active}
          className={light
            ? cn(epChip({ surface: 'green', selected: o.active }), 'min-h-11 rounded-[9px] text-[0.85rem]', full && 'flex-1')
            : cn('rounded-lg px-3 py-1.5 font-medium', o.active ? 'bg-clay-500 text-white' : 'text-muted-foreground hover:text-foreground')}>{o.label}</Link>
      ))}
    </div>
  )
}

const ADD_HREFS = { lesson: '/offerings/new', group: '/offerings/new?kind=group', hitting: '/offerings/new?kind=hitting', camp: '/events/new', tournament: '/events/new?kind=match' } as const

const addHref = (key: keyof typeof ADD_HREFS, start?: { date: string; time: string }) => {
  if (!start) return ADD_HREFS[key]
  const query = key === 'lesson' || key === 'group' || key === 'hitting' ? `date=${start.date}&time=${start.time}` : `date=${start.date}`
  return `${ADD_HREFS[key]}${ADD_HREFS[key].includes('?') ? '&' : '?'}${query}`
}

export function CalendarActions({ today, addItems, addOrigin, moreItems, moreLook }: { today: string | null; addItems: { key: keyof typeof ADD_HREFS; label: string }[]; addOrigin?: string; moreItems: { href: string; label: string }[]; moreLook?: 'coach' }) {
  return (
    <>
      {today && <Link href={today} className={cn(epButton({ surface: 'green', variant: 'secondary' }), 'px-3 text-sm')}>Today</Link>}
      <MoreMenu items={moreItems} look={moreLook} />
      <AddMenu items={addItems} origin={addOrigin} tone="light" />
    </>
  )
}

const MORE_PANEL = 'absolute right-0 z-30 mt-2 w-56 max-w-[calc(100vw-2rem)] rounded-xl border bg-white p-1 shadow-lg'

const MORE_ITEM = 'flex min-h-11 items-center rounded-lg px-3 text-sm hover:bg-gray-50'

const COACH_MORE_PANEL = "absolute right-0 z-30 mt-2 max-w-[calc(100vw-2rem)] rounded-xl p-1 md:w-56 md:border md:bg-white md:shadow-lg max-md:w-[205px] max-md:bg-[#343437] max-md:text-white max-md:shadow-[0_10px_30px_#0003] max-md:before:pointer-events-none max-md:before:absolute max-md:before:-top-1.5 max-md:before:right-4 max-md:before:h-3 max-md:before:w-3 max-md:before:rotate-45 max-md:before:rounded-sm max-md:before:bg-[#343437] max-md:before:content-['']"

const COACH_MORE_ITEM = "relative flex min-h-11 items-center md:rounded-lg md:px-3 md:text-sm md:hover:bg-gray-50 max-md:gap-2.5 max-md:rounded-[7px] max-md:px-[11px] max-md:py-2 max-md:text-[22px] max-md:leading-[30px] max-md:hover:bg-white/10 max-md:focus-visible:outline max-md:focus-visible:outline-2 max-md:focus-visible:-outline-offset-2 max-md:focus-visible:outline-white max-md:[&:not(:first-child)]:after:pointer-events-none max-md:[&:not(:first-child)]:after:absolute max-md:[&:not(:first-child)]:after:left-[41px] max-md:[&:not(:first-child)]:after:right-0 max-md:[&:not(:first-child)]:after:top-0 max-md:[&:not(:first-child)]:after:h-px max-md:[&:not(:first-child)]:after:bg-white/20 max-md:[&:not(:first-child)]:after:content-['']"

export function MoreMenu({ items, look }: { items: { href: string; label: string }[]; look?: 'coach' }) {
  if (!items.length) return null
  const coach = look === 'coach'
  return (
    <details className="relative">
      <summary aria-label="More" className={cn(epButton({ surface: 'green', variant: 'secondary' }), 'w-11 cursor-pointer list-none px-0 text-xl')}>⋯</summary>
      <div className={coach ? COACH_MORE_PANEL : MORE_PANEL}>
        {items.map((i) => (
          <Link key={i.href} href={i.href} className={coach ? COACH_MORE_ITEM : MORE_ITEM}>
            {coach && <Info className="h-[18px] w-[18px] shrink-0 md:hidden" aria-hidden />}
            {i.label}
          </Link>
        ))}
      </div>
    </details>
  )
}

export function AddMenu({ items, start, origin, small, tone }: { items: { key: keyof typeof ADD_HREFS; label: string }[]; start?: { date: string; time: string }; origin?: string; small?: boolean; tone?: 'light' }) {
  if (!items.length) return null
  return (
    <details className="relative">
      <summary className={cn('flex cursor-pointer list-none items-center justify-center font-semibold', tone === 'light' ? 'rounded-lg' : 'rounded-xl', small ? cn(epButton({ surface: 'sheet', variant: 'tinted' }), 'w-11 px-0 text-lg') : tone === 'light' ? cn(epButton({ surface: 'green', variant: 'primary' }), 'w-11 px-0 text-xl') : 'h-11 w-11 bg-clay-500 text-xl text-white')} aria-label={start ? `Add on ${start.date}` : 'Add'}>+</summary>
      <div className={cn('absolute z-30 mt-2 w-56 max-w-[calc(100vw-2rem)] rounded-xl border bg-white p-1 shadow-lg', small || tone === 'light' ? 'right-0' : 'left-0 sm:left-auto sm:right-0')}>
        {items.map((i) => <Link key={i.key} href={origin && i.key === 'hitting' ? withCalendarOrigin(addHref(i.key, start), origin) : addHref(i.key, start)} className="flex min-h-11 items-center rounded-lg px-3 text-sm hover:bg-gray-50">{i.label}</Link>)}
      </div>
    </details>
  )
}
