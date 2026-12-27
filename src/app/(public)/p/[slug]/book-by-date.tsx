'use client'

import { useMemo, useState, type ReactNode } from 'react'
import { SessionRow, groupByDay } from '@/components/session-row'
import { withFrom } from '@/lib/back'
import { RequestLessonPanel, type LessonRequestPanelProps } from '@/components/request-lesson'
import type { PublicSession } from '@/api/types.gen'

export type BookableSession = PublicSession & {
  aside?: ReactNode
}

const dayChip = (startsAt: Date | string, timezone: string) => {
  const d = new Date(startsAt)
  const wd = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: timezone }).format(d)
  const md = new Intl.DateTimeFormat('en-US', { month: 'numeric', day: 'numeric', timeZone: timezone }).format(d)
  return `${wd} ${md}`
}

export function BookByDate({ sessions, lessonRequest, forPlayerId, fromPath }: { sessions: BookableSession[]; lessonRequest?: LessonRequestPanelProps | null; forPlayerId?: string | null; fromPath?: string | null }) {
  const groups = useMemo(() => groupByDay(sessions), [sessions])
  const query = forPlayerId ? `?for=${forPlayerId}` : ''
  const link = (id: string): string => {
    const href = `/s/${id}${query}`
    return fromPath ? withFrom(href, fromPath) : href
  }
  const [selected, setSelected] = useState<string | null>(null)
  const visible = selected === null ? groups : groups.filter((g) => g.day === selected)
  if (groups.length === 0 && lessonRequest) {
    return <RequestLessonPanel {...lessonRequest} />
  }
  if (groups.length <= 1) {
    return (
      <div className="space-y-5">
        {groups.map(({ day, items }) => (
          <div key={day}>
            <h3 className="mb-2 text-sm font-semibold text-muted-foreground">{day}</h3>
            <div className="space-y-2">{items.map((s) => <SessionRow key={s.id} session={s} href={link(s.id)} aside={s.aside} />)}</div>
          </div>
        ))}
      </div>
    )
  }
  return (
    <div>
      <div className="mb-3 flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Filter by date">
        <button
          type="button"
          role="tab"
          aria-selected={selected === null}
          onClick={() => setSelected(null)}
          className={`shrink-0 rounded-full border px-3 py-1.5 text-sm ${selected === null ? 'border-[#4F7463] bg-[#4F7463] text-white' : 'border-border bg-white'}`}
        >
          All
        </button>
        {groups.map(({ day, items }) => (
          <button
            key={day}
            type="button"
            role="tab"
            aria-selected={selected === day}
            onClick={() => setSelected(selected === day ? null : day)}
            className={`shrink-0 rounded-full border px-3 py-1.5 text-sm ${selected === day ? 'border-[#4F7463] bg-[#4F7463] text-white' : 'border-border bg-white'}`}
          >
            {dayChip(items[0].startsAt, items[0].timezone)}
          </button>
        ))}
      </div>
      <div className="space-y-5">
        {visible.map(({ day, items }) => (
          <div key={day}>
            <h3 className="mb-2 text-sm font-semibold text-muted-foreground">{day}</h3>
            <div className="space-y-2">{items.map((s) => <SessionRow key={s.id} session={s} href={link(s.id)} aside={s.aside} />)}</div>
          </div>
        ))}
      </div>
    </div>
  )
}
