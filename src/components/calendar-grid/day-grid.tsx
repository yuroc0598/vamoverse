import type { CSSProperties, ReactNode } from 'react'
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

export interface DayGridProps {
  model: DayModel
  tabStopKey?: string | null
  renderSpan?: (span: { key: string; startMin: number; endMin: number }, label: string) => ReactNode
  overlay?: (context: OverlayContext) => ReactNode
  range?: { fromMin: number; toMin: number }
  bare?: boolean
  toneOf?: (item: GridItem) => string | null
}

const KIND_CLASS: Record<GridItem['kind'], string> = {
  lesson: 'border-court-500 bg-court-50',
  group: 'border-court-500 bg-court-50',
  hitting: 'border-clay-500 bg-clay-50',
  event: 'border-amber-500 bg-amber-50',
  booking: 'border-gray-400 bg-white',
  busy: 'border-gray-300 bg-gray-100 text-muted-foreground',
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
          <div className="absolute right-0 border-t border-gray-200" style={{ top: lineTop(fromMin, line.atMin), left: gutter }} />
          {!bare && line.label && (() => {
            const { clock, offset } = splitOffset(line.label)
            return (
              <div className="absolute left-0 text-xs leading-tight text-muted-foreground" style={{ top: lineTop(fromMin, line.atMin) + 2, width: gutter - 6 }}>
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
            className="absolute rounded-lg border border-dashed border-[#737982] bg-[#fafafa] px-2 py-1 text-xs font-medium text-[#565960]"
            style={{ ...rectOf(fromMin, span), ...laneStyle(0, 1, gutter) } as CSSProperties}>
            {renderSpan ? renderSpan(span, ['Available', day, rangeLabel(frame, span.startMin, span.endMin)].join(' · ')) : <b>Available</b>}
          </li>
        ))}
        {visible.map((item) => {
          const lane = lanes.get(item.id)!
          const style = { ...rectOf(fromMin, item), ...laneStyle(lane.lane, lane.lanes, gutter) } as CSSProperties
          const className = cn('absolute overflow-hidden rounded-lg border-l-4 px-2 py-1 text-xs', toneOf?.(item) ?? KIND_CLASS[item.kind], item.cancelled && 'opacity-60')
          const mode = itemRangeMode(model, item, lane)
          const parts = rangeParts(frame, item.startMin, item.endMin)
          const attrs = { 'data-key': item.id, 'data-kind': item.kind, 'data-starts-at': item.startsAt, 'data-clipped': item.clipped ?? undefined, 'data-range': mode }
          const body = (
            <>
              <b className={cn('block truncate', item.cancelled && 'line-through')}>{item.kind === 'busy' ? BUSY_LABEL : item.label}</b>
              {mode === 'inline' && <span className="block truncate text-muted-foreground">{rangeLabel(frame, item.startMin, item.endMin)}</span>}
              {mode === 'wrap' && (
                <span className="block text-muted-foreground">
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
