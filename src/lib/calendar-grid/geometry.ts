export const DAY_HOUR_PX = 66
export const WEEK_HOUR_PX = 34
export const GUTTER_PX = 46
export const WEEK_GUTTER_PX = 30
const TOP_PX = 4
const MIN_BLOCK_PX = 13

export function gridHeight(fromMin: number, toMin: number, hourPx: number): number {
  return ((toMin - fromMin) / 60) * hourPx + TOP_PX * 2
}

export function rectOf(fromMin: number, span: { startMin: number; endMin: number }, hourPx: number): { top: number; height: number } {
  return {
    top: TOP_PX + ((span.startMin - fromMin) / 60) * hourPx + 2,
    height: Math.max(MIN_BLOCK_PX, ((span.endMin - span.startMin) / 60) * hourPx - 3),
  }
}

export function lineTop(fromMin: number, atMin: number, hourPx: number): number {
  return TOP_PX + ((atMin - fromMin) / 60) * hourPx
}

const OFFSET_CHAR_PX = 8
const OFFSET_FITS_CHARS = 5

export function gutterFor(labels: string[], base: number = GUTTER_PX): number {
  const widest = Math.max(0, ...labels.map((label) => {
    const at = label.indexOf(' GMT')
    return at === -1 ? 0 : label.length - at - 1
  }))
  return widest <= OFFSET_FITS_CHARS ? base : widest * OFFSET_CHAR_PX + 10
}

export function laneStyle(lane: number, lanes: number, gutter: number = GUTTER_PX): { left: string; width: string } {
  return {
    left: `calc(${gutter}px + (100% - ${gutter}px) * ${lane / lanes} + 2.5px)`,
    width: `calc((100% - ${gutter}px) / ${lanes} - 5px)`,
  }
}

export const WRAP_RANGE_MIN_HEIGHT_PX = 56

export type RangeMode = 'inline' | 'wrap' | 'detail'

export function rangeMode(input: { ambiguous: boolean; lanes: number; heightPx: number }): RangeMode {
  if (!input.ambiguous) return 'inline'
  return input.lanes === 1 && input.heightPx >= WRAP_RANGE_MIN_HEIGHT_PX ? 'wrap' : 'detail'
}
