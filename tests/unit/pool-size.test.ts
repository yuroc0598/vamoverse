import { afterEach, describe, expect, it, vi } from 'vitest'
import { closeDb, sharedPool } from '@/server/db'

const LOCAL = 'postgres://postgres@127.0.0.1:5433/postgres'
const REMOTE = 'postgresql://someone@db.example:5432/vamo'

async function max(): Promise<number> {
  const pool = sharedPool()
  const size = pool.options.max
  await closeDb()
  return size as number
}

function given(nodeEnv: string, url?: string, devPort?: string, pool?: string): void {
  vi.stubEnv('NODE_ENV', nodeEnv)
  vi.stubEnv('DATABASE_URL', url ?? '')
  if (url === undefined) delete process.env.DATABASE_URL
  vi.stubEnv('DEV_DB_PORT', devPort ?? '')
  vi.stubEnv('PG_POOL_MAX', pool ?? '')
}

afterEach(async () => {
  vi.unstubAllEnvs()
  await closeDb().catch(() => undefined)
})

describe('pool size on the local development database', () => {
  it.each([
    ['production', LOCAL, undefined, undefined, 5],
    ['production', REMOTE, undefined, undefined, 5],
    ['development', REMOTE, undefined, undefined, 5],
    ['test', REMOTE, undefined, undefined, 5],
    ['development', LOCAL, undefined, undefined, 1],
    ['test', LOCAL, undefined, undefined, 1],
    ['development', 'postgres://postgres@localhost:5433/postgres', undefined, undefined, 1],
    ['development', 'postgres://postgres@127.0.0.1:5444/postgres', '5444', undefined, 1],
    ['development', LOCAL, '5444', undefined, 5],
    ['production', LOCAL, undefined, '7', 7],
    ['development', REMOTE, undefined, '7', 7],
  ])('NODE_ENV=%s url=%s devPort=%s pool=%s gives %i', async (nodeEnv, url, devPort, pool, want) => {
    given(nodeEnv as string, url as string, devPort as string | undefined, pool as string | undefined)
    expect(await max()).toBe(want)
  })

  it('without an address fails exactly as before', () => {
    given('development', undefined)
    expect(() => sharedPool()).toThrowError('DATABASE_URL is not set')
  })

  it('with an unreadable address keeps five without a new crash', async () => {
    given('development', 'not a url')
    expect(await max()).toBe(5)
  })
})
