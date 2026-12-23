"use client"
import { ApiError } from '@/lib/api'
import { CONFIRM_COPY } from '@/lib/format'
import { newId } from './activity'
import { choose } from './choose'

interface Open {
  key: string
  unsure?: ApiError
}

const open = new Map<unknown, Map<string, Open>>()

const wantsAgain = async (unsure: ApiError) =>
  await choose(unsure.message, { back: CONFIRM_COPY.back, again: 'Send again' }, ['back', 'again'], 'Send it again?') === 'again'

const isClear = ({ status, reason }: ApiError) => status > 0 && status < 500 && reason !== 'still_running'

export async function sendOnce<T>(operation: unknown, wish: unknown, ask: (key: string) => Promise<T>): Promise<T> {
  const words = JSON.stringify(wish)
  const wishes = open.get(operation) ?? new Map<string, Open>()
  open.set(operation, wishes)
  const earlier = wishes.get(words)
  if (earlier?.unsure && !(await wantsAgain(earlier.unsure))) throw earlier.unsure
  const key = earlier && !earlier.unsure ? earlier.key : newId()
  wishes.set(words, { key })
  try {
    const answer = await ask(key)
    wishes.delete(words)
    return answer
  } catch (error) {
    if (error instanceof ApiError && error.reason === 'outcome_unknown') wishes.set(words, { key, unsure: error })
    else if (error instanceof ApiError && isClear(error)) wishes.delete(words)
    throw error
  }
}
