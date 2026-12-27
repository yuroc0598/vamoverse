import Link from 'next/link'
import type { SeriesSession } from '@/api/types.gen'
import { dateButtonLabel, dateNeedsTime } from './which-date'
import { cn } from '@/lib/utils'

export function WhichDateButtons({ sessions, pickedId, timeZone, query, notes }: {
  sessions: SeriesSession[]
  pickedId: string
  timeZone: string
  query: { players?: string; from?: string; for?: string }
  notes?: Record<string, { grey: boolean; note: string | null }>
}) {
  const kept = new URLSearchParams()
  kept.set('sheet', '1')
  if (query.players) kept.set('players', query.players)
  if (query.from) kept.set('from', query.from)
  if (query.for) kept.set('for', query.for)
  const suffix = kept.toString() ? `?${kept.toString()}` : ''
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-medium">Which date</h2>
      <div className="flex flex-wrap gap-2">
        {sessions.map((s) => {
          const current = s.id === pickedId
          const grey = notes?.[s.id]?.grey ?? false
          const note = notes?.[s.id]?.note ?? null
          const label = dateButtonLabel(s, timeZone, dateNeedsTime(sessions, s.id, timeZone))
          return (
            <span key={s.id} className="space-y-1">
              {grey && !current ? (
                <span className="flex min-h-11 items-center rounded-xl border border-gray-200 bg-gray-50 px-3.5 text-sm font-medium text-muted-foreground">{label}</span>
              ) : (
                <Link
                  href={`/s/${s.id}${suffix}`}
                  aria-current={current ? 'true' : undefined}
                  className={cn(
                    'flex min-h-11 items-center rounded-xl border px-3.5 text-sm font-medium',
                    current ? 'border-clay-500 bg-clay-500 text-white' : 'bg-white hover:border-clay-500',
                  )}
                >
                  {label}
                </Link>
              )}
              {grey && !current && note && <span className="block text-xs text-muted-foreground">{note}</span>}
            </span>
          )
        })}
      </div>
    </section>
  )
}
