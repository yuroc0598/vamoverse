import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'
import { readdirSync, readFileSync, statSync } from 'fs'
import { join } from 'path'

// Guard for the ORDER BY tiebreak sweep: every (table, tiebreak column) pair
// the sweep relies on must exist in the schema. A tiebreak on a missing
// column fails at runtime with `column "..." does not exist` (cf. the
// assistant_grants `id` incident — that table's PK is (user_id, client_id)).
const TIEBREAKS: Array<[table: string, column: string]> = [
  ['assistant_grants', 'client_id'],
  ['assistant_messages', 'id'],
  ['assistant_pending_actions', 'id'],
  ['bookings', 'id'],
  ['claim_checks', 'id'],
  ['connection_requests', 'id'],
  ['conversations', 'id'],
  ['courts', 'id'],
  ['event_days', 'id'],
  ['event_hosts', 'id'],
  ['event_registration_changes', 'id'],
  ['event_registrations', 'id'],
  ['event_registrations', 'id'],
  ['events', 'id'],
  ['messages', 'id'],
  ['offerings', 'id'],
  ['orders', 'id'],
  ['package_purchases', 'id'],
  ['packages', 'id'],
  ['payment_methods', 'id'],
  ['payments', 'id'],
  ['players', 'id'],
  ['provider_availability_once', 'id'],
  ['provider_hours', 'id'],
  ['providers', 'id'],
  ['refunds_due', 'id'],
  ['sessions', 'id'],
  ['users', 'id'],
]

beforeEach(resetDb)

describe('order-tiebreak schema guard', () => {
  it('every swept tiebreak column exists in its table', async () => {
    for (const [table, column] of TIEBREAKS) {
      const rows = await db.query<{ ok: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = $1 AND column_name = $2) AS ok`,
        [table, column],
      )
      expect(rows[0].ok, `${table}.${column}`).toBe(true)
    }
  })

  it('assistant_grants tiebreak queries run (no id column)', async () => {
    const u = await makeUser('Grant User')
    await db.query(
      `INSERT INTO assistant_grants (user_id, client_id, client_name, scopes, roles) VALUES ($1, 'c1', 'Claude', '{}', '{}'), ($1, 'c2', 'ChatGPT', '{}', '{}')`,
      [u.userId],
    )
    const { listAssistantGrants } = await import('@/server/mcp/oauth/grants')
    const { activeGrantKey } = await import('@/server/mcp/auth')
    const list = await listAssistantGrants(db, u.userId)
    expect(list.map((g) => g.clientId).sort()).toEqual(['c1', 'c2'])
    expect(await activeGrantKey(db, u.userId)).toMatch(/^c[12]$/)
  })

  it('no UNION-outer ORDER BY references a leg-scoped table alias', () => {
    // A UNION leg's table alias is invisible to the outer ORDER BY
    // (`missing FROM-clause entry`, cf. payhow titlesUsing `ORDER BY 1, e.id`).
    // Outer ORDER BYs over UNIONs must use positionals or output aliases only.
    const roots = ['src/server']
    const offenders: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name)
        if (statSync(p).isDirectory()) { walk(p); continue }
        if (!p.endsWith('.ts')) continue
        const src = readFileSync(p, 'utf8')
        for (const m of src.matchAll(/`([^`]*?UNION[^`]*?)`/gis)) {
          const sql = m[1]
          for (const o of sql.matchAll(/ORDER BY ([^\n;]+)/gi)) {
            if (/\bORDER BY\s+\d+\s*,\s*[a-z_]+\./i.test(`ORDER BY ${o[1]}`)) {
              offenders.push(`${p}: ${o[1].trim().slice(0, 80)}`)
            }
          }
        }
      }
    }
    roots.forEach(walk)
    expect(offenders, 'UNION-smell ORDER BYs').toEqual([])
  })
})
