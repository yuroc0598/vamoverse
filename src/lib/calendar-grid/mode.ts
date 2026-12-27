import { rangeParts, type DayFrame } from './frame'
import { DAY_HOUR_PX, rangeMode, rectOf, type RangeMode } from './geometry'
import { assignLanes, visibleRange, type DayModel, type GridItem, type Lane } from './model'

function laneOf(model: DayModel, item: GridItem): Lane {
  const booked = [...model.items, ...model.busy].sort((a, b) => a.startMin - b.startMin || a.id.localeCompare(b.id))
  const { fromMin, toMin } = visibleRange(model.frame, [...booked.filter((i) => !i.cancelled), ...model.availability.spans])
  const lanes = assignLanes(booked.filter((i) => i.endMin > fromMin && i.startMin < toMin))
  return lanes.get(item.id) ?? { id: item.id, lane: 0, lanes: 1 }
}

export function rangeModeFor(frame: DayFrame, item: GridItem, lane: Lane, hourPx: number): RangeMode {
  return rangeMode({ ambiguous: rangeParts(frame, item.startMin, item.endMin).ambiguous, lanes: lane.lanes, heightPx: rectOf(0, item, hourPx).height })
}

export const itemModeOf = (model: DayModel, item: GridItem): RangeMode => rangeModeFor(model.frame, item, laneOf(model, item), DAY_HOUR_PX)
