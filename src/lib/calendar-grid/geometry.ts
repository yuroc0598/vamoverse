export const HOUR_PX = 66
export const GUTTER_PX = 46
export const TOP_PX = 4
export const MIN_BLOCK_PX = 13

export function gridHeight(fromMin: number, toMin: number): number {
  return ((toMin - fromMin) / 60) * HOUR_PX + TOP_PX * 2
}

export function rectOf(fromMin: number, span: { startMin: number; endMin: number }): { top: number; height: number } {
  return {
    top: TOP_PX + ((span.startMin - fromMin) / 60) * HOUR_PX + 2,
    height: Math.max(MIN_BLOCK_PX, ((span.endMin - span.startMin) / 60) * HOUR_PX - 3),
  }
}

export function lineTop(fromMin: number, atMin: number): number {
  return TOP_PX + ((atMin - fromMin) / 60) * HOUR_PX
}

export const OFFSET_CHAR_PX = 8
export const OFFSET_FITS_CHARS = 5

export function gutterFor(labels: string[]): number {
  const widest = Math.max(0, ...labels.map((label) => {
    const at = label.indexOf(' GMT')
    return at === -1 ? 0 : label.length - at - 1
  }))
  return widest <= OFFSET_FITS_CHARS ? GUTTER_PX : widest * OFFSET_CHAR_PX + 10
}

export function laneStyle(lane: number, lanes: number, gutter: number = GUTTER_PX): { left: string; width: string } {
  return {
    left: `calc(${gutter}px + (100% - ${gutter}px) * ${lane / lanes} + 2px)`,
    width: `calc((100% - ${gutter}px) / ${lanes} - 4px)`,
  }
}

export const WRAP_RANGE_MIN_HEIGHT_PX = 56

export type RangeMode = 'inline' | 'wrap' | 'detail'

export function rangeMode(input: { ambiguous: boolean; lanes: number; heightPx: number }): RangeMode {
  if (!input.ambiguous) return 'inline'
  return input.lanes === 1 && input.heightPx >= WRAP_RANGE_MIN_HEIGHT_PX ? 'wrap' : 'detail'
}
