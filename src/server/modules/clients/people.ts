import { maybeOne, tx, type Db } from '../../db'
import { fail } from '../../errors'
import { businessNow } from '../../business-clock'
import { newId } from '../../ids'
import { formatSessionRange } from '@/lib/time'
import { eventDateRange, REGISTRATION_STATUS_LABELS } from '@/lib/events-format'
import { BOOKING_STATUS_LABELS, notPaidAmount, RATING_SYSTEM_LABELS, ratingValueText, STUDENT_COPY, TIER_LABELS, type Tier } from '@/lib/format'
import { COACH_PHOTO_SQL, playerRatings } from '../users/players'
import { groupThread } from '../messaging/messages'
import { recordGroupFirstJoin, tombstoneGroupRemoval } from '../users/first-join'
import { inviteUrl, listClients, listInvites, type Invite } from './clients'
import { pairBlockState, type PairBlockState } from './blocks'
import type { Actor } from '../users/accounts'
import { onClientList, progressFor, type Progress } from '../progress/progress'

interface Row { title: string; whenText: string; statusText: string | null; sessionId: string | null; eventId: string | null }

interface PersonPage {
  playerId: string
  playerName: string
  junior: boolean
  age: number | null
  contactName: string
  contactUsername: string
  removed: boolean
  family: { playerId: string; name: string; age: number | null; photoUrl: string | null }[]
  photoUrl: string | null
  paid: { notPaidCents: number; text: string }
  rating: string | null
  notes: string | null
  comingUp: { title: string; rows: Row[] }
  history: { title: string; rows: { sessionId: string; title: string; whenText: string; came: boolean; text: string }[] }
  threadTarget: { playerId: string }
  blocked: PairBlockState
  bookFor: { playerId: string } | null
  removeConfirm: string
  progress: Progress | null
}

export type Level = { utrSingles: number | null; utrDoubles: number | null; ntrp: number | null; wtn: number | null; utrProfileId: string | null; tier: Tier | null }

export function ratingText(p: Level): string | null {
  const [first] = playerRatings(p)
  if (first) return `${RATING_SYSTEM_LABELS[first.system]} ${ratingValueText(first.system, first.value)}`
  return p.tier ? TIER_LABELS[p.tier] : null
}


export async function personPage(db: Db, actor: Actor, playerId: string): Promise<PersonPage> {
  const providerId = actor.providerId!
  const person = await maybeOne<Level & { playerName: string; junior: boolean; age: number | null; contactUserId: string; contactName: string; contactUsername: string; removed: boolean; notes: string | null; photoUrl: string | null }>(db,
    `SELECT p.display_name AS "playerName", p.guardian_user_id IS NOT NULL AS junior, ${COACH_PHOTO_SQL('$1', 'p')} AS "photoUrl",
       CASE WHEN p.birth_date IS NOT NULL THEN date_part('year', age(p.birth_date))::int END AS age, u.id AS "contactUserId", u.display_name AS "contactName", u.username AS "contactUsername", p.removed_at IS NOT NULL AS removed, c.notes,
       p.utr_singles AS "utrSingles", p.utr_doubles AS "utrDoubles", p.ntrp, p.wtn, p.utr_profile_id AS "utrProfileId", p.tier
     FROM clients c JOIN players p ON p.id = c.player_id JOIN users u ON u.id = COALESCE(p.guardian_user_id, p.user_id)
     WHERE c.provider_id = $1 AND c.player_id = $2`, [providerId, playerId])
  if (!person) throw fail.notFound('Student')
  const blockedBy = await maybeOne<{ id: string }>(db,
    `SELECT u.id FROM users u WHERE u.id = $1 AND EXISTS (SELECT 1 FROM provider_blocks b WHERE b.provider_id = $2 AND b.user_id = u.id)`,
    [person.contactUserId, providerId])
  if (blockedBy) {
    const past = await db.query<{ sessionId: string; title: string; startsAt: Date; endsAt: Date; timezone: string; came: boolean }>(
      `SELECT s.id AS "sessionId", o.title, s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone, b.status = 'attended' AS came
       FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
       WHERE b.player_id = $1 AND b.provider_id = $2 AND b.status IN ('attended', 'no_show') ORDER BY s.starts_at DESC, s.id DESC LIMIT 30`, [playerId, providerId])
    return {
      playerId, playerName: person.playerName.trim().split(/\s+/)[0] || person.playerName, junior: person.junior, age: null, contactName: '', contactUsername: person.contactUsername, removed: person.removed, notes: null, family: [], photoUrl: null,
      paid: { notPaidCents: 0, text: STUDENT_COPY.allPaid },
      rating: null,
      comingUp: { title: STUDENT_COPY.comingUpTitle, rows: [] },
      history: { title: STUDENT_COPY.historyTitle, rows: past.map((r) => ({ sessionId: r.sessionId, title: r.title, whenText: formatSessionRange(r.startsAt, r.endsAt, r.timezone), came: r.came, text: r.came ? STUDENT_COPY.came : STUDENT_COPY.missed })) },
      threadTarget: { playerId }, blocked: await pairBlockState(db, actor.userId, person.contactUserId), bookFor: null,
      removeConfirm: STUDENT_COPY.removeConfirm.replaceAll('{name}', person.playerName),
      progress: null,
    }
  }
  const lessons = await db.query<{ sessionId: string; title: string; startsAt: Date; endsAt: Date; timezone: string; status: string }>(
    `SELECT s.id AS "sessionId", o.title, s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone, b.status
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
     WHERE b.player_id = $1 AND b.provider_id = $2 AND s.status = 'scheduled' AND s.starts_at > $3::timestamptz
       AND b.status IN ('held','invited','requested','confirmed','waitlisted','offered') ORDER BY s.starts_at, s.id LIMIT 20`, [playerId, providerId, businessNow()])
  const camps = await db.query<{ eventId: string; title: string; startDate: string; endDate: string; status: string }>(
    `SELECT e.id AS "eventId", e.title, r.status,
       (SELECT min(date)::text FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled') AS "startDate",
       (SELECT max(date)::text FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled') AS "endDate"
     FROM event_registrations r JOIN events e ON e.id = r.event_id
     WHERE r.player_id = $1 AND e.creator_provider_id = $2 AND e.status = 'published' AND r.status IN ('held','confirmed','waitlisted','offered')
       AND (SELECT max(d.ends_at) FROM event_days d WHERE d.event_id = e.id) > $3::timestamptz ORDER BY 4, e.id`, [playerId, providerId, businessNow()])
  const past = await db.query<{ sessionId: string; title: string; startsAt: Date; endsAt: Date; timezone: string; came: boolean }>(
    `SELECT s.id AS "sessionId", o.title, s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone, b.status = 'attended' AS came
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
     WHERE b.player_id = $1 AND b.provider_id = $2 AND b.status IN ('attended', 'no_show') ORDER BY s.starts_at DESC, s.id DESC LIMIT 30`, [playerId, providerId])
  const family = await db.query<{ playerId: string; name: string; age: number | null; photoUrl: string | null }>(
    `SELECT p.id AS "playerId", p.display_name AS name, CASE WHEN p.birth_date IS NOT NULL THEN date_part('year', age(p.birth_date))::int END AS age,
       ${COACH_PHOTO_SQL('$1', 'p')} AS "photoUrl"
     FROM clients c JOIN players p ON p.id = c.player_id
     WHERE c.provider_id = $1 AND COALESCE(p.guardian_user_id, p.user_id) = (SELECT COALESCE(guardian_user_id, user_id) FROM players WHERE id = $2)
       AND (p.removed_at IS NULL OR p.id = $2)
     ORDER BY p.guardian_user_id IS NOT NULL, p.display_name, p.id`, [providerId, playerId])
  const active = await onClientList(db, providerId, playerId)
  const [owed] = await listClients(db, providerId, { playerId, includeArchived: true })
  const notPaidCents = owed?.owedCents ?? 0
  return {
    playerId, playerName: person.playerName, junior: person.junior, age: person.age, contactName: person.contactName, contactUsername: person.contactUsername, removed: person.removed, notes: person.notes, family: family.map((f) => ({ ...f, photoUrl: active ? f.photoUrl : null })), photoUrl: active ? person.photoUrl : null,
    paid: { notPaidCents, text: notPaidCents > 0 ? notPaidAmount(notPaidCents) : STUDENT_COPY.allPaid },
    rating: ratingText(person),
    comingUp: {
      title: STUDENT_COPY.comingUpTitle,
      rows: [
        ...lessons.map((l) => ({ title: l.title, whenText: formatSessionRange(l.startsAt, l.endsAt, l.timezone), statusText: BOOKING_STATUS_LABELS[l.status] ?? null, sessionId: l.sessionId, eventId: null })),
        ...camps.map((c) => ({ title: c.title, whenText: eventDateRange(c.startDate, c.endDate), statusText: REGISTRATION_STATUS_LABELS[c.status] ?? null, sessionId: null, eventId: c.eventId })),
      ],
    },
    history: { title: STUDENT_COPY.historyTitle, rows: past.map((r) => ({ sessionId: r.sessionId, title: r.title, whenText: formatSessionRange(r.startsAt, r.endsAt, r.timezone), came: r.came, text: r.came ? STUDENT_COPY.came : STUDENT_COPY.missed })) },
    threadTarget: { playerId }, blocked: await pairBlockState(db, actor.userId, person.contactUserId), bookFor: person.removed ? null : { playerId },
    removeConfirm: STUDENT_COPY.removeConfirm.replaceAll('{name}', person.playerName),
    progress: active ? await progressFor(db, playerId, true) : null,
  }
}

export async function invitePage(db: Db, providerId: string): Promise<{ inviteUrl: string; pending: Invite[] }> {
  const provider = (await maybeOne<{ slug: string; code: string }>(db, `SELECT slug, invite_code AS code FROM providers WHERE id = $1`, [providerId]))!
  return { inviteUrl: inviteUrl(provider.slug, provider.code), pending: await listInvites(db, providerId) }
}

async function requireStudents(db: Db, providerId: string, playerIds: string[]): Promise<string[]> {
  const unique = [...new Set(playerIds)]
  const rows = await db.query<{ id: string }>(`SELECT c.player_id AS id FROM clients c JOIN players p ON p.id = c.player_id WHERE c.provider_id = $1 AND c.status = 'active' AND p.removed_at IS NULL AND c.player_id = ANY($2::text[])`, [providerId, unique])
  if (rows.length !== unique.length) throw fail.notFound('Student')
  return unique
}

async function requireGroup(db: Db, providerId: string, groupId: string): Promise<void> {
  if (!(await maybeOne(db, `SELECT 1 FROM student_groups WHERE id = $1 AND provider_id = $2`, [groupId, providerId]))) throw fail.notFound('Group')
}

export async function createGroup(db: Db, providerId: string, name: string, playerIds: string[]): Promise<{ groupId: string; threadId: string }> {
  const players = await requireStudents(db, providerId, playerIds)
  const groupId = newId('grp')
  await tx(async (t) => {
    await t.query(`INSERT INTO student_groups (id, provider_id, name) VALUES ($1, $2, $3)`, [groupId, providerId, name])
    await t.query(`INSERT INTO student_group_members (group_id, player_id) SELECT $1, unnest($2::text[])`, [groupId, players])
    await recordGroupFirstJoin(t, groupId, players)
  })
  return { groupId, threadId: await groupThread(db, providerId, groupId) }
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
  await tx(async (t) => {
    await t.query(`INSERT INTO student_group_members (group_id, player_id) SELECT $1, unnest($2::text[]) ON CONFLICT (group_id, player_id) DO UPDATE SET added_at = now()`, [groupId, players])
    await recordGroupFirstJoin(t, groupId, players)
  })
}

export async function removeFromGroup(db: Db, providerId: string, groupId: string, playerIds: string[]): Promise<void> {
  await requireGroup(db, providerId, groupId)
  await tx(async (t) => {
    await tombstoneGroupRemoval(t, groupId, playerIds)
    await t.query(`DELETE FROM student_group_members WHERE group_id = $1 AND player_id = ANY($2::text[])`, [groupId, playerIds])
  })
}
