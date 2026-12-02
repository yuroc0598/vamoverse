import { randomInt } from 'node:crypto'
import { z } from 'zod'
import type { Db } from '../../db'
import { fail, isUniqueViolation } from '../../errors'
import { USERNAME_COPY } from '@/lib/format'

const reserved = (name: string) => {
  const n = name.toLowerCase()
  return n.includes('vamo') || /^(admin|support|staff|official|moderator|system|deleted)/.test(n) || n === 'help' || n === 'security'
}

export const usernameInput = z.string().trim().transform((v) => v.replace(/^@/, '').toLowerCase()).pipe(z.string().regex(/^[a-z0-9._]{3,20}$/, USERNAME_COPY.invalid))

function stem(name: string): string {
  const clean = name.normalize('NFKD').replace(/[^A-Za-z0-9]/g, '').toLowerCase().slice(0, 14)
  if (reserved(clean)) return 'player'
  return clean.length >= 3 ? clean : `${clean}player`.slice(0, 14)
}

export async function suggestUsername(db: Db, name: string, userId: string): Promise<string> {
  const base = stem(name)
  const candidates = [base, ...Array.from({ length: 9 }, (_, i) => `${base}${randomInt(10 ** (i < 3 ? 1 : i < 6 ? 2 : 3), 10 ** (i < 3 ? 2 : i < 6 ? 3 : 4))}`)]
  const taken = new Set((await db.query<{ name: string }>(
    `SELECT lower(username) AS name FROM users WHERE lower(username) = ANY($1) AND id <> $2`, [candidates, userId])).map((r) => r.name))
  return candidates.find((c) => !taken.has(c)) ?? `${base}${randomInt(100000, 1000000)}`
}

const TAKE_SQL = `UPDATE users SET username = $2, updated_at = now() WHERE id = $1
  AND NOT EXISTS (SELECT 1 FROM users o WHERE lower(o.username) = lower($2) AND o.id <> $1) RETURNING id`

async function take(t: Db, userId: string, username: string): Promise<boolean> {
  await t.query('SAVEPOINT take_username')
  try {
    const done = (await t.query(TAKE_SQL, [userId, username])).length > 0
    await t.query('RELEASE SAVEPOINT take_username')
    return done
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    await t.query('ROLLBACK TO SAVEPOINT take_username')
    return false
  }
}

export async function setUsername(db: Db, userId: string, username: string): Promise<void> {
  if (reserved(username)) throw fail.badRequest(USERNAME_COPY.reserved, { reason: 'username_reserved', field: 'username' })
  if (!(await take(db, userId, username))) throw fail.conflict(USERNAME_COPY.taken.replace('{username}', username), { reason: 'username_taken', field: 'username' })
}

export async function claimUsername(db: Db, userId: string, name: string): Promise<void> {
  for (let i = 0; i < 5; i++) {
    if (await take(db, userId, await suggestUsername(db, name, userId))) return
  }
  throw fail.conflict(USERNAME_COPY.taken.replace('{username}', name), { reason: 'username_taken', field: 'username' })
}
