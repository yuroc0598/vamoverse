import type { CSSProperties, ReactNode } from 'react'
import { EP } from '@/components/emerald/styles'
import { cn } from '@/lib/utils'
import { dateLabel, hourLines, rangeLabel, rangeParts, splitOffset } from '@/lib/calendar-grid/frame'
import { gridHeight, gutterFor, laneStyle, lineTop, rectOf, type RangeMode } from '@/lib/calendar-grid/geometry'
import { rangeModeFor } from '@/lib/calendar-grid/mode'
import { assignLanes, BUSY_LABEL, visibleRange, type DayModel, type GridItem, type Lane } from '@/lib/calendar-grid/model'

export interface OverlayContext {
  fromMin: number
  toMin: number
  gutter: number
  height: number
}

export function shortLabel(title: string, kind: GridItem['kind']): string {
  if (kind === 'lesson') return '1:1'
  const t = title.trim()
  const view = t.match(/view (\d+) events/i)
  if (view) return `${view[1]} evt`
  if (/cardio/i.test(t)) return 'Fit'
  if (/little aces/i.test(t)) return 'Aces'
  if (/junior dev/i.test(t)) return 'Jr Dev'
  if (/advanced/i.test(t)) return 'Adv'
  if (/doubles/i.test(t)) return 'Dbls'
  if (/camp/i.test(t)) return 'Camp'
  if (/match/i.test(t)) return 'Match'
  if (/clinic/i.test(t)) return 'Clinic'
  return t.split(/[\s·]/)[0].slice(0, 5)
}

export interface DayGridProps {
  model: DayModel
  tabStopKey?: string | null
  renderSpan?: (span: { key: string; startMin: number; endMin: number }, label: string) => ReactNode
  overlay?: (context: OverlayContext) => ReactNode
  range?: { fromMin: number; toMin: number }
  bare?: boolean
  toneOf?: (item: GridItem) => string | null
}

export function itemRangeMode(model: DayModel, item: GridItem, lane: Lane): RangeMode {
  return rangeModeFor(model.frame, item, lane)
}

export function DayGrid({ model, tabStopKey = null, renderSpan, overlay, range, bare = false, toneOf }: DayGridProps) {
  const { frame, date } = model
  if (model.status !== 'ok') return <div role="group" aria-label={`Calendar for ${date}`} data-day={date} data-frame={model.status} />
  const booked = [...model.items, ...model.busy].sort((a, b) => a.startMin - b.startMin || a.id.localeCompare(b.id))
  const { fromMin, toMin } = range ?? visibleRange(frame, [...booked.filter((i) => !i.cancelled), ...model.availability.spans])
  const lanes = assignLanes(booked.filter((i) => i.endMin > fromMin && i.startMin < toMin))
  const visible = booked.filter((i) => lanes.has(i.id))
  const day = dateLabel(frame)
  const lines = hourLines(frame, fromMin, toMin)
  const gutter = bare ? 0 : gutterFor(lines.map((l) => l.label))
  const nameOf = (item: GridItem) => [item.label, item.status, day, rangeLabel(frame, item.startMin, item.endMin)].filter(Boolean).join(' · ')
  return (
    <div className="relative tabular-nums outline-none" tabIndex={-1} role="group" aria-label={`Calendar for ${day}`} data-day={date} data-frame="ok" data-availability={model.availability.status} data-clipped={model.clipped} data-gutter={gutter} style={{ height: gridHeight(fromMin, toMin) }}>
      {lines.map((line) => (
        <div key={line.key} aria-hidden="true">
          <div className={cn('absolute right-0 border-t', EP.hairline)} style={{ top: lineTop(fromMin, line.atMin), left: gutter }} />
          {!bare && line.label && (() => {
            const { clock, offset } = splitOffset(line.label)
            return (
              <div className={cn('absolute left-0 text-xs leading-tight', EP.text.secondary)} style={{ top: lineTop(fromMin, line.atMin) + 2, width: gutter - 6 }}>
                <div>{clock}</div>
                {offset && <div className="whitespace-nowrap">{offset}</div>}
              </div>
            )
          })()}
        </div>
      ))}
      <ul role="list" className="m-0 list-none p-0">
        {model.availability.spans.map((span) => (
          <li key={`a-${span.key}`} data-available-key={span.key} data-clipped={span.clipped ?? undefined} aria-label={renderSpan ? undefined : ['Available', day, rangeLabel(frame, span.startMin, span.endMin)].join(' · ')}
            className={cn('absolute px-2 py-1 text-xs font-medium', EP.pendingBlock)}
            style={{ ...rectOf(fromMin, span), ...laneStyle(0, 1, gutter) } as CSSProperties}>
            {renderSpan ? renderSpan(span, ['Available', day, rangeLabel(frame, span.startMin, span.endMin)].join(' · ')) : <b>Available</b>}
          </li>
        ))}
        {visible.map((item) => {
          const lane = lanes.get(item.id)!
          const style = { ...rectOf(fromMin, item), ...laneStyle(lane.lane, lane.lanes, gutter) } as CSSProperties
          const className = cn('absolute overflow-hidden px-2 py-1 text-xs', toneOf?.(item) ?? EP.block, (item.kind === 'busy' || item.cancelled) && EP.text.secondary)
          const mode = itemRangeMode(model, item, lane)
          const parts = rangeParts(frame, item.startMin, item.endMin)
          const attrs = { 'data-key': item.id, 'data-kind': item.kind, 'data-starts-at': item.startsAt, 'data-clipped': item.clipped ?? undefined, 'data-range': mode }
          const body = (
            <>
              <b className={cn('block truncate', item.cancelled && 'line-through')}>{item.kind === 'busy' ? BUSY_LABEL : bare ? shortLabel(item.title, item.kind) : item.label}</b>
              {!bare && mode === 'inline' && <span className={cn('block truncate', EP.text.secondary)}>{rangeLabel(frame, item.startMin, item.endMin)}</span>}
              {!bare && mode === 'wrap' && (
                <span className={cn('block', EP.text.secondary)}>
                  <span className="whitespace-nowrap">{parts.start} –</span>{' '}<span className="whitespace-nowrap">{parts.end}</span>
                </span>
              )}
            </>
          )
          return item.href ? (
            <li key={item.id} {...attrs} style={style} className={className}>
              <a href={item.href} tabIndex={tabStopKey === null || tabStopKey === item.id ? 0 : -1} className="absolute inset-0 px-2 py-1" aria-label={nameOf(item)}>{body}</a>
            </li>
          ) : (
            <li key={item.id} {...attrs} style={style} className={className} aria-label={nameOf(item)}>{body}</li>
          )
        })}
      </ul>
      {overlay?.({ fromMin, toMin, gutter, height: gridHeight(fromMin, toMin) })}
    </div>
  )
}
