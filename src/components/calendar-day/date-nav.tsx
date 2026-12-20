import Link from 'next/link'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { EP, epButton, epChip } from '@/components/emerald/styles'
import { weekDatesOf } from '@/lib/calendar-days'
import { calendarHref, inCalendarRange } from '@/lib/calendar-view'
import { addDays } from '@/lib/time'
import { cn } from '@/lib/utils'

const ARROW = cn(epButton({ surface: 'green', variant: 'tinted' }), 'w-11 px-0 max-md:w-10')
const TODAY_LINK = cn(epButton({ surface: 'green', variant: 'secondary' }), 'px-3 text-sm')
const LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']

function Arrow({ href, label, side }: { href: string | null; label: string; side: 'left' | 'right' }) {
  const Icon = side === 'left' ? ChevronLeft : ChevronRight
  return href
    ? <Link href={href} className={ARROW} aria-label={label}><Icon className="h-5 w-5" aria-hidden /></Link>
    : <span className={cn(ARROW, 'opacity-30')} aria-hidden><Icon className="h-5 w-5" /></span>
}

export function Nav({ prev, next, title, today, tabular = false }: { prev: string | null; next: string | null; title: string; today: string | null; tabular?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <Arrow href={prev} label="Earlier" side="left" />
      <h2 className={cn('text-center text-[1.06rem] font-bold tracking-[-0.02em] max-md:text-base', EP.text.onGreen, tabular && 'tabular-nums')}>{title}</h2>
      <div className="flex items-center gap-1">
        {today && <Link href={today} className={TODAY_LINK}>Today</Link>}
        <Arrow href={next} label="Later" side="right" />
      </div>
    </div>
  )
}

export function DayStrip({ date, today, marked }: { date: string; today: string; marked: ReadonlySet<string> }) {
  const dates = weekDatesOf(date)
  const hop = (to: string) => (inCalendarRange(to, today) ? calendarHref({ view: 'day', date: to }) : null)
  return (
    <div className="flex items-center gap-0.5">
      <Arrow href={hop(addDays(date, -7))} label="Earlier week" side="left" />
      {dates.map((d, i) => {
        const on = d === date
        const filled = !on && d === today
        return (
          <Link key={d} href={calendarHref({ view: 'day', date: d })} data-date={d} aria-current={on ? 'date' : undefined} aria-label={d}
            className={cn(epChip({ surface: 'green', selected: on }), 'min-h-11 flex-1 flex-col gap-0 rounded-lg px-0 py-1 text-center max-md:min-h-10', !on && d !== today && 'border-transparent bg-transparent')}>
            <small className={cn('text-[11px]', on ? EP.text.link : filled ? EP.text.onGreen : EP.text.onGreenSub)}>{LETTERS[i]}</small>
            <b className="text-[0.95rem] max-md:text-sm">{Number(d.slice(8))}</b>
            <i className={cn('block h-1.5 w-1.5 rounded-full', marked.has(d) ? (on ? EP.dot : EP.dotLime) : 'bg-transparent')} aria-hidden />
          </Link>
        )
      })}
      <Arrow href={hop(addDays(date, 7))} label="Later week" side="right" />
    </div>
  )
}
