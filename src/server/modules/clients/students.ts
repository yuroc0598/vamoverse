import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'
import { newId } from '../../ids'
import { formatDateTime, formatSessionRange } from '@/lib/time'
import { notPaidAmount, RATING_SYSTEM_LABELS, STUDENT_CHIP_LABELS, STUDENT_COPY, TIER_LABELS, type Tier } from '@/lib/format'
import { playerRatings } from '../users/players'
import { getStudent, inviteUrl, listClients, type Client, type StudentPage } from './clients'

type ChipKind = 'all' | 'not_paid' | 'lesson_group' | 'camp' | 'group' | 'juniors' | 'adults' | 'not_back'

interface Chip { key: string; label: string; kind: ChipKind; count: number }

type MessageTarget = { offeringId: string } | { eventId: string } | { groupId: string } | { playerIds: string[] }

interface ChipBar { message: MessageTarget; invite: boolean; rename: boolean; delete: boolean; deleteConfirm: string | null }

interface StudentRow {
  playerId: string
  name: string
  junior: boolean
  age: number | null
  rating: string | null
  nextText: string | null
  lastText: string | null
  notPaidCents: number
  notPaidText: string | null
}

interface Family { key: string; title: string; parentName: string | null; students: StudentRow[] }

interface StudentList { inviteUrl: string; chip: string; chips: Chip[]; bar: ChipBar | null; families: Family[] }

interface Membership { key: string; label: string; kind: 'lesson_group' | 'camp' | 'group'; playerId: string | null; sortAt: Date }

const IN_LESSON_GROUP = `b.status IN ('confirmed','attended','invited','requested') AND (s.starts_at > now() - interval '30 days')`

async function memberships(db: Db, providerId: string): Promise<Membership[]> {
  return db.query<Membership>(
    `SELECT 'offering:' || o.id AS key, o.title AS label, 'lesson_group' AS kind, b.player_id AS "playerId", o.created_at AS "sortAt"
       FROM offerings o LEFT JOIN bookings b ON b.offering_id = o.id AND EXISTS (SELECT 1 FROM sessions s WHERE s.id = b.session_id AND ${IN_LESSON_GROUP})
       WHERE o.provider_id = $1 AND o.kind = 'group' AND o.status = 'active'
     UNION
     SELECT 'event:' || e.id, e.title, 'camp', r.player_id, COALESCE((SELECT min(d.starts_at) FROM event_days d WHERE d.event_id = e.id), e.created_at)
       FROM events e LEFT JOIN event_registrations r ON r.event_id = e.id AND r.status = 'confirmed'
       WHERE e.creator_provider_id = $1 AND e.kind = 'camp' AND e.status IN ('published', 'completed')
     UNION
     SELECT 'group:' || g.id, g.name, 'group', gm.player_id, g.created_at
       FROM student_groups g LEFT JOIN student_group_members gm ON gm.group_id = g.id
       WHERE g.provider_id = $1`, [providerId])
}

function ratingText(p: { utrSingles: number | null; utrDoubles: number | null; ntrp: number | null; wtn: number | null; utrProfileId: string | null; tier: Tier | null }): string | null {
  const [first] = playerRatings(p)
  if (first) return `${RATING_SYSTEM_LABELS[first.system]} ${Number(first.value)}`
  return p.tier ? TIER_LABELS[p.tier] : null
}

function familyTitle(parentName: string): string {
  const parts = parentName.trim().split(/\s+/)
  return parts.length > 1 ? STUDENT_COPY.family.replace('{name}', parts[parts.length - 1]) : STUDENT_COPY.familyOf.replace('{name}', parentName)
}

export async function listStudents(db: Db, providerId: string, opts: { chip?: string; search?: string }): Promise<StudentList> {
  const provider = (await maybeOne<{ slug: string; code: string; timezone: string }>(db,
    `SELECT slug, invite_code AS code, timezone FROM providers WHERE id = $1`, [providerId]))!
  const clients = await listClients(db, providerId, { search: opts.search })
  const ids = clients.map((c) => c.playerId)
  const extra = new Map((await db.query<{ playerId: string; nextAt: Date | null; utrSingles: number | null; utrDoubles: number | null; ntrp: number | null; wtn: number | null; utrProfileId: string | null; tier: Tier | null }>(
    `SELECT p.id AS "playerId", p.utr_singles AS "utrSingles", p.utr_doubles AS "utrDoubles", p.ntrp, p.wtn, p.utr_profile_id AS "utrProfileId", p.tier,
       (SELECT min(s.starts_at) FROM bookings b JOIN sessions s ON s.id = b.session_id
         WHERE b.player_id = p.id AND b.provider_id = $1 AND b.status = 'confirmed' AND s.status = 'scheduled' AND s.starts_at > now()) AS "nextAt"
     FROM players p WHERE p.id = ANY($2::text[])`, [providerId, ids])).map((r) => [r.playerId, r]))
  const all = await memberships(db, providerId)
  const groupChips = new Map<string, Chip & { sortAt: Date; players: Set<string> }>()
  for (const m of all) {
    const chip = groupChips.get(m.key) ?? { key: m.key, label: m.label, kind: m.kind, count: 0, sortAt: m.sortAt, players: new Set<string>() }
    if (m.playerId && ids.includes(m.playerId)) chip.players.add(m.playerId)
    groupChips.set(m.key, chip)
  }
  const monthAgo = Date.now() - 30 * 86_400_000
  const derived: Record<string, (c: Client) => boolean> = {
    all: () => true,
    not_paid: (c) => c.owedCents > 0,
    juniors: (c) => c.junior,
    adults: (c) => !c.junior,
    not_back: (c) => c.upcoming === 0 && c.lastSessionAt !== null && new Date(c.lastSessionAt).getTime() < monthAgo,
  }
  const order = (k: ChipKind) => ['lesson_group', 'camp', 'group'].indexOf(k)
  const sortedGroups = [...groupChips.values()].sort((a, b) => order(a.kind) - order(b.kind) || (a.kind === 'camp' ? b.sortAt.getTime() - a.sortAt.getTime() : a.label.localeCompare(b.label)))
  const chips: Chip[] = [
    ...(['all', 'not_paid'] as const).map((k) => ({ key: k, label: STUDENT_CHIP_LABELS[k], kind: k, count: clients.filter(derived[k]).length })),
    ...sortedGroups.map(({ key, label: l, kind, players }) => ({ key, label: l, kind, count: players.size })),
    ...(['juniors', 'adults', 'not_back'] as const).map((k) => ({ key: k, label: STUDENT_CHIP_LABELS[k], kind: k, count: clients.filter(derived[k]).length })),
  ]
  const chipKey = opts.chip ?? 'all'
  const groupChip = groupChips.get(chipKey)
  if (!groupChip && !derived[chipKey]) throw fail.notFound('Group')
  const picked = clients.filter((c) => (groupChip ? groupChip.players.has(c.playerId) : derived[chipKey](c)))
  const [kind, id] = chipKey.split(':')
  const bar: ChipBar | null = chipKey === 'all' ? null : {
    message: kind === 'offering' ? { offeringId: id } : kind === 'event' ? { eventId: id } : kind === 'group' ? { groupId: id } : { playerIds: picked.map((c) => c.playerId) },
    invite: picked.length > 0, rename: kind === 'group', delete: kind === 'group',
    deleteConfirm: kind === 'group' ? STUDENT_COPY.deleteGroup.replace('{name}', groupChip!.label) : null,
  }
  const day = (d: Date) => formatDateTime(d, provider.timezone, { hour: undefined, minute: undefined })
  const families = new Map<string, Family>()
  for (const c of picked) {
    const e = extra.get(c.playerId)
    const row: StudentRow = {
      playerId: c.playerId, name: c.playerName, junior: c.junior, age: c.age, rating: e ? ratingText(e) : null,
      nextText: e?.nextAt ? STUDENT_COPY.next.replace('{when}', formatDateTime(e.nextAt, provider.timezone)) : null,
      lastText: c.lastSessionAt ? STUDENT_COPY.last.replace('{when}', day(c.lastSessionAt)) : null,
      notPaidCents: c.owedCents, notPaidText: c.owedCents > 0 ? notPaidAmount(c.owedCents) : null,
    }
    const family = families.get(c.contactUserId) ?? { key: c.contactUserId, title: c.contactName, parentName: null, students: [] }
    family.students.push(row)
    if (c.junior) { family.title = familyTitle(c.contactName); family.parentName = c.contactName }
    families.set(c.contactUserId, family)
  }
  return { inviteUrl: inviteUrl(provider.slug, provider.code), chip: chipKey, chips, bar, families: [...families.values()] }
}

async function studentGroups(db: Db, providerId: string, playerId: string): Promise<{ key: string; label: string }[]> {
  return (await memberships(db, providerId)).filter((m) => m.playerId === playerId).map(({ key, label }) => ({ key, label }))
}

async function requireStudents(db: Db, providerId: string, playerIds: string[]): Promise<string[]> {
  const unique = [...new Set(playerIds)]
  const rows = await db.query<{ id: string }>(`SELECT player_id AS id FROM clients WHERE provider_id = $1 AND status = 'active' AND player_id = ANY($2::text[])`, [providerId, unique])
  if (rows.length !== unique.length) throw fail.notFound('Student')
  return unique
}

async function requireGroup(db: Db, providerId: string, groupId: string): Promise<void> {
  if (!(await maybeOne(db, `SELECT 1 FROM student_groups WHERE id = $1 AND provider_id = $2`, [groupId, providerId]))) throw fail.notFound('Group')
}

export async function createGroup(db: Db, providerId: string, name: string, playerIds: string[]): Promise<{ groupId: string }> {
  const players = await requireStudents(db, providerId, playerIds)
  const groupId = newId('grp')
  await db.query(`INSERT INTO student_groups (id, provider_id, name) VALUES ($1, $2, $3)`, [groupId, providerId, name])
  await db.query(`INSERT INTO student_group_members (group_id, player_id) SELECT $1, unnest($2::text[])`, [groupId, players])
  return { groupId }
}

export async function renameGroup(db: Db, providerId: string, groupId: string, name: string): Promise<void> {
  await requireGroup(db, providerId, groupId)
  await db.query(`UPDATE student_groups SET name = $2 WHERE id = $1`, [groupId, name])
  await db.query(`UPDATE conversations SET title = $2 WHERE group_id = $1`, [groupId, name])
}

export async function deleteGroup(db: Db, providerId: string, groupId: string): Promise<void> {
  await requireGroup(db, providerId, groupId)
  await db.query(`DELETE FROM student_groups WHERE id = $1`, [groupId])
}

export async function addToGroup(db: Db, providerId: string, groupId: string, playerIds: string[]): Promise<void> {
  await requireGroup(db, providerId, groupId)
  const players = await requireStudents(db, providerId, playerIds)
  await db.query(`INSERT INTO student_group_members (group_id, player_id) SELECT $1, unnest($2::text[]) ON CONFLICT (group_id, player_id) DO UPDATE SET added_at = now()`, [groupId, players])
}

export async function removeFromGroup(db: Db, providerId: string, groupId: string, playerIds: string[]): Promise<void> {
  await requireGroup(db, providerId, groupId)
  await db.query(`DELETE FROM student_group_members WHERE group_id = $1 AND player_id = ANY($2::text[])`, [groupId, playerIds])
}

interface StudentPageFull extends StudentPage {
  rating: string | null
  history: { title: string; rows: { sessionId: string; title: string; whenText: string; came: boolean; text: string }[] }
  groups: { title: string; rows: { key: string; label: string }[] }
  bookFor: { playerId: string }
  removeConfirm: string
}

export async function studentPage(db: Db, providerId: string, playerId: string): Promise<StudentPageFull> {
  const page = await getStudent(db, providerId, playerId)
  const player = (await maybeOne<{ utrSingles: number | null; utrDoubles: number | null; ntrp: number | null; wtn: number | null; utrProfileId: string | null; tier: Tier | null }>(db,
    `SELECT utr_singles AS "utrSingles", utr_doubles AS "utrDoubles", ntrp, wtn, utr_profile_id AS "utrProfileId", tier FROM players WHERE id = $1`, [playerId]))!
  const past = await db.query<{ sessionId: string; title: string; startsAt: Date; endsAt: Date; timezone: string; came: boolean }>(
    `SELECT s.id AS "sessionId", o.title, s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone, b.status = 'attended' AS came
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
     WHERE b.player_id = $1 AND b.provider_id = $2 AND b.status IN ('attended', 'no_show') ORDER BY s.starts_at DESC LIMIT 30`, [playerId, providerId])
  return {
    ...page,
    rating: ratingText(player),
    history: { title: STUDENT_COPY.historyTitle, rows: past.map((r) => ({ sessionId: r.sessionId, title: r.title, whenText: formatSessionRange(r.startsAt, r.endsAt, r.timezone), came: r.came, text: r.came ? STUDENT_COPY.came : STUDENT_COPY.missed })) },
    groups: { title: STUDENT_COPY.groupsTitle, rows: await studentGroups(db, providerId, playerId) },
    bookFor: { playerId },
    removeConfirm: STUDENT_COPY.removeConfirm.replaceAll('{name}', page.playerName),
  }
}
