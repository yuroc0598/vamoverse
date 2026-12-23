import type { OfferingKind } from '@/lib/format'
import { addDays } from '@/lib/time'

export const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/

export const monthOf = (date: string) => date.slice(0, 7)

export const previousMonthOf = (month: string) => monthOf(addDays(`${month}-01`, -1))

export type BookingStatus =
  | 'held' | 'invited' | 'requested' | 'confirmed' | 'waitlisted' | 'offered'
  | 'cancelled' | 'late_cancelled' | 'no_show' | 'attended' | 'expired' | 'declined'

export const OPEN_STATUSES: BookingStatus[] = ['held', 'invited', 'requested', 'confirmed', 'waitlisted', 'offered']

export function isPerLesson(session: { kind: OfferingKind }): boolean {
  return session.kind === 'private' || session.kind === 'hitting'
}
