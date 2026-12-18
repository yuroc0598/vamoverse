"use client"
import { useState } from 'react'
import Link from 'next/link'
import { ChevronRight, PiggyBank } from 'lucide-react'
import { Avatar } from '@/components/avatar'
import { EpBack } from '@/components/emerald/controls'
import { EmeraldPage } from '@/components/emerald/page'
import { epChip, EP } from '@/components/emerald/styles'
import { TypeFilterMenu } from '@/components/calendar-type-menu'
import type { CalendarTypeKey } from '@/lib/calendar-scope'
import { ME_TABS_COPY, SESSIONS_COPY as C } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { HubRow, HubKind } from '@/lib/sessions-hub'

const KIND_TYPES: Record<HubKind, CalendarTypeKey> = { private: 'private', semi_private: 'group', group: 'group', hitting: 'hitting', camp: 'camp', tournament: 'tournament' }

function FlowBadge({ row }: { row: HubRow }) {
  if (!row.flow) return null
  const label = row.flow === 'in' ? 'Income' : 'Expense'
  return (
    <span role="img" aria-label={label} title={label}
      className={cn('grid h-8 w-8 shrink-0 place-items-center rounded-full border', row.due ? 'border-dashed border-emerald-pearl-secondary-text-on-white' : 'border-transparent')}>
      {row.flow === 'in'
        ? <PiggyBank className="h-5 w-5 text-emerald-pearl-emerald-green" aria-hidden />
        : <span aria-hidden className="text-[18px] leading-none">💸</span>}
    </span>
  )
}

function Row({ row }: { row: HubRow }) {
  const href = row.side === 'offer'
    ? `/sessions/detail?side=offer&session=${row.sessionId}`
    : `/sessions/detail?side=play&session=${row.sessionId}&booking=${row.bookingId}`
  return (
    <li>
      <Link href={href} className={cn(EP.row, 'flex min-h-[62px] w-full items-center gap-3 px-1 py-2 text-left')}>
        <Avatar name={row.person} photoUrl={null} size={40} />
        <span className="min-w-0 flex-1">
          <span className={cn('block truncate text-[0.95rem] font-semibold', EP.text.title)}>{row.person}</span>
          <span className={cn('block truncate text-sm', EP.text.title)}>{row.kindLabel}</span>
          <span className={cn('block truncate text-[0.82rem]', EP.text.secondary)}>{row.when}</span>
        </span>
        <FlowBadge row={row} />
        <ChevronRight aria-hidden className={cn('h-5 w-5 shrink-0', EP.text.secondary)} />
      </Link>
    </li>
  )
}

export function PastSessionsView({ rows, kids }: { rows: HubRow[]; kids: { key: string; label: string }[] }) {
  const [type, setType] = useState<CalendarTypeKey>('all')
  const [kid, setKid] = useState<string>('all')
  const listed = rows
    .filter((r) => type === 'all' || KIND_TYPES[r.kind] === type)
    .filter((r) => kid === 'all' || r.side === 'offer' || r.kid === kid)
  return (
    <EmeraldPage title={C.title} size="default" titleSize="default" back={<EpBack href="/me" label={ME_TABS_COPY.me} />}
      controls={
        <div className="flex flex-wrap gap-2" role="group" aria-label={C.title}>
          <TypeFilterMenu value={type} onChange={setType} />
          {kids.length > 1 && kids.map((k) => (
            <button key={k.key} type="button" aria-pressed={kid === k.key}
              onClick={() => setKid((now) => (now === k.key ? 'all' : k.key))}
              className={epChip({ surface: 'green', selected: kid === k.key })}>
              {k.label}
            </button>
          ))}
        </div>
      }>
      {listed.length ? (
        <section aria-label={C.title}>
          <ul>{listed.map((r) => <Row key={r.key} row={r} />)}</ul>
        </section>
      ) : (
        <p className={cn('py-6 text-center text-sm', EP.text.secondary)}>{C.nothingYet}</p>
      )}
    </EmeraldPage>
  )
}
