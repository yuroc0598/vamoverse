import { seed } from './seed'
import { clearActorSessions } from './run'

export type Db = {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>
  close?(): Promise<void>
}

export const db: Db = {
  async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    return (await seed('sql', { query: sql, params })) as T[]
  },
  async close(): Promise<void> {},
}

export async function resetDb(): Promise<void> {
  await seed('reset', {})
  clearActorSessions()
}
