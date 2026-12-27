import { Pool, types } from 'pg'

types.setTypeParser(1700, (v) => (v === null ? null : Number(v)))
types.setTypeParser(20, (v) => (v === null ? null : Number(v)))
types.setTypeParser(1082, (v) => v)

export interface Db {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>
}

const transactions = new WeakSet<object>()

export const inTransaction = (handle: Db): boolean => transactions.has(handle)

let pool: Pool | null = null

function sslOption() {
  if (process.env.PGSSL !== 'require') return undefined
  return process.env.PGSSL_CA ? { rejectUnauthorized: true, ca: process.env.PGSSL_CA } : { rejectUnauthorized: true }
}

function localDevDatabase(): boolean {
  if (process.env.NODE_ENV !== 'development' && process.env.NODE_ENV !== 'test') return false
  try {
    const url = new URL(process.env.DATABASE_URL || '')
    return ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname) && Number(url.port || 5432) === Number(process.env.DEV_DB_PORT || 5433)
  } catch {
    return false
  }
}

function poolMax(): number {
  if (process.env.PG_POOL_MAX) return Number(process.env.PG_POOL_MAX)
  return localDevDatabase() ? 1 : 5
}

function getPool(): Pool {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set')
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: poolMax(),
      ssl: sslOption(),
    })
  }
  return pool
}

export function sharedPool(): Pool {
  return getPool()
}

export const db: Db = {
  async query(text, params) {
    const result = await getPool().query(text, params)
    return result.rows
  },
}

const ROLLBACK = Symbol('rollback')

export async function dryRun<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  let out: T | undefined
  try {
    await tx(async (t) => {
      out = await fn(t)
      throw ROLLBACK
    })
  } catch (error) {
    if (error !== ROLLBACK) throw error
  }
  return out as T
}

export async function tx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  const client = await getPool().connect()
  const handle: Db = {
    async query(text, params) {
      const result = await client.query(text, params)
      return result.rows
    },
  }
  transactions.add(handle)
  try {
    await client.query('BEGIN')
    const result = await fn(handle)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

export async function maybeOne<T = Record<string, unknown>>(handle: Db, text: string, params?: unknown[]): Promise<T | null> {
  const rows = await handle.query<T>(text, params)
  return rows[0] ?? null
}

export async function updateRow(handle: Db, table: string, id: string, columns: Record<string, unknown>): Promise<boolean> {
  const set = Object.entries(columns).filter(([, value]) => value !== undefined)
  if (!set.length) return false
  const rows = await handle.query(
    `UPDATE ${table} SET ${set.map(([column], i) => `${column} = $${i + 2}`).join(', ')}, updated_at = now()
     WHERE id = $1 RETURNING id`,
    [id, ...set.map(([, value]) => value)])
  return rows.length > 0
}

export async function closeDb(): Promise<void> {
  if (pool) {
    await pool.end()
    pool = null
  }
}
