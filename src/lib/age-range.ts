export const AGE_RANGE_MIN = 5
export const AGE_RANGE_MAX = 18

export type OfferingAudience = 'adults' | 'juniors' | 'all'

export function ageRangeLabel(min: number | null, max: number | null): string {
  const lo = min ?? AGE_RANGE_MIN
  const hi = max ?? AGE_RANGE_MAX
  if (lo === AGE_RANGE_MIN && hi === AGE_RANGE_MAX) return 'All ages'
  if (lo === hi) return lo === AGE_RANGE_MAX ? '18+' : String(lo)
  if (hi === AGE_RANGE_MAX) return `${lo}–18+`
  return `${lo}–${hi}`
}

export function audienceForAgeRange(
  min: number | null,
  max: number | null,
  fallback: OfferingAudience,
): OfferingAudience {
  if (min === null && max === null) return fallback
  if (min !== null && min >= AGE_RANGE_MAX) return 'adults'
  if (max !== null && max < AGE_RANGE_MAX) return 'juniors'
  return 'all'
}

export function clampAgeRange(min: number, max: number): { min: number; max: number } {
  const lo = Math.max(AGE_RANGE_MIN, Math.min(AGE_RANGE_MAX, Math.round(min)))
  const hi = Math.max(AGE_RANGE_MIN, Math.min(AGE_RANGE_MAX, Math.round(max)))
  return lo <= hi ? { min: lo, max: hi } : { min: hi, max: lo }
}
