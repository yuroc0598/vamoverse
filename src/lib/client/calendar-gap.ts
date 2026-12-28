import { listAvailability, setLessonGap } from '@/api/sdk.gen'
import { ApiError } from '@/lib/api'
import type { GapCalls, GapResponse } from '@/lib/calendar-gap'
import { send } from '@/lib/client/actions'

async function answerTo(asked: Promise<unknown>): Promise<GapResponse | null> {
  try {
    return { status: 200, payload: { data: await asked } }
  } catch (error) {
    if (error instanceof ApiError) return { status: error.status, payload: { error: { message: error.message, details: error.details } } }
    return null
  }
}

export const gapCalls: GapCalls = {
  save: ({ chatBoundary, ...body }) => answerTo(send(setLessonGap, { body, headers: { 'X-Page-Session': chatBoundary } })),
  read: ({ chatBoundary, ...query }) => answerTo(send(listAvailability, { query, headers: { 'X-Page-Session': chatBoundary } })),
}
