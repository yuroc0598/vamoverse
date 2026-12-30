"use client"
import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { ApiError, call, connect, type Answer, type Operation, type Wish } from '@/lib/api'
import type { ActionRequest } from '@/api/types.gen'
import { activityHeaders, newId, track } from './activity'
import { choose } from './choose'
import { keepingKeys, sendOnce } from './wishes'
import { LESSON_PICK_COPY } from '@/lib/format'

const browser = connect(process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/, '') ?? '')
const keeping = keepingKeys(browser)

const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong.')

const headersFor = (key?: string) => ({ ...activityHeaders(newId()), ...(key && { 'Idempotency-Key': key }) })

async function reported<T>(answer: Promise<T>): Promise<T> {
  try {
    return await answer
  } catch (error) {
    if (error instanceof ApiError && !error.status) track('error', 'api.unreachable', { code: 'network' })
    throw error
  }
}

export function send<F extends Operation>(operation: F, wish: Wish<F>, key?: string): Promise<Answer<F>> {
  return reported(call(operation, wish, keeping, headersFor(key)))
}

export function sendRequest({ method, path, body }: ActionRequest): Promise<unknown> {
  return sendOnce([method, path, body], (key) => reported(browser.request({ method, url: path, body, headers: { 'Content-Type': 'application/json', ...headersFor(key) }, responseStyle: 'data' })))
}

export interface QuietRefusal {
  reason: string
  status?: number
  code?: string
  onRefused?: (message: string) => void
}

function isQuiet(error: unknown, quiet: QuietRefusal | undefined): boolean {
  return error instanceof ApiError && quiet !== undefined && error.reason === quiet.reason
    && (quiet.status ?? error.status) === error.status && (quiet.code ?? error.code) === error.code
}

export function useAction<F extends Operation>(operation: F, options: { success?: string; quiet?: QuietRefusal } = {}) {
  const router = useRouter()
  const [pending, setPending] = useState(false)
  const latest = useRef(options)
  useEffect(() => { latest.current = options })
  const run = useCallback(async (wish: Wish<F>, perCall: { onRefused?: (message: string) => void } = {}): Promise<Answer<F> | undefined> => {
    const { success, quiet } = latest.current
    setPending(true)
    try {
      const answer = await send(operation, wish)
      if (success) toast.success(success)
      return answer
    } catch (error) {
      const refused = perCall.onRefused ?? quiet?.onRefused
      if (refused && isQuiet(error, quiet)) refused(messageOf(error))
      else toast.error(messageOf(error))
      if (error instanceof ApiError && error.reason === 'outcome_unknown') router.refresh()
      return undefined
    } finally {
      setPending(false)
    }
  }, [operation, router])
  return { run, pending }
}

const QUESTIONS: Record<string, { picks: string[]; labels?: Record<string, string>; title?: string; note?: string; answer: (picked: string) => object | null }> = {
  holidays: { picks: ['skip', 'keep'], answer: (picked) => ({ holidays: picked }) },
  overlap_event: { picks: ['skip', 'cancel'], answer: (picked) => (picked === 'skip' ? { skipEventDays: true } : null) },
  overlap_empty: { picks: ['remove', 'keep', 'cancel'], answer: (picked) => (picked === 'cancel' ? null : { allowOverlap: true, removeEmpty: picked === 'remove' }) },
  overlap_booked: { picks: ['move', 'cancel'], labels: { move: 'Move anyway', cancel: 'Back' }, title: 'You’re busy then', answer: (picked) => (picked === 'move' ? { allowOverlap: true, removeEmpty: false } : null) },
  clash: { picks: ['add', 'cancel'], labels: { add: 'Add anyway', cancel: 'Back' }, title: 'You’re busy then', note: LESSON_PICK_COPY.clashStays, answer: (picked) => (picked === 'add' ? { allowOverlap: true, removeEmpty: false } : null) },
}

export async function sendWithQuestions<F extends Operation>(operation: F, wish: Wish<F> & { body: object }, say: Record<string, string> = {}, onAnswer?: (body: object) => void): Promise<Answer<F> | undefined> {
  let asked = wish
  for (;;) {
    try {
      return await send(operation, asked)
    } catch (error) {
      const question = error instanceof ApiError && error.reason ? QUESTIONS[error.reason] : undefined
      if (!(error instanceof ApiError) || !question) {
        toast.error(error instanceof ApiError && error.reason && say[error.reason] ? say[error.reason] : messageOf(error))
        return undefined
      }
      const labels = question.labels ?? (error.details.choices as Record<string, string> | undefined) ?? {}
      const picked = await choose(error.message, labels, question.picks, question.title, question.note ? { note: question.note } : undefined)
      const answer = picked ? question.answer(picked) : null
      if (!answer) return undefined
      asked = { ...asked, body: { ...asked.body, ...answer } }
      onAnswer?.(asked.body)
    }
  }
}
