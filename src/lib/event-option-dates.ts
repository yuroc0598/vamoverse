export interface OptionRange { id?: string; from: string; to: string; loaded?: { from: string; to: string } }

export function optionDates(o: OptionRange, days: readonly string[]): string[] | null | undefined {
  if (o.id && o.loaded && o.loaded.from === o.from && o.loaded.to === o.to) return undefined
  if (!o.from && !o.to) return null
  return days.filter((d) => (!o.from || d >= o.from) && (!o.to || d <= o.to))
}
