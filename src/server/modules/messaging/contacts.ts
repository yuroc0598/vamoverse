import type { Db } from '../../db'
import type { Actor } from '../users/accounts'
import { listThreads, type Thread } from './messages'

type Target = { providerId: string } | { playerId: string } | { userId: string }

interface Contact { label: string; target: Target }

interface Found { name: string; playerId: string | null; target: Target }

async function coachesOf(db: Db, actor: Actor): Promise<Contact[]> {
  const rows = await db.query<{ providerId: string; name: string }>(
    `SELECT DISTINCT pr.id AS "providerId", u.display_name AS name
     FROM clients c JOIN players p ON p.id = c.player_id JOIN providers pr ON pr.id = c.provider_id JOIN users u ON u.id = pr.user_id
     WHERE c.status = 'active' AND (p.user_id = $1 OR p.guardian_user_id = $1) AND pr.user_id <> $1
       AND NOT EXISTS (SELECT 1 FROM provider_blocks bl WHERE bl.provider_id = pr.id AND bl.user_id = $1)
     ORDER BY name`, [actor.userId])
  return rows.map((r) => ({ label: r.name, target: { providerId: r.providerId } }))
}

async function familiesOf(db: Db, providerId: string): Promise<(Contact & { names: string[]; firstPlayerId: string })[]> {
  const rows = await db.query<{ contactName: string; names: string[]; ids: string[] }>(
    `SELECT u.display_name AS "contactName", array_agg(p.display_name ORDER BY p.guardian_user_id IS NOT NULL, p.display_name) AS names,
       array_agg(p.id ORDER BY p.guardian_user_id IS NOT NULL, p.display_name) AS ids
     FROM clients c JOIN players p ON p.id = c.player_id JOIN users u ON u.id = COALESCE(p.guardian_user_id, p.user_id)
     WHERE c.provider_id = $1 AND c.status = 'active' GROUP BY u.id, u.display_name ORDER BY u.display_name`, [providerId])
  return rows.map((r) => ({
    label: r.names.length === 1 && r.names[0] === r.contactName ? r.contactName : `${r.contactName} · ${r.names.join(', ')}`,
    target: { playerId: r.ids[0] }, names: [r.contactName, ...r.names], firstPlayerId: r.ids[0],
  }))
}

async function othersOf(db: Db, actor: Actor): Promise<Contact[]> {
  const rows = await db.query<{ userId: string; name: string }>(
    `SELECT u.id AS "userId", u.display_name AS name FROM connections c JOIN users u ON u.id = CASE WHEN c.user_a = $1 THEN c.user_b ELSE c.user_a END
     WHERE (c.user_a = $1 OR c.user_b = $1)
       AND NOT EXISTS (SELECT 1 FROM clients cl JOIN players p ON p.id = cl.player_id JOIN providers pr ON pr.id = cl.provider_id
         WHERE cl.status = 'active' AND ((pr.user_id = u.id AND (p.user_id = $1 OR p.guardian_user_id = $1)) OR (pr.user_id = $1 AND (p.user_id = u.id OR p.guardian_user_id = u.id))))
       AND NOT EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = $1 AND ub.blocked_user_id = u.id) OR (ub.blocker_user_id = u.id AND ub.blocked_user_id = $1))
     ORDER BY u.display_name`, [actor.userId])
  return rows.map((r) => ({ label: r.name, target: { userId: r.userId } }))
}

export async function listContacts(db: Db, actor: Actor): Promise<{ coaches: Contact[]; students: Contact[]; others: Contact[] }> {
  const coaches = await coachesOf(db, actor)
  const others = await othersOf(db, actor)
  if (!actor.providerId) return { coaches, students: [], others }
  return { coaches, students: (await familiesOf(db, actor.providerId)).map(({ label, target }) => ({ label, target })), others }
}

export async function searchChat(db: Db, actor: Actor, q: string): Promise<{ threads: Thread[]; people: Found[] }> {
  const needle = q.trim().toLowerCase()
  const has = (text: string) => text.toLowerCase().includes(needle)
  const threads = (await listThreads(db, actor)).filter((t) => has(t.title))
  const people: Found[] = (await coachesOf(db, actor)).filter((c) => has(c.label)).map((c) => ({ name: c.label, playerId: null, target: c.target }))
  if (actor.providerId) {
    for (const f of await familiesOf(db, actor.providerId)) {
      if (f.names.some(has)) people.push({ name: f.label, playerId: f.firstPlayerId, target: f.target })
    }
  }
  return { threads, people }
}
