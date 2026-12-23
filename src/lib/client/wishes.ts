"use client"
import type { Client } from '@/api/client'
import { ONCE } from '@/api/once.gen'
import { ApiError } from '@/lib/api'
import { CONFIRM_COPY } from '@/lib/format'
import { newId } from './activity'
import { choose } from './choose'

interface Open {
  key: string
  unsure?: ApiError
}

type Method = 'post' | 'put' | 'patch' | 'delete'

const UNSURE = ['outcome_unknown', 'key_reused']
const open = new Map<string, Open>()

function markOf(wish: unknown[]): string {
  const words = JSON.stringify(wish)
  let [first, second] = [0x811c9dc5, 0x9e3779b9]
  for (let i = 0; i < words.length; i++) {
    first = Math.imul(first ^ words.charCodeAt(i), 0x01000193)
    second = Math.imul(second ^ words.charCodeAt(i), 0x5bd1e995)
  }
  return [first, second, words.length].join('.')
}

const wantsAgain = async (unsure: ApiError) =>
  await choose(unsure.message, { back: CONFIRM_COPY.back, again: 'Send again' }, ['back', 'again'], 'Send it again?') === 'again'

export async function sendOnce<T>(wish: unknown[], ask: (key: string) => Promise<T>): Promise<T> {
  const mark = markOf(wish)
  const earlier = open.get(mark)
  if (earlier?.unsure && !(await wantsAgain(earlier.unsure))) throw earlier.unsure
  const key = earlier && !earlier.unsure ? earlier.key : newId()
  open.set(mark, { key })
  try {
    const answer = await ask(key)
    open.delete(mark)
    return answer
  } catch (error) {
    if (error instanceof ApiError && UNSURE.includes(error.reason ?? '')) open.set(mark, { key, unsure: error })
    throw error
  }
}

export function keepingKeys(client: Client): Client {
  const once = (method: Method) => ((options) => {
    const operation = `${method.toUpperCase()} ${options.url}`
    const headers = { ...options.headers } as Record<string, string>
    if (!ONCE.has(operation) || headers['Idempotency-Key']) return client[method](options)
    const wish = [operation, options.path, options.query, options.body, headers['X-Link-Token'], headers['X-Page-Session']]
    return sendOnce<unknown>(wish, (key) => client[method]({ ...options, headers: { ...headers, 'Idempotency-Key': key } }))
  }) as Client[Method]
  return { ...client, post: once('post'), put: once('put'), patch: once('patch'), delete: once('delete') }
}
