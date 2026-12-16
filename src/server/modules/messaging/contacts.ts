import type { Db } from '../../db'
import type { Actor } from '../users/accounts'
import { ratingText, type Level } from '../clients/people'
import type { Tier } from '@/lib/format'
import { PICKER_GUARDIAN_SQL, PICKER_PROVIDER_SQL, PICKER_ROLE_SQL, PICKER_SELF_LEVEL_COLS, PICKER_SELF_LEVEL_SQL, pickerRatingNumbers, type PickerRoleLabel } from '../clients/picker-display'
import { listThreads, type Thread } from './messages'
import { eitherBlocked, providerUserId } from '../clients/blocks'
import { reportV3Enabled } from '../app/commands'

type Target = { providerId: string } | { playerId: string } | { userId: string }

export interface ContactDisplay { area: string | null; ntrp: number | null; utr: number | null; roleLabel: PickerRoleLabel | null }

interface Contact extends ContactDisplay { label: string; username: string; target: Target; junior: boolean }

interface Found extends ContactDisplay { name: string; username: string; playerId: string | null; target: Target }

async function coachesOf(db: Db, actor: Actor): Promise<Contact[]> {
  const rows = await db.query<{ providerId: string; name: string; username: string; area: string | null }>(
    `SELECT DISTINCT pr.id AS "providerId", u.display_name AS name, u.username, COALESCE(pr.home_area, u.city) AS area
     FROM clients c JOIN players p ON p.id = c.player_id JOIN providers pr ON pr.id = c.provider_id JOIN users u ON u.id = pr.user_id
     WHERE c.status = 'active' AND p.removed_at IS NULL AND (p.user_id = $1 OR p.guardian_user_id = $1) AND pr.user_id <> $1
       AND NOT EXISTS (SELECT 1 FROM provider_blocks bl WHERE bl.provider_id = pr.id AND bl.user_id = $1)
     ORDER BY name, pr.id`, [actor.userId])
  return rows.map((r) => ({ label: r.name, username: r.username, target: { providerId: r.providerId }, area: r.area, ntrp: null, utr: null, roleLabel: 'Coach' as PickerRoleLabel, junior: false }))
}

async function familiesOf(db: Db, providerId: string): Promise<(Contact & { names: string[]; firstPlayerId: string })[]> {
  const rows = await db.query<{ contactName: string; username: string; names: string[]; ids: string[]; area: string | null; hasJunior: boolean }>(
    `SELECT u.display_name AS "contactName", u.username, u.city AS area,
       array_agg(p.display_name ORDER BY p.guardian_user_id IS NOT NULL, p.display_name) AS names,
       array_agg(p.id ORDER BY p.guardian_user_id IS NOT NULL, p.display_name) AS ids,
       bool_or(p.guardian_user_id IS NOT NULL) AS "hasJunior"
     FROM clients c JOIN players p ON p.id = c.player_id JOIN users u ON u.id = COALESCE(p.guardian_user_id, p.user_id)
     WHERE c.provider_id = $1 AND c.status = 'active' AND p.removed_at IS NULL GROUP BY u.id, u.display_name, u.username, u.city ORDER BY u.display_name`, [providerId])
  const levels = rows.length ? await db.query<{ id: string; junior: boolean; utrSingles: number | null; utrDoubles: number | null; ntrp: number | null; wtn: number | null; utrProfileId: string | null; tier: Tier | null }>(
    `SELECT p.id, p.guardian_user_id IS NOT NULL AS junior, p.utr_singles AS "utrSingles", p.utr_doubles AS "utrDoubles", p.ntrp, p.wtn, p.utr_profile_id AS "utrProfileId", p.tier
     FROM players p WHERE p.id = ANY($1)`, [rows.map((r) => r.ids[0])]) : []
  const byId = new Map(levels.map((l) => [l.id, l]))
  return rows.map((r) => {
    const first = byId.get(r.ids[0])
    return {
    label: r.names.length === 1 && r.names[0] === r.contactName ? r.contactName : `${r.contactName} · ${r.names.join(', ')}`,
    username: r.username, target: { playerId: r.ids[0] }, names: [r.contactName, r.username, ...r.names], firstPlayerId: r.ids[0],
    area: r.area, ...(first ? pickerRatingNumbers({ ntrp: first.ntrp, utrSingles: first.utrSingles }) : { ntrp: null, utr: null }),
    roleLabel: (r.hasJunior ? 'Student' : 'Player') as PickerRoleLabel,
    // Adults sort first, so ids[0] is a junior only for junior-only families.
    // A junior target can still start a chat (the family), but it can never
    // be shared as a contact card: contact sends refuse it. Clients filter
    // junior entries out of share pickers.
    junior: first?.junior ?? true,
    }
  })
}

async function othersOf(db: Db, actor: Actor): Promise<Contact[]> {
  const rows = await db.query<{ userId: string; name: string; username: string; area: string | null; roleLabel: PickerRoleLabel | null; selfUtrSingles: number | null; selfUtrDoubles: number | null; selfNtrp: number | null; selfWtn: number | null; selfUtrProfileId: string | null; selfTier: Tier | null }>(
    `SELECT u.id AS "userId", u.display_name AS name, u.username, u.city AS area, ${PICKER_SELF_LEVEL_COLS()},
       ${PICKER_ROLE_SQL(PICKER_PROVIDER_SQL('u.id'), 'false', PICKER_GUARDIAN_SQL('u.id'), 'NULL')}
     FROM connections c JOIN users u ON u.id = CASE WHEN c.user_a = $1 THEN c.user_b ELSE c.user_a END
     ${PICKER_SELF_LEVEL_SQL('u.id')}
     WHERE (c.user_a = $1 OR c.user_b = $1)
       AND NOT EXISTS (SELECT 1 FROM clients cl JOIN players p ON p.id = cl.player_id JOIN providers pr ON pr.id = cl.provider_id
         WHERE cl.status = 'active' AND p.removed_at IS NULL AND ((pr.user_id = u.id AND (p.user_id = $1 OR p.guardian_user_id = $1)) OR (pr.user_id = $1 AND (p.user_id = u.id OR p.guardian_user_id = u.id))))
       AND NOT EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = $1 AND ub.blocked_user_id = u.id) OR (ub.blocker_user_id = u.id AND ub.blocked_user_id = $1))
     ORDER BY u.display_name, u.id`, [actor.userId])
  return rows.map((r) => ({
    label: r.name, username: r.username, target: { userId: r.userId },
    area: r.area, ...pickerRatingNumbers({ ntrp: r.selfNtrp, utrSingles: r.selfUtrSingles }), roleLabel: r.roleLabel, junior: false,
  }))
}

export async function listContacts(db: Db, actor: Actor): Promise<{ coaches: Contact[]; students: Contact[]; others: Contact[] }> {
  const coaches = await coachesOf(db, actor)
  const others = await othersOf(db, actor)
  if (!actor.providerId) return { coaches, students: [], others }
  return { coaches, students: (await familiesOf(db, actor.providerId)).map(({ label, username, target, area, ntrp, utr, roleLabel, junior }) => ({ label, username, target, area, ntrp, utr, roleLabel, junior })), others }
}

export async function searchChat(db: Db, actor: Actor, q: string): Promise<{ threads: Thread[]; people: Found[] }> {
  const needle = q.trim().replace(/^@/, '').toLowerCase()
  const has = (text: string) => text.toLowerCase().includes(needle)
  const threads = (await listThreads(db, actor, undefined, { includeArchived: true })).filter((t) => has(t.title) || (t.username !== null && has(t.username)))
  const people: Found[] = (await coachesOf(db, actor)).filter((c) => has(c.label) || has(c.username)).map((c) => ({ name: c.label, username: c.username, playerId: null, target: c.target, area: c.area, ntrp: c.ntrp, utr: c.utr, roleLabel: c.roleLabel }))
  if (actor.providerId) {
    for (const f of await familiesOf(db, actor.providerId)) {
      if (f.names.some(has)) people.push({ name: f.label, username: f.username, playerId: f.firstPlayerId, target: f.target, area: f.area, ntrp: f.ntrp, utr: f.utr, roleLabel: f.roleLabel })
    }
  }
  if (reportV3Enabled()) return excludePairBlocked(db, actor.userId, threads, people)
  return { threads, people }
}

// Report v3: silently drop 1:1 threads and people entries whose counterpart
// is pairwise-blocked with the viewer (no hint that a block or report exists).
async function excludePairBlocked(db: Db, viewer: string, threads: Thread[], people: Found[]): Promise<{ threads: Thread[]; people: Found[] }> {
  const ids = threads.filter((t) => t.kind === 'direct' || t.kind === 'pair').map((t) => t.id)
  const counter: Record<string, string> = {}
  if (ids.length) {
    const rows = await db.query<{ id: string; providerUser: string | null; directUser: string | null }>(
      `SELECT c.id, pr.user_id AS "providerUser", c.direct_user_id AS "directUser" FROM conversations c
       LEFT JOIN providers pr ON pr.id = c.provider_id WHERE c.id = ANY($1::text[])`, [ids])
    for (const r of rows) counter[r.id] = r.providerUser === viewer ? r.directUser ?? '' : r.providerUser ?? ''
  }
  const blocked = new Set<string>()
  const check = async (other: string) => {
    if (!other || other === viewer || blocked.has(other)) return
    if (await eitherBlocked(db, viewer, other)) blocked.add(other)
  }
  for (const t of threads) if (counter[t.id]) await check(counter[t.id])
  const personUser = async (f: Found): Promise<string> => {
    if ('providerId' in f.target) return providerUserId(db, f.target.providerId).catch(() => '')
    if ('userId' in f.target) return f.target.userId
    if (f.playerId) {
      const [row] = await db.query<{ user: string | null }>(
        `SELECT COALESCE(user_id, guardian_user_id) AS user FROM players WHERE id = $1`, [f.playerId])
      return row?.user ?? ''
    }
    return ''
  }
  const personBlocked: Found[] = []
  for (const f of people) {
    const u = await personUser(f)
    if (u) await check(u)
    if (u && blocked.has(u)) continue
    personBlocked.push(f)
  }
  return {
    threads: threads.filter((t) => !counter[t.id] || !blocked.has(counter[t.id])),
    people: personBlocked,
  }
}
