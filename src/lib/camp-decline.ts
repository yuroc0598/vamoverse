import { firstName } from '@/lib/move-format'
import { timeRange } from '@/lib/invite-card-view'
import type { DeclineInvitePreview } from '@/api/types.gen'

export interface CampDeclineDay {
  dayId: string
  dayLabel: string
  startsAt: string
  endsAt?: string | null
}

export function campDeclineTitle(playerName: string, dayCount: number): string {
  const whose = `${firstName(playerName)}’s invite`
  if (dayCount === 2) return `Decline ${whose} for both days?`
  if (dayCount >= 3) return `Decline ${whose} for all ${dayCount} days?`
  return `Decline ${whose}?`
}

export function campDeclineDayRange(days: readonly CampDeclineDay[], timeZone: string): string | null {
  const timed = days.find((d) => d.endsAt)
  if (!timed?.endsAt) return null
  return timeRange(new Date(timed.startsAt), new Date(timed.endsAt), timeZone)
}

export function campDeclineSession(eventTitle: string, dayLabels: readonly string[], range: string | null): string {
  return [eventTitle, dayLabels.join(' and '), range].filter(Boolean).join(' · ')
}

export function campDeclineTold(coachFirst: string, dayCount: number, spotsLine: string): string {
  if (dayCount === 1) return `${coachFirst} is told, and someone else can have the spot. Nothing is charged.`
  return `${coachFirst} is told. ${spotsLine} Nothing is charged.`
}

export function campDeclineChanged(removed: readonly string[], kept: readonly string[], priceText: string | null): string {
  const gone = removed.length === 1 ? `${removed[0]} was cancelled.` : `${removed.join(' and ')} were cancelled.`
  const now = `The invite is now for ${kept.join(' and ')}${priceText ? `, ${priceText}` : ''}.`
  return `What changed · ${gone} ${now} Nothing was declined.`
}

export function campDeclineRemoved(oldDays: readonly { dayId: string; dayLabel: string }[], fresh: DeclineInvitePreview): string[] {
  const kept = new Set(fresh.days.map((d) => d.dayId))
  return oldDays.filter((d) => !kept.has(d.dayId)).map((d) => d.dayLabel)
}

export function changedPreviewOf(error: unknown): DeclineInvitePreview | null {
  if ((error as { status?: number } | null)?.status !== 409) return null
  const fresh = (error as { details?: { declinePreview?: DeclineInvitePreview } })?.details?.declinePreview
  return fresh && Array.isArray(fresh.days) && fresh.days.length > 0 ? fresh : null
}
