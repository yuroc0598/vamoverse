import { formatMoney, INVITE_COPY, windowText } from '@/lib/format'
import { eventDateRange } from '@/lib/events-format'
import { todayIn } from '@/lib/time'
import { daysText, lessonsNoun } from '../schedule/series-notice'
import type { SessionView } from '../schedule/sessions'

export function spanText(starts: { startsAt: Date | string }[], timeZone: string, plural = true): { days: string; range: string } {
  const dates = starts.map((s) => todayIn(timeZone, new Date(s.startsAt))).sort()
  const weekdays = [...new Set(starts.map((s) => new Date(`${todayIn(timeZone, new Date(s.startsAt))}T12:00:00Z`).getUTCDay()))].sort()
  return { days: daysText(weekdays, plural), range: eventDateRange(dates[0], dates.at(-1)!) }
}

export function cancelledManyText(name: string, kind: SessionView['kind'], sessions: { startsAt: Date | string }[], timeZone: string): string {
  const { days, range } = spanText(sessions, timeZone)
  return INVITE_COPY.cancelledMany.replace('{name}', name).replace('{n}', String(sessions.length)).replace('{lessons}', lessonsNoun(kind)).replace('{days}', days).replace('{range}', range)
}

export function youCancelledText(whose: string, sessions: { startsAt: Date | string }[], timeZone: string): string {
  const { days, range } = spanText(sessions, timeZone, false)
  return INVITE_COPY.youCancelled.replace('{whose}', whose).replace('{n}', String(sessions.length)).replace('{day}', days).replace('{range}', range)
}

export function allCancelledText(sessions: { startsAt: Date | string }[], timeZone: string): string {
  const { days, range } = spanText(sessions, timeZone)
  return INVITE_COPY.allCancelled.replace('{n}', String(sessions.length)).replace('{days}', days).replace('{range}', range)
}

export function confirmedManyText(name: string, kind: SessionView['kind'], sessions: { startsAt: Date | string }[], timeZone: string, paying = ''): string {
  const { days, range } = spanText(sessions, timeZone)
  return INVITE_COPY.confirmedMany.replace('{name}', name).replace('{n}', String(sessions.length)).replace('{lessons}', lessonsNoun(kind)).replace('{days}', days).replace('{range}', range).replace('{paying}', paying ? ` · ${paying}` : '')
}

export function payingText(b: { payMethod: string | null; paymentStatus: string; cardTiming: string | null }, windowHours = 24): string {
  if (b.paymentStatus === 'credit') return INVITE_COPY.payingPackage
  if (b.payMethod === 'card') return b.paymentStatus === 'paid' ? INVITE_COPY.paidCard : b.cardTiming === 'day_before' ? INVITE_COPY.payingDayBefore.replace('{window}', windowText(windowHours)) : INVITE_COPY.payingCardAfter
  if (b.payMethod === 'cash') return INVITE_COPY.payingCash
  if (b.payMethod === 'venmo') return INVITE_COPY.payingBy.replace('{method}', 'Venmo')
  if (b.payMethod === 'zelle') return INVITE_COPY.payingBy.replace('{method}', 'Zelle')
  return ''
}

export function seriesLine(sessions: { startsAt: Date | string }[], timeZone: string, priceCents: number): string {
  const { days, range } = spanText(sessions, timeZone)
  return INVITE_COPY.seriesLine.replace('{days}', days).replace('{range}', range).replace('{n}', String(sessions.length)).replace('{price} each', priceCents > 0 ? `${formatMoney(priceCents)} each` : 'free')
}
