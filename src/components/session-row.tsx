import Link from 'next/link'
import { MapPin } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { KIND_LABELS, levelLabel, priceLabel, seatsLabel, SERIES_GAP_COPY } from '@/lib/format'
import { formatDayHeading, formatSessionRange } from '@/lib/time'
import type { SessionView } from '@/server/modules/schedule/sessions'

export function SessionRow({ session, href, showPrice = true, aside, priceText = null, flat = false }: {
  session: SessionView; href: string; showPrice?: boolean; aside?: React.ReactNode; priceText?: string | null; flat?: boolean
}) {
  const level = levelLabel(session.levelSystem, session.levelMin, session.levelMax)
  const cancelled = session.status === 'cancelled'
  return (
    <Link href={href} className={flat ? 'relative flex min-h-[62px] items-start justify-between gap-3 px-4 py-2.5 transition-colors after:pointer-events-none after:absolute after:bottom-0 after:left-4 after:right-0 after:h-px after:bg-border last:after:hidden hover:bg-[#fafafa]' : 'flex items-start justify-between gap-3 rounded-xl border bg-white p-4 transition-colors hover:border-clay-500'}>
      <div className="min-w-0">
        <div className="text-sm text-muted-foreground">{formatSessionRange(session.startsAt, session.endsAt, session.timezone)}</div>
        <div className={`font-semibold ${cancelled ? 'line-through' : ''}`}>{session.title}</div>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {KIND_LABELS[session.kind] !== session.title && <span>{KIND_LABELS[session.kind]}</span>}
          {level && <span>{level}</span>}
          {session.locationName && <span className="flex items-center gap-1"><MapPin className="h-3 w-3" aria-hidden />{session.locationName}</span>}
          {showPrice && <span>{priceText ?? priceLabel(session.priceCents, session.methods)}</span>}
        </div>
      </div>
      <div className="shrink-0 text-right">
        {cancelled ? <Badge variant="error">Cancelled</Badge> : aside ?? (
          <Badge variant={session.seatsTaken >= session.capacity ? 'muted' : 'success'}>
            {session.offeringStatus !== 'active' && session.status === 'scheduled' ? SERIES_GAP_COPY.stoppedSeats : seatsLabel(session.seatsTaken, session.capacity, session.waitlistCount)}
          </Badge>
        )}
      </div>
    </Link>
  )
}

export function groupByDay<T extends { startsAt: Date | string; timezone: string }>(items: T[]): { day: string; items: T[] }[] {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const day = formatDayHeading(item.startsAt, item.timezone)
    groups.set(day, [...(groups.get(day) ?? []), item])
  }
  return [...groups].map(([day, list]) => ({ day, items: list }))
}
