import type { Db } from './db'
import { fail } from './errors'

export async function consume(db: Db, key: string, limit: number, windowSeconds: number): Promise<boolean> {
  return (await bump(db, key, windowSeconds)) <= limit
}

export async function tryConsume(db: Db, key: string, limit: number, windowSeconds: number): Promise<boolean> {
  const rows = await db.query<{ count: number }>(
    `INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 1)
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN rate_limits.window_start <= now() - make_interval(secs => $2) THEN 1 ELSE rate_limits.count + 1 END,
       window_start = CASE WHEN rate_limits.window_start <= now() - make_interval(secs => $2) THEN now() ELSE rate_limits.window_start END
     WHERE rate_limits.window_start <= now() - make_interval(secs => $2) OR rate_limits.count < $3
     RETURNING count`,
    [key, windowSeconds, limit],
  )
  return rows.length > 0
}

export async function bump(db: Db, key: string, windowSeconds: number): Promise<number> {
  const rows = await db.query<{ count: number }>(
    `INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 1)
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN rate_limits.window_start <= now() - make_interval(secs => $2) THEN 1 ELSE rate_limits.count + 1 END,
       window_start = CASE WHEN rate_limits.window_start <= now() - make_interval(secs => $2) THEN now() ELSE rate_limits.window_start END
     RETURNING count`,
    [key, windowSeconds],
  )
  return rows[0].count
}

export async function isLimited(db: Db, key: string, limit: number, windowSeconds: number): Promise<boolean> {
  const rows = await db.query<{ count: number }>(
    `SELECT count FROM rate_limits WHERE key = $1 AND window_start > now() - make_interval(secs => $2)`, [key, windowSeconds])
  return (rows[0]?.count ?? 0) >= limit
}

export async function clearLimit(db: Db, key: string): Promise<void> {
  await db.query(`DELETE FROM rate_limits WHERE key = $1`, [key])
}

export async function enforceRateLimit(db: Db, key: string, limit: number, windowSeconds: number): Promise<void> {
  if (!(await consume(db, key, limit, windowSeconds))) throw fail.rateLimited()
}

export async function pruneRateLimits(db: Db): Promise<void> {
  await db.query(`DELETE FROM rate_limits WHERE window_start < now() - interval '1 day'`)
}
