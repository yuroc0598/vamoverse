"use client"
import { connect } from '@/lib/api'
import { activityHeaders, newId } from './activity'
import { sendOnce } from './wishes'
import type { LessonCard, TakeOfferAnswer } from '@/lib/waitlist-types'
import type { JoinCard as CoachJoinCard } from '@/api/types.gen'

const browser = connect(process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/, '') ?? '')

export function callWaitlist<T>(path: string, body: Record<string, unknown>, token?: string | null): Promise<T> {
  return sendOnce(['POST', path, body, token ?? null], (key) =>
    browser.request({
      method: 'POST',
      url: path,
      body,
      headers: { 'Content-Type': 'application/json', ...activityHeaders(newId()), 'Idempotency-Key': key, ...(token ? { 'X-Link-Token': token } : {}) },
      responseStyle: 'data',
    }) as Promise<T>,
  )
}

function trueFlags(opts?: { sent?: boolean; useCredit?: boolean; allInSeries?: boolean }): Record<string, boolean> {
  return {
    ...(opts?.sent ? { sent: true } : {}),
    ...(opts?.useCredit ? { use_credit: true } : {}),
    ...(opts?.allInSeries ? { all_in_series: true } : {}),
  }
}

export function takeOffer(bookingId: string, version: string, method: string | null, token?: string | null, opts?: { sent?: boolean; useCredit?: boolean }): Promise<TakeOfferAnswer> {
  return callWaitlist(`/v1/bookings/${bookingId}/take-offer`, { version, method, ...trueFlags(opts) }, token)
}

export function declineOffer(bookingId: string, version: string, token?: string | null): Promise<{ message: string }> {
  return callWaitlist(`/v1/bookings/${bookingId}/decline-offer`, { version }, token)
}

export function leaveWaitlist(bookingId: string, version: string, token?: string | null): Promise<{ message: string }> {
  return callWaitlist(`/v1/bookings/${bookingId}/leave-waitlist`, { version }, token)
}

export function takeBackJoin(bookingId: string, version: string, token?: string | null): Promise<{ message: string }> {
  return callWaitlist(`/v1/bookings/${bookingId}/take-back`, { version }, token)
}

export function takeBackLesson(requestId: string, version: string, token?: string | null): Promise<{ message: string }> {
  return callWaitlist(`/v1/lesson-requests/${requestId}/take-back`, { version }, token)
}

export function acceptInviteWish(bookingId: string, method: string | null, token?: string | null, opts?: { sent?: boolean; useCredit?: boolean; allInSeries?: boolean }): Promise<{ checkoutUrl: string | null; confirmed: number; filledUp: number }> {
  return callWaitlist(`/v1/bookings/${bookingId}/accept-invite`, { method, ...trueFlags(opts) }, token)
}

export function declineInviteWish(bookingId: string, token?: string | null): Promise<{ message: string }> {
  return callWaitlist(`/v1/bookings/${bookingId}/decline-invite`, {}, token)
}

export function askForLesson(coachProviderId: string, playerId: string, kind: 'private' | 'hitting', version?: string, token?: string | null): Promise<LessonCard> {
  return callWaitlist('/v1/lesson-requests', { coachProviderId, playerId, kind, ...(version ? { version } : {}) }, token)
}

export function removeFromWaitlist(bookingId: string, version?: string | null): Promise<{ message?: string }> {
  return callWaitlist(`/v1/coach/bookings/${bookingId}/remove-from-waitlist`, version ? { version } : {})
}

export function admitFromWaitlist(bookingId: string, version?: string | null, allowOverLimit?: boolean): Promise<{ message: string }> {
  return callWaitlist(`/v1/coach/bookings/${bookingId}/admit`, { ...(version ? { version } : {}), ...(allowOverLimit ? { allowOverLimit } : {}) })
}

export function acceptJoinRequest(requestId: string, version: string, allowOverLimit?: boolean): Promise<CoachJoinCard> {
  return callWaitlist(`/v1/coach/join-requests/${requestId}/accept`, { version, ...(allowOverLimit ? { allowOverLimit } : {}) })
}

export function waitlistJoinRequest(requestId: string, version: string): Promise<CoachJoinCard> {
  return callWaitlist(`/v1/coach/join-requests/${requestId}/add-to-waitlist`, { version })
}

export function declineJoinRequest(requestId: string, version: string): Promise<CoachJoinCard> {
  return callWaitlist(`/v1/coach/join-requests/${requestId}/decline`, { version })
}
