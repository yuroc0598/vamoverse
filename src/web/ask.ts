import { headers } from 'next/headers'
import { ApiError, call, connect, type Answer, type Asked, type Operation, type Wish } from '@/lib/api'
import { apiUrl, internalSecret } from './config'
import { AppError, ServerDownError, type ErrorCode } from './errors'
import { VISITOR_HEADER } from './visitor'

const HANDED_ON = ['authorization', 'cookie', 'x-request-id', VISITOR_HEADER]
let server: ReturnType<typeof connect> | undefined

export async function ask<F extends Operation>(operation: F, ...[wish]: Asked<F>): Promise<Answer<F>> {
  const visit = await headers()
  const handed = HANDED_ON.flatMap((name) => { const value = visit.get(name); return value ? [[name, value]] : [] })
  server ??= connect(apiUrl())
  try {
    return await call(operation, wish as Wish<F> | undefined, server, { ...Object.fromEntries(handed), 'x-vamo-internal-key': internalSecret() })
  } catch (error) {
    if (error instanceof ApiError && !error.status) throw new ServerDownError()
    if (error instanceof ApiError) throw new AppError(error.code as ErrorCode, error.message, error.details)
    throw error
  }
}

type CursorPage = { items: unknown[]; nextCursor: string | null }
type Item<F extends Operation> = Answer<F> extends { items: (infer I)[] } ? I : never

export async function everything<F extends (options: never) => Promise<CursorPage | undefined>>(operation: F, wish: Wish<F>): Promise<Item<F>[]> {
  const items: Item<F>[] = []
  let cursor: string | null = null
  do {
    const query = { ...(wish as { query?: object }).query, limit: 100, ...(cursor ? { cursor } : {}) }
    const page = await ask(operation, ...([{ ...wish, query }] as unknown as Asked<F>)) as unknown as CursorPage
    items.push(...page.items as Item<F>[])
    cursor = page.nextCursor
  } while (cursor)
  return items
}
