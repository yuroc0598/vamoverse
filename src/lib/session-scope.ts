import type { moveOffering } from '@/api/sdk.gen'
import type { Wish } from '@/lib/api'
import type { GetOfferingResponse } from '@/api/types.gen'
import { AppError } from '@/web/errors'

// Series deny passthrough: a forbidden series.view renders its message as a
// deny page — it must never escape to the error boundary.
export function seriesDenied(error: unknown): string | null {
  return error instanceof AppError && error.code === 'forbidden' ? error.message : null
}

export const SESSION_SCOPE_COPY = {
  thisDateOnly: 'This date only',
  thisAndFutureDates: 'This and future dates',
  groupChat: 'Group chat',
  seriesDetails: 'Series details',
  viewClass: 'View class',
  changeTimeOn: (label: string): string => `Change time on ${label}?`,
} as const

// "Wed, Dec 9" in the session's timezone (mirrors the per-date title shape).
export function scopeDateLabel(startsAt: Date | string, timeZone: string): string {
  const at = new Date(startsAt)
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' }).format(at)
  const monthDay = new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric' }).format(at)
  return `${weekday}, ${monthDay}`
}

export interface ScopeMove {
  startDate: string
  startTime: string
  durationMinutes: number
}

// Merge a series' stored schedule with a new start for "this and future
// dates": every series field rides along unchanged except the new start,
// plus the session the future starts from.
export function offeringMoveInputOf(
  offering: Pick<GetOfferingResponse, 'id' | 'title' | 'description' | 'discipline' | 'audience' | 'ageMin' | 'ageMax' | 'capacity' | 'priceCents' | 'methods' | 'cardTiming' | 'acceptsCredits' | 'levelSystem' | 'levelMin' | 'levelMax' | 'levelTiers' | 'visibility' | 'courtId' | 'locationName' | 'locationNote' | 'startDate' | 'startTime' | 'durationMinutes' | 'slotsPerDay' | 'repeatWeekdays' | 'repeatEveryWeeks' | 'endDate'>,
  move: ScopeMove & { fromSessionId: string },
): Wish<typeof moveOffering> {
  return {
    path: { offeringId: offering.id },
    body: {
      title: offering.title,
      description: offering.description,
      discipline: offering.discipline,
      audience: offering.audience,
      ageMin: offering.ageMin,
      ageMax: offering.ageMax,
      capacity: offering.capacity,
      priceCents: offering.priceCents,
      methods: offering.methods,
      cardTiming: offering.cardTiming,
      acceptsCredits: offering.acceptsCredits,
      levelSystem: offering.levelSystem,
      levelMin: offering.levelMin,
      levelMax: offering.levelMax,
      levelTiers: offering.levelTiers,
      visibility: offering.visibility,
      courtId: offering.courtId,
      locationName: offering.locationName,
      locationNote: offering.locationNote,
      startDate: move.startDate,
      startTime: move.startTime,
      durationMinutes: move.durationMinutes,
      slotsPerDay: offering.slotsPerDay,
      repeatWeekdays: offering.repeatWeekdays,
      repeatEveryWeeks: offering.repeatEveryWeeks,
      endDate: offering.endDate,
      fromSessionId: move.fromSessionId,
    },
  }
}
