import type { DayModel } from './model'

export interface EmptySlot {
  key: string
  date: string
  startMin: number
  endMin: number
}

const overlaps = (a: { startMin: number; endMin: number }, b: { startMin: number; endMin: number }): boolean => a.startMin < b.endMin && b.startMin < a.endMin

export function emptySlots(model: DayModel, input: { today: string; nowMs: number; range: { fromMin: number; toMin: number } }): EmptySlot[] {
  if (model.status !== 'ok' || model.date < input.today) return []
  if (model.availability.status !== 'known' && model.availability.status !== 'empty') return []
  const blockers = [...model.items.filter((i) => !i.cancelled), ...model.busy, ...model.availability.spans]
  const out: EmptySlot[] = []
  for (let m = Math.ceil(input.range.fromMin / 60) * 60; m + 60 <= Math.min(input.range.toMin, model.frame.lengthMin); m += 60) {
    const slot = { startMin: m, endMin: m + 60 }
    if (model.frame.startMs + slot.startMin * 60_000 <= input.nowMs) continue
    if (blockers.some((b) => overlaps(slot, b))) continue
    out.push({ key: `${model.date}T${slot.startMin}-${slot.endMin}`, date: model.date, ...slot })
  }
  return out
}
