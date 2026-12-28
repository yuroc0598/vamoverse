export interface Db {
  query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>
}

export function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

export async function one<T>(db: Db, sql: string, params: unknown[] = []): Promise<T> {
  const { rows } = await db.query<T>(sql, params)
  check(rows.length, `Expected a row for: ${sql.replace(/\s+/g, ' ').slice(0, 120)}`)
  return rows[0]
}

export function freeSession(db: Db, where: string) {
  return one<{ id: string; startsAt: Date; endsAt: Date }>(db, `
    SELECT s.id, s.starts_at AS "startsAt", s.ends_at AS "endsAt" FROM sessions s JOIN offerings o ON o.id = s.offering_id
    WHERE s.status = 'scheduled' AND s.starts_at > now() + interval '2 hours' AND ${where}
      AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id)
    ORDER BY s.starts_at LIMIT 1`)
}
