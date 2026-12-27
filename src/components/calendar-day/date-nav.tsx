import Link from 'next/link'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { EP, epButton } from '@/components/emerald/styles'
import { TodayLink } from '@/components/calendar-day/today-link'
import { weekDatesOf } from '@/lib/calendar-days'
import { calendarHref } from '@/lib/calendar-view'
import { cn } from '@/lib/utils'

const ARROW = 'grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white text-emerald-pearl-text-on-white'
const TODAY_LINK = cn(epButton({ surface: 'green', variant: 'secondary' }), 'px-3 text-sm')
const LETTERS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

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
      <h2 className={cn('text-center text-[1.06rem] font-bold tracking-[-0.02em] max-md:text-base', EP.text.title, tabular && 'tabular-nums')}>{title}</h2>
      <div className="flex items-center gap-1">
        {today && (today.startsWith('#') ? <TodayLink href={today} className={TODAY_LINK}>Today</TodayLink> : <Link href={today} className={TODAY_LINK}>Today</Link>)}
        <Arrow href={next} label="Later" side="right" />
      </div>
    </div>
  )
}

export function DayStrip({ date, marked }: { date: string; marked: ReadonlySet<string> }) {
  const dates = weekDatesOf(date)
  return (
    <div className="flex items-center gap-0.5">
      {dates.map((d, i) => {
        const on = d === date
        return (
          <Link key={d} href={calendarHref({ view: 'day', date: d })} data-date={d} aria-current={on ? 'date' : undefined} aria-label={d}
            className={cn('flex min-h-11 flex-1 flex-col items-center gap-0 rounded-lg px-0 py-1 text-center max-md:min-h-10', on ? 'bg-[#4F7463]' : 'bg-transparent')}>
            <small className={cn('text-[11px]', on ? 'text-white' : EP.text.secondary)}>{LETTERS[i]}</small>
            <b className={cn('text-[11px] font-bold', on ? 'text-white' : EP.text.title)}>{Number(d.slice(8))}</b>
            <i className={cn('block h-1.5 w-1.5 rounded-full', marked.has(d) ? (on ? 'bg-white' : EP.dot) : 'bg-transparent')} aria-hidden />
          </Link>
        )
      })}
    </div>
  )
}
