import type { CSSProperties, ReactNode } from 'react'
import { Ban, CalendarDays, CircleUser, Tent, Trophy, Users } from 'lucide-react'
import { BallGlyph, RacketGlyph } from '@/components/session-kind-icon'
import { EP } from '@/components/emerald/styles'
import { cn } from '@/lib/utils'
import { CALENDAR_LIST_COPY } from '@/lib/calendar-format'
import { CALENDAR_DRAFT_COPY } from '@/lib/calendar-grid/copy'
import { dateLabel, hourLines, rangeLabel, rangeParts, splitOffset } from '@/lib/calendar-grid/frame'
import { DAY_HOUR_PX, gridHeight, gutterFor, laneStyle, lineTop, rectOf, type RangeMode } from '@/lib/calendar-grid/geometry'
import { rangeModeFor } from '@/lib/calendar-grid/mode'
import { assignLanes, BUSY_LABEL, visibleRange, type DayModel, type GridItem, type Lane } from '@/lib/calendar-grid/model'
import { movesTime, type PendingMoveInfo } from '@/lib/calendar-scope'
import { saveCalendarScroll } from '@/lib/calendar-back'
import { TYPE_TEXT } from '@/lib/calendar-type-color'

export interface OverlayContext {
  fromMin: number
  toMin: number
  gutter: number
  height: number
  hourPx: number
}

const SIZE_PHRASE = /^(\d+\s+players?|up to \d+\s+players?)$/i
const SESSION_WORD = /^(private lessons?|paid hitting|group lessons?|hitting|camp|tournaments?|clinics?|lessons?)$/i
const STATUS_SEG = /^(not confirmed( yet)?|invited|spot offered( until .*)?|offered( until .*)?|cancelled( late)?|declined|didn’t show up|didn't show up)$/i

const BOX_GLYPH = { lesson: RacketGlyph, group: Users, hitting: BallGlyph, camp: Tent, tournament: Trophy, event: CalendarDays, booking: CircleUser, busy: Ban } as const
const BOX_TONE: Partial<Record<GridItem['kind'], string>> = { lesson: TYPE_TEXT.lesson, group: TYPE_TEXT.group, hitting: TYPE_TEXT.hitting, camp: TYPE_TEXT.camp, tournament: TYPE_TEXT.tournament }
const OPEN_OUTLINE = '[outline:2px_solid_#4F7463]'

export function shortLabel(title: string, kind: GridItem['kind']): string {
  const t = title.trim()
  const view = t.match(/view (\d+) events/i)
  if (view) return `${view[1]} evt`
  if (kind === 'busy') return BUSY_LABEL
  const segs = t.split('·').map((s) => s.trim()).filter(Boolean)
  while (segs.length > 1 && STATUS_SEG.test(segs[segs.length - 1])) segs.pop()
  const firstWord = (s: string) => s.split(/\s+/)[0] ?? s
  if (kind === 'lesson' || kind === 'hitting' || kind === 'booking') {
    const name = segs.length && !SESSION_WORD.test(segs[0]) ? segs[0] : segs[segs.length - 1]
    if (!name || SESSION_WORD.test(name) || SIZE_PHRASE.test(name)) return '1:1'
    return firstWord(name)
  }
  if (segs.length >= 2 && SIZE_PHRASE.test(segs[segs.length - 1])) return segs.slice(1, -1).join(' · ') || segs[0]
  if (segs.length >= 2) return segs[segs.length - 1]
  return segs[0] ?? t
}

export function bareLabel(item: Pick<GridItem, 'title' | 'kind' | 'kid'>): string {
  const short = shortLabel(item.title, item.kind)
  return item.kid != null && (item.kind === 'group' || item.kind === 'camp' || item.kind === 'tournament' || item.kind === 'event') ? `${item.kid} · ${short}` : short
}

export function moveAnswer(move: PendingMoveInfo): string | null {
  if (move.yourTurn) return CALENDAR_LIST_COPY.answerNeeded
  if (move.waitingFor) return CALENDAR_LIST_COPY.waitingFor.replace('{name}', move.waitingFor)
  if (move.counts) return CALENDAR_LIST_COPY.acceptedOf.replace('{accepted}', String(move.counts.accepted)).replace('{total}', String(move.counts.total))
  return null
}

export function nowLabel(min: number): string {
  const h24 = Math.floor(min / 60) % 24
  const suffix = h24 < 12 ? 'AM' : 'PM'
  return `${h24 % 12 || 12}:${String(min % 60).padStart(2, '0')} ${suffix}`
}

const shortMin = (min: number): string => {
  const h24 = Math.floor(min / 60) % 24
  const h = h24 % 12 || 12
  return min % 60 ? `${h}:${String(min % 60).padStart(2, '0')}` : String(h)
}

function clustersOf(items: GridItem[]): GridItem[][] {
  const sorted = [...items].sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin || a.id.localeCompare(b.id))
  const out: GridItem[][] = []
  let cur: GridItem[] = []
  let end = -1
  for (const item of sorted) {
    if (cur.length && item.startMin >= end) { out.push(cur); cur = []; end = -1 }
    cur.push(item)
    end = Math.max(end, item.endMin)
  }
  if (cur.length) out.push(cur)
  return out
}

export interface DayGridProps {
  model: DayModel
  tabStopKey?: string | null
  selectedEntry?: string | null
  hourPx?: number
  renderSpan?: (span: { key: string; startMin: number; endMin: number }, label: string, range: string | null) => ReactNode
  overlay?: (context: OverlayContext) => ReactNode
  range?: { fromMin: number; toMin: number }
  bare?: boolean
  toneOf?: (item: GridItem) => string | null
  dayHref?: string | null
  nowLine?: { min: number; label: string } | null
}

export function itemRangeMode(model: DayModel, item: GridItem, lane: Lane, hourPx: number = DAY_HOUR_PX): RangeMode {
  return rangeModeFor(model.frame, item, lane, hourPx)
}

export function DayGrid({ model, tabStopKey = null, selectedEntry = null, hourPx = DAY_HOUR_PX, renderSpan, overlay, range, bare = false, toneOf, dayHref = null, nowLine = null }: DayGridProps) {
  const { frame, date } = model
  if (model.status !== 'ok') return <div role="group" aria-label={`Calendar for ${date}`} data-day={date} data-frame={model.status} />
  const booked = [...model.items, ...model.busy].sort((a, b) => a.startMin - b.startMin || a.id.localeCompare(b.id))
  const { fromMin, toMin } = range ?? visibleRange(frame, [...booked.filter((i) => !i.cancelled), ...model.availability.spans])
  const lanes = assignLanes(booked.filter((i) => i.endMin > fromMin && i.startMin < toMin))
  const visible = booked.filter((i) => lanes.has(i.id))
  const live = visible.filter((i) => !i.cancelled && i.kind !== 'busy')
  const liveClusters = clustersOf(live)
  const clusterOf = new Map<string, GridItem[]>()
  for (const c of liveClusters) for (const i of c) clusterOf.set(i.id, c)
  const pairs = bare ? (() => {
    const byChange = new Map<string, GridItem[]>()
    for (const i of live.filter((x) => movesTime(x.pendingMove))) {
      const group = byChange.get(i.pendingMove!.changeId) ?? []
      group.push(i)
      byChange.set(i.pendingMove!.changeId, group)
    }
    return [...byChange.values()].filter((g) => {
      if (g.length < 2) return false
      const ordered = [...g].sort((x, y) => x.startMin - y.startMin)
      let end = -1
      for (const x of ordered) {
        if (x.startMin < end) return true
        end = Math.max(end, x.endMin)
      }
      return false
    })
  })() : []
  const pairIds = new Set(pairs.flat().map((i) => i.id))
  const merged = bare ? clustersOf(live.filter((i) => !movesTime(i.pendingMove) && !pairIds.has(i.id))).filter((c) => c.length > 1) : []
  const mergedIds = new Set(merged.flat().map((i) => i.id))
  const singles = visible.filter((i) => !mergedIds.has(i.id) && !pairIds.has(i.id))
  const day = dateLabel(frame)
  const lines = hourLines(frame, fromMin, toMin)
  const gutter = bare ? 0 : gutterFor(lines.map((l) => l.label))
  const nameOf = (item: GridItem) => [item.label, item.status && !item.label.includes(item.status) ? item.status : null, day, rangeLabel(frame, item.startMin, item.endMin)].filter(Boolean).join(' · ')
  return (
    <div className="relative tabular-nums outline-none" tabIndex={-1} role="group" aria-label={`Calendar for ${day}`} data-day={date} data-frame="ok" data-availability={model.availability.status} data-clipped={model.clipped} data-gutter={gutter} style={{ height: gridHeight(fromMin, toMin, hourPx) }}>
      {lines.map((line) => (
        <div key={line.key} aria-hidden="true">
          <div className={cn('absolute right-0 border-t', EP.hairline)} style={{ top: lineTop(fromMin, line.atMin, hourPx), left: gutter }} />
          {!bare && line.label && (() => {
            const { clock, offset } = splitOffset(line.label)
            return (
              <div className={cn('absolute left-0 text-xs leading-tight', EP.text.secondary)} style={{ top: lineTop(fromMin, line.atMin, hourPx) + 2, width: gutter - 6 }}>
                <div>{clock}</div>
                {offset && <div className="whitespace-nowrap">{offset}</div>}
              </div>
            )
          })()}
        </div>
      ))}
      <ul role="list" className="m-0 list-none p-0">
        {model.availability.spans.map((span) => {
          const word = bare ? CALENDAR_DRAFT_COPY.open : CALENDAR_DRAFT_COPY.available
          const range = rangeLabel(frame, span.startMin, span.endMin)
          const label = [word, day, range].join(' · ')
          return (
            <li key={`a-${span.key}`} data-available-key={span.key} data-clipped={span.clipped ?? undefined} aria-label={renderSpan ? undefined : label} title={renderSpan ? undefined : label}
              className={cn('absolute text-xs font-medium', EP.pendingBlock, bare ? 'rounded-[5px] p-px md:rounded-lg md:px-1 md:py-0.5' : 'rounded-lg px-2 py-1', bare && 'flex flex-col justify-center [align-items:safe_center]')}
              style={{ ...rectOf(fromMin, span, hourPx), ...laneStyle(0, 1, gutter) } as CSSProperties}>
              {renderSpan ? renderSpan(span, label, bare ? null : range) : bare ? <b className="w-max max-w-full overflow-hidden whitespace-nowrap text-ellipsis text-[10.5px] font-semibold md:text-xs">{word}</b> : <><b className="block truncate text-[15px] font-bold">{word}</b><span className="block truncate">{range}</span></>}
            </li>
          )
        })}
        {merged.map((cluster) => {
          const startMin = Math.min(...cluster.map((i) => i.startMin))
          const endMin = Math.max(...cluster.map((i) => i.endMin))
          const label = `View ${cluster.length} events`
          const name = [label, day, rangeLabel(frame, startMin, endMin)].filter(Boolean).join(' · ')
          const style = { ...rectOf(fromMin, { startMin, endMin }, hourPx), ...laneStyle(0, 1, gutter) } as CSSProperties
          const className = cn('absolute overflow-hidden bg-[#F2F4F3] p-px text-xs md:px-1 md:py-0.5', 'rounded-[5px] md:rounded-lg', 'flex flex-col justify-center [align-items:safe_center]')
          const body = <b className={cn('max-w-full text-[10.5px] font-semibold line-clamp-2 md:text-xs', EP.text.title)}>{shortLabel(label, 'event')}</b>
          const attrs = { 'data-merge': cluster.length, 'data-starts-at': cluster[0].startsAt }
          return dayHref ? (
            <li key={`merge-${cluster[0].id}`} {...attrs} style={style} className={className}>
              <a href={dayHref} onClick={saveCalendarScroll} tabIndex={tabStopKey === null || tabStopKey === cluster[0].id ? 0 : -1} className="absolute inset-0 flex flex-col justify-center p-px md:px-1 md:py-0.5 [align-items:safe_center]" aria-label={name} title={name}>{body}</a>
            </li>
          ) : (
            <li key={`merge-${cluster[0].id}`} {...attrs} style={style} className={className} aria-label={name} title={name}>{body}</li>
          )
        })}
        {pairs.map((group) => {
          const cur = group.find((i) => i.pendingMove?.which === 'current') ?? group[0]
          const next = group.find((i) => i.pendingMove?.which === 'new') ?? group[group.length - 1]
          const startMin = Math.min(...group.map((i) => i.startMin))
          const endMin = Math.max(...group.map((i) => i.endMin))
          const answer = cur.pendingMove ? moveAnswer(cur.pendingMove) : null
          const name = [cur.title, day, `current ${rangeLabel(frame, cur.startMin, cur.endMin)}`, `new ${rangeLabel(frame, next.startMin, next.endMin)}`, answer].filter(Boolean).join(' · ')
          const style = { ...rectOf(fromMin, { startMin, endMin }, hourPx), ...laneStyle(0, 1, gutter) } as CSSProperties
          const className = cn('absolute overflow-hidden p-px text-xs md:px-1 md:py-0.5', toneOf?.(cur) ?? EP.pendingBlock, 'rounded-[5px] md:rounded-lg', 'flex flex-col justify-center [align-items:safe_center]', selectedEntry != null && (cur.entryIds ?? [cur.entryId]).includes(selectedEntry) && OPEN_OUTLINE)
          const body = <b className={cn('max-w-full text-[10.5px] font-semibold line-clamp-2 md:text-xs', BOX_TONE[cur.kind] ?? EP.text.secondary)}><span className="block truncate">{bareLabel(cur)}</span><span className="block whitespace-nowrap text-[8.5px] font-medium">{shortMin(cur.startMin)}→{shortMin(next.startMin)}</span></b>
          const href = cur.href ?? next.href ?? dayHref
          const entryHref = cur.href ?? next.href ?? null
          const attrs = { 'data-pair': cur.pendingMove!.changeId, 'data-starts-at': cur.startsAt }
          return href ? (
            <li key={`pair-${cur.pendingMove!.changeId}`} {...attrs} style={style} className={className}>
              <a href={href} onClick={saveCalendarScroll} data-entry={entryHref && cur.entryId ? cur.entryId : undefined} tabIndex={tabStopKey === null || tabStopKey === cur.id ? 0 : -1} className="absolute inset-0 flex flex-col justify-center p-px md:px-1 md:py-0.5 [align-items:safe_center]" aria-label={name} title={name}>{body}</a>
            </li>
          ) : (
            <li key={`pair-${cur.pendingMove!.changeId}`} {...attrs} style={style} className={className} aria-label={name} title={name}>{body}</li>
          )
        })}
        {singles.map((item) => {
          const lane = lanes.get(item.id)!
          const mates = clusterOf.get(item.id) ?? [item]
          const waited = movesTime(item.pendingMove) ? item.pendingMove : null
          const change = waited?.changeId ?? null
          const clashes = mates.length > 1 && mates.some((o) => o.id !== item.id && (change === null || o.pendingMove?.changeId == null || o.pendingMove.changeId !== change))
          const style = { ...rectOf(fromMin, item, hourPx), ...laneStyle(lane.lane, lane.lanes, gutter) } as CSSProperties
          const open = selectedEntry != null && (item.entryIds ?? [item.entryId]).includes(selectedEntry)
          const pad = bare ? 'py-px md:px-1 md:py-0.5' : 'px-2 py-1'
          const corners = bare ? 'rounded-[5px] md:rounded-lg' : 'rounded-lg'
          const className = cn('absolute overflow-hidden text-xs', pad, toneOf?.(item) ?? EP.block, (item.kind === 'busy' || item.cancelled) && EP.text.secondary, !bare && clashes && 'border-2 border-[#61686B]', corners, open && OPEN_OUTLINE)
          const mode = itemRangeMode(model, item, lane, hourPx)
          const parts = rangeParts(frame, item.startMin, item.endMin)
          const BoxGlyph = BOX_GLYPH[item.kind]
          const attrs = { 'data-key': item.id, 'data-kind': item.kind, 'data-starts-at': item.startsAt, 'data-clipped': item.clipped ?? undefined, 'data-range': mode }
          const body = (
            <>
              {!bare && item.kind !== 'busy' ? (
                <span className="flex items-center gap-1">
                  <span aria-hidden className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-white">
                    <BoxGlyph className={cn('h-3.5 w-3.5', BOX_TONE[item.kind] ?? EP.text.secondary)} />
                  </span>
                  <b className={cn('min-w-0 flex-1 text-[12.5px] font-bold line-clamp-2', EP.text.title, item.cancelled && 'line-through')}>{item.label}</b>
                  {item.pay && mates.length <= 1 && <span className={cn('shrink-0 truncate rounded-lg bg-white px-1 text-[11px] font-semibold', EP.text.title)}>{item.pay}</span>}
                </span>
              ) : (
                <b className={cn(bare ? 'max-w-full text-[10.5px] font-semibold line-clamp-2 md:text-xs' : 'block truncate', bare && (BOX_TONE[item.kind] ?? EP.text.secondary), item.cancelled && 'line-through')}>{item.kind === 'busy' ? BUSY_LABEL : bare ? bareLabel(item) : item.label}</b>
              )}
              {!bare && mode === 'inline' && <span className={cn('block truncate', EP.text.title)}>{rangeLabel(frame, item.startMin, item.endMin)}</span>}
              {!bare && mode === 'wrap' && (
                <span className={cn('block', EP.text.title)}>
                  <span className="whitespace-nowrap">{parts.start} –</span>{' '}<span className="whitespace-nowrap">{parts.end}</span>
                </span>
              )}
              {!bare && clashes && <span className={cn('block truncate text-xs font-semibold', EP.text.secondary)}>{CALENDAR_LIST_COPY.clashTap}</span>}
              {waited && !item.cancelled && (
                <span className={cn(bare ? 'w-max max-w-full overflow-hidden whitespace-nowrap text-ellipsis text-[8.5px]' : 'block text-xs line-clamp-2', bare ? (BOX_TONE[item.kind] ?? EP.text.secondary) : EP.text.secondary)}>
                  {bare ? (waited.which === 'current' ? CALENDAR_LIST_COPY.currentShort : CALENDAR_LIST_COPY.newShort) : [waited.which === 'current' ? CALENDAR_LIST_COPY.currentTime : CALENDAR_LIST_COPY.newTime, moveAnswer(waited)].filter(Boolean).join(' · ')}
                </span>
              )}
            </>
          )
          return item.href ? (
            <li key={item.id} {...attrs} style={style} className={cn(className, bare && 'flex flex-col justify-center [align-items:safe_center]')}>
              <a href={item.href} onClick={saveCalendarScroll} data-entry={item.entryId ?? undefined} tabIndex={tabStopKey === null || tabStopKey === item.id ? 0 : -1} className={cn('absolute inset-0', pad, bare && 'flex flex-col justify-center [align-items:safe_center]')} aria-label={nameOf(item)} title={nameOf(item)}>{body}</a>
            </li>
          ) : (
            <li key={item.id} {...attrs} style={style} className={cn(className, bare && 'flex flex-col justify-center [align-items:safe_center]')} aria-label={nameOf(item)} title={nameOf(item)}>{body}</li>
          )
        })}
      </ul>
      {!bare && nowLine && nowLine.min >= fromMin && nowLine.min < toMin && (
        <div id="now" aria-hidden="true" data-now-line={date} className="pointer-events-none absolute left-0 right-0" style={{ top: lineTop(fromMin, nowLine.min, hourPx) }}>
          <div className="bg-emerald-pearl-emerald-green" style={{ height: 2 }} />
          <span className="absolute right-1 top-1 rounded bg-emerald-pearl-emerald-green px-1 text-[10px] font-semibold leading-tight text-white">{nowLine.label}</span>
        </div>
      )}
      {overlay?.({ fromMin, toMin, gutter, height: gridHeight(fromMin, toMin, hourPx), hourPx })}
    </div>
  )
}
