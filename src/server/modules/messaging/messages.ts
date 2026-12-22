import { logger } from '@/lib/logger'
import { inTransaction, maybeOne, tx, type Db } from '../../db'
import { fail, AppError } from '../../errors'
import { businessNow } from '../../business-clock'
import { newId } from '../../ids'
import { enqueue } from '../notifications/outbox'
import type { Actor } from '../users/accounts'
import { eitherBlocked, isBlocked } from '../clients/blocks'
import { adultVisibleUsers, canSee } from '../discovery/players'
import { isConnected, notConnected } from '../connections/connections'
import { CHAT_UPDATE_ACTIONS, CHAT_UPDATE_SECOND_ACTIONS, CONNECT_COPY, MESSAGE_COPY, type ChatUpdateKind } from '@/lib/format'
import { assignAliases } from './aliases'
import { personSpans, type PersonSpan } from './person-spans'
import { reportV3Enabled } from '../app/commands'
import { memberRef } from './adult-group-ref'
import { groupSubtitles, groupThreadPresentation, type EventDateSpan } from './subtitles'
import { mentionSpansFor, type MentionSpan } from './mention-labels'
import { checkMentionSpans, mentionableUsers, mentionRef, invalidMention, resolveMentionRefs } from './mentions'
import { UPDATE_VISIBLE_SQL } from './visibility'
import { OPEN_SQL, OPEN_STATUSES } from '../bookings/status'
import { REG_OPEN_SQL } from '../events/events'
import { regDaysSql } from '../events/coverage'
import { inviteTargets } from '../clients/invite-targets'
import { PHOTO_USER_OK } from '../users/photo-policy'
import { ARRIVAL_ELIGIBLE_SQL, MUTED_SQL, MUTE_CHOICE_SQL, MUTE_INTERVALS, MUTE_UNTIL_SQL, NOTIFY_TIER_SQL, plainSendPushes, type MuteChoice, type MuteFor, type NotifyTier } from './notify-tier'

export type ThreadKind = 'direct' | 'offering' | 'event' | 'group' | 'pair' | 'adult_group'
const assertNever = (value: never): never => {
  throw new Error(`Unhandled conversation kind: ${String(value)}`)
}
export const oneToOne = (kind: ThreadKind) => kind === 'direct' || kind === 'pair'
export type ChatMode = 'chat' | 'announcement'

export interface Thread {
  id: string
  kind: ThreadKind
  title: string
  username: string | null
  photoUrl: string | null
  subtitle: string | null
  providerId: string | null
  mode: ChatMode | null
  muted: boolean
  notifyTier: NotifyTier | 'mute'
  muteUntil: Date | null
  muteChoice: MuteChoice
  past: boolean
  lastMessageAt: Date | null
  eventDates?: EventDateSpan
  lastMessage: string | null
  lastMessageMine: boolean
  // Build 82 (C#7): @member spans for the preview message, viewer-aware
  // (same labels/visibility as read). Absent when the preview has no
  // mentions — old clients ignore the key.
  mentionSpans?: MentionSpan[]
  photoTiles: ThreadPhotoTile[]
  unread: number
  // Build 72 (4): open action in this thread for the viewer (orange dot).
  // Read-independent: stays true while the action is open even after reading,
  // clears when answered (status flips make the EXISTS go empty).
  needsAction: boolean
  swipeLeft: 'delete' | 'mute' | 'unmute'
  canBlock: boolean
  iBlocked: boolean
  offeringId: string | null
  eventId: string | null
  // Build 80: per-date series chat when set (whole-series groups carry null).
  sessionId: string | null
  sessionStartsAt: Date | null
  sessionEndsAt: Date | null
  sessionTimezone: string | null
  optionId: string | null
  nextOccurrenceSessionId: string | null
  viewerBookingId: string | null
  viewerRegistrationId: string | null
  dates: ThreadDate[]
  pins: ThreadPin[]
  pinned: boolean
}

export interface ThreadDate { date: string; startsAt: string | null; endsAt: string | null; timezone: string; preview: string | null; sessionId: string | null; dayId: string | null; threadId: string | null }
export interface ThreadPin { id: string; messageId: string | null; originAt: Date }

export interface ThreadPhotoTile { photoUrl: string | null }

export const THREAD_TILE_CAP = 4

export interface MessageLocation { lat: number; lng: number; label: string | null }
export interface MessageContact { playerId: string | null; providerId: string | null; name: string; slug: string | null; username: string | null; viewHref: string | null }
export interface Message { id: string; sentVia: string | null; mentionsMe: boolean; mentionSpans?: MentionSpan[]; personSpans?: PersonSpan[]; isAnnouncement?: true; kind: 'text' | 'system' | 'location' | 'contact'; body: string; createdAt: Date; mine: boolean; fromCoach: boolean; senderName: string; senderUsername: string | null; senderPhotoUrl: string | null; system: { kind: 'booked' | 'joined' } | null; update: { kind: ChatUpdateKind; title: string; action: { label: string; path: string | null } | null; secondAction: { label: string; path: string | null } | null; bookingId: string | null; registrationId: string | null; paymentId: string | null; inviteKind: InviteKind | null } | null; location: MessageLocation | null; contact: MessageContact | null; senderShownAs: ShownAs | null; senderProfile: ProfileTarget | null }

interface Person { playerId: string; name: string }

export interface ThreadPeerChild { id: string; name: string; invitable: boolean }

export interface ThreadPeer { label: string; photoUrl: string | null; shownAs: 'real'; profile: ProfileTarget | null; children?: ThreadPeerChild[] }

export interface ThreadView {
  id: string
  kind: ThreadKind
  title: string
  username: string | null
  subtitle: string | null
  mode: ChatMode | null
  muted: boolean
  notifyTier: NotifyTier | 'mute'
  muteUntil: Date | null
  muteChoice: MuteChoice
  blocked: boolean
  coach: boolean
  past: boolean
  // Build 72 (4): same open-action signal as the threads-list row, so the
  // collapsed-run dot reads it from the read response too.
  needsAction: boolean
  cantSend: string | null
  replyPrivately: { providerId: string; connected: boolean; coach: string } | null
  admin?: boolean
  people: Person[]
  bookThemIn: { players: Person[] } | null
  canBlock: boolean
  iBlocked: boolean
  pairBlocked?: boolean
  canReportGroup: boolean
  peer: ThreadPeer | null
  offeringId: string | null
  eventId: string | null
  optionId: string | null
  nextOccurrenceSessionId: string | null
  viewerBookingId: string | null
  viewerRegistrationId: string | null
  dates: ThreadDate[]
  pins: ThreadPin[]
  pinned: boolean
}

export interface Convo {
  id: string
  kind: ThreadKind
  providerId: string | null
  providerUserId: string | null
  coachName: string | null
  title: string
  directUserId: string | null
  pairUsers: [string, string] | null
  offeringId: string | null
  eventId: string | null
  groupId: string | null
  sessionId: string | null
  ownerUserId: string | null
  archivedAt: Date | null
  mode: ChatMode | null
}

const IN_GROUP = `(b.status IN ('confirmed','attended') OR (b.status = 'cancelled' AND s.status = 'cancelled'))`
const OPEN_REG = `(r.status = 'confirmed' OR (r.status = 'cancelled' AND e.status = 'cancelled'))`
const ACTIVE = (player: string, provider: string) => `EXISTS (SELECT 1 FROM clients cl WHERE cl.player_id = ${player} AND cl.provider_id = ${provider} AND cl.status = 'active')`
const UPCOMING_BOOKING = (now: string) => `b.status IN ('confirmed','invited','requested','held','offered') AND s.status = 'scheduled' AND s.starts_at > ${now}`
const UPCOMING_REG = (now: string) => `r.status IN ('held','confirmed','waitlisted','offered') AND e.status = 'published' AND (SELECT max(d.ends_at) FROM event_days d WHERE d.event_id = e.id) > ${now}`
export const NOT_BLOCKED = `NOT EXISTS (SELECT 1 FROM provider_blocks bl JOIN conversations cb ON cb.provider_id = bl.provider_id WHERE cb.id = $1 AND bl.user_id = q.u)`
const GROUP_OFFERING = (o: string) => `${o}.kind IN ('group', 'semi_private')`
export const PAST_SQL = (now: string = 'now()') => `CASE c.kind
    WHEN 'offering' THEN CASE WHEN c.session_id IS NOT NULL
      THEN COALESCE((SELECT s.status <> 'scheduled' OR s.ends_at < ${now} FROM sessions s WHERE s.id = c.session_id), true)
      ELSE NOT EXISTS (SELECT 1 FROM sessions s WHERE s.offering_id = c.offering_id AND s.status = 'scheduled' AND s.ends_at > ${now}) END
    WHEN 'event' THEN (SELECT e.status IN ('cancelled', 'completed') OR COALESCE((SELECT max(d.ends_at) FROM event_days d WHERE d.event_id = e.id) < ${now}, false) FROM events e WHERE e.id = c.event_id)
    ELSE false END`
// Build 80: Delete-for-me covers active group threads too. A hidden thread
// stays hidden for that member until a new message they can see arrives in
// that same thread — becoming active/past again never unhides it.
const SHOWN_SQL = () => `(cm.hidden_at IS NULL
  OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.created_at > cm.hidden_at AND ${UPDATE_VISIBLE_SQL('m', 'cm.user_id', 'c', 'pr')}))`
export const HOST_SQL = (user: string) => `COALESCE(${user} = pr.user_id OR (c.kind = 'event' AND EXISTS (SELECT 1 FROM event_hosts h WHERE h.event_id = c.event_id AND h.user_id = ${user} AND h.status = 'accepted')), false)`

export function qualifyingSql(kind: ThreadKind, childSourcesOnly = false, now: string = 'now()'): string | null {
  if (kind === 'offering') {
    return `SELECT b.booked_by_user_id AS u, max(b.created_at) AS since FROM conversations c
      JOIN bookings b ON b.offering_id = c.offering_id AND (c.session_id IS NULL OR b.session_id = c.session_id) JOIN sessions s ON s.id = b.session_id${childSourcesOnly ? ' JOIN players cp ON cp.id = b.player_id' : ''}
      WHERE c.id = $1 AND ${IN_GROUP} AND (${ACTIVE('b.player_id', 'c.provider_id')} OR ${UPCOMING_BOOKING(now)})${childSourcesOnly ? ' AND cp.guardian_user_id = b.booked_by_user_id' : ''} GROUP BY 1`
  }
  if (kind === 'event') {
    const hosts = childSourcesOnly ? '' : `SELECT h.user_id AS u, '-infinity'::timestamptz AS since FROM conversations c JOIN event_hosts h ON h.event_id = c.event_id
      WHERE c.id = $1 AND h.status = 'accepted' AND h.user_id IS NOT NULL
      UNION ALL
      `
    return `${hosts}SELECT r.booked_by_user_id${childSourcesOnly ? ' AS u' : ''}, max(r.created_at)${childSourcesOnly ? ' AS since' : ''} FROM conversations c JOIN event_registrations r ON r.event_id = c.event_id JOIN events e ON e.id = r.event_id${childSourcesOnly ? ' JOIN players cp ON cp.id = r.player_id' : ''}
      WHERE c.id = $1 AND ${OPEN_REG} AND (${ACTIVE('r.player_id', 'e.creator_provider_id')} OR ${UPCOMING_REG(now)} OR e.status = 'cancelled')${childSourcesOnly ? ' AND cp.guardian_user_id = r.booked_by_user_id' : ''} GROUP BY 1`
  }
  if (kind === 'group') {
    return `SELECT COALESCE(p.user_id, p.guardian_user_id) AS u, max(gm.added_at) AS since FROM conversations c
      JOIN student_group_members gm ON gm.group_id = c.group_id JOIN players p ON p.id = gm.player_id
      WHERE c.id = $1${childSourcesOnly ? ' AND p.guardian_user_id IS NOT NULL' : ''} AND (${ACTIVE('p.id', 'c.provider_id')} OR EXISTS (SELECT 1 FROM bookings b JOIN sessions s ON s.id = b.session_id
        WHERE b.player_id = p.id AND b.provider_id = c.provider_id AND ${UPCOMING_BOOKING(now)})) GROUP BY 1`
  }
  if (kind === 'direct' || kind === 'pair' || kind === 'adult_group') return null
  return assertNever(kind)
}

export async function syncMemberRows(db: Db, conversationId: string, kind: ThreadKind): Promise<void> {
  const sql = qualifyingSql(kind, false, '$2')
  if (!sql) return
  const q = `SELECT pr.user_id AS u, '-infinity'::timestamptz AS since FROM conversations c JOIN providers pr ON pr.id = c.provider_id WHERE c.id = $1
    UNION ALL ${sql}`
  await db.query(
    `UPDATE conversation_members SET left_at = now(), left_by_sync = true WHERE conversation_id = $1 AND left_at IS NULL
       AND user_id NOT IN (SELECT u FROM (${q}) q WHERE u IS NOT NULL AND ${NOT_BLOCKED})`, [conversationId, businessNow()])
  const childSql = qualifyingSql(kind, true, '$2')
  const decided = `COALESCE((SELECT d.show_name FROM chat_first_join d JOIN users du ON du.id = d.user_id JOIN conversations dc ON dc.id = $1
      WHERE d.user_id = fm.u AND d.kind = dc.kind AND d.source_id = COALESCE(dc.offering_id, dc.event_id, dc.group_id)
        AND du.adult_confirmed_at IS NOT NULL AND du.onboarded_at IS NOT NULL AND du.deleted_at IS NULL AND fm.first_since > '-infinity'::timestamptz
        ${childSql ? `AND NOT EXISTS (SELECT 1 FROM (${childSql}) cq WHERE cq.u = fm.u)` : ''}), false)`
  await db.query(
    `INSERT INTO conversation_members (conversation_id, user_id, show_name)
     SELECT $1, fm.u, ${decided} FROM (SELECT q.u, min(q.since) AS first_since FROM (${q}) q WHERE q.u IS NOT NULL AND ${NOT_BLOCKED} GROUP BY q.u) fm
     ON CONFLICT DO NOTHING`, [conversationId, businessNow()])
  await db.query(
    `UPDATE conversation_members m SET left_at = NULL, left_by_sync = false FROM (SELECT u, max(since) AS since FROM (${q}) q WHERE ${NOT_BLOCKED} GROUP BY u) q
     WHERE m.conversation_id = $1 AND m.user_id = q.u AND m.left_at IS NOT NULL AND (m.left_by_sync OR q.since > m.left_at)`, [conversationId, businessNow()])
}

export async function syncMembers(db: Db, conversationId: string, kind: ThreadKind): Promise<void> {
  if (!qualifyingSql(kind)) return
  if (inTransaction(db)) throw new Error('syncMembers assigns aliases on its own connection and takes only the pool; inside a transaction use syncMemberRows')
  await syncMemberRows(db, conversationId, kind)
  await assignAliases(conversationId)
}

const CONVO_SQL = `SELECT c.id, c.kind, c.provider_id AS "providerId", pr.user_id AS "providerUserId", pu.display_name AS "coachName", c.title,
    c.direct_user_id AS "directUserId", c.offering_id AS "offeringId", c.event_id AS "eventId", c.group_id AS "groupId", c.session_id AS "sessionId", c.owner_user_id AS "ownerUserId", c.archived_at AS "archivedAt", c.mode,
    c.pair_user_a AS "pairA", c.pair_user_b AS "pairB"
  FROM conversations c LEFT JOIN providers pr ON pr.id = c.provider_id LEFT JOIN users pu ON pu.id = pr.user_id`

export async function loadConvo(db: Db, conversationId: string): Promise<Convo | null> {
  const row = await maybeOne<Omit<Convo, 'pairUsers'> & { pairA: string | null; pairB: string | null }>(db, `${CONVO_SQL} WHERE c.id = $1`, [conversationId])
  if (!row) return null
  const { pairA, pairB, ...convo } = row
  return { ...convo, pairUsers: pairA && pairB ? [pairA, pairB] : null }
}

const otherOf = (convo: Convo, userId: string) => convo.pairUsers!.find((u) => u !== userId)!

async function nameOf(db: Db, userId: string): Promise<string> {
  return (await maybeOne<{ name: string }>(db, `SELECT display_name AS name FROM users WHERE id = $1`, [userId]))?.name ?? ''
}

type MemberView = Convo & { muted: boolean; notifyTier: NotifyTier | 'mute'; muteUntil: Date | null; muteChoice: MuteChoice }

export const requireMember = (db: Db, actor: Actor, conversationId: string): Promise<MemberView> => memberAfterSync(syncMembers, db, actor, conversationId)

export const requireMemberRows = (db: Db, actor: Actor, conversationId: string): Promise<MemberView> => memberAfterSync(syncMemberRows, db, actor, conversationId)

async function memberAfterSync(sync: typeof syncMembers, db: Db, actor: Actor, conversationId: string): Promise<MemberView> {
  const convo = await loadConvo(db, conversationId)
  if (!convo || (convo.archivedAt && !(convo.kind === 'offering' && convo.sessionId))) throw fail.notFound('Conversation')
  await sync(db, convo.id, convo.kind)
  const member = await maybeOne<{ muted: boolean; notifyTier: NotifyTier | 'mute'; muteUntil: Date | null; muteChoice: MuteChoice }>(db,
    `SELECT ${MUTED_SQL('cm')} AS muted, ${NOTIFY_TIER_SQL('cm')} AS "notifyTier", ${MUTE_UNTIL_SQL('cm')} AS "muteUntil", ${MUTE_CHOICE_SQL('cm')} AS "muteChoice"
     FROM conversation_members cm WHERE cm.conversation_id = $1 AND cm.user_id = $2 AND cm.left_at IS NULL`, [conversationId, actor.userId])
  if (!member) throw fail.notFound('Conversation')
  return { ...convo, muted: member.muted, notifyTier: member.notifyTier, muteUntil: member.muteUntil, muteChoice: member.muteChoice }
}

export type GroupReportAccess = 'ok' | 'not_found' | 'not_group' | 'group_admin'

export function memberCurrentSql(kind: ThreadKind, now: string = 'now()'): string {
  const active = `EXISTS (SELECT 1 FROM conversation_members cm WHERE cm.conversation_id = $1 AND cm.user_id = $2 AND cm.left_at IS NULL)`
  const sql = qualifyingSql(kind, false, now)
  if (!sql) return active
  const q = `SELECT pr.user_id AS u, '-infinity'::timestamptz AS since FROM conversations c JOIN providers pr ON pr.id = c.provider_id WHERE c.id = $1
    UNION ALL ${sql}`
  return `${active} AND EXISTS (SELECT 1 FROM (${q}) q WHERE q.u = $2 AND ${NOT_BLOCKED})`
}

export async function groupReportAccess(db: Db, actor: Actor, convo: Convo | null): Promise<GroupReportAccess> {
  if (!convo || convo.archivedAt) return 'not_found'
  const mcsql = memberCurrentSql(convo.kind, '$3')
  const row = await maybeOne<{ ok: boolean }>(db, `SELECT ${mcsql} AS ok`,
    mcsql.includes('$3') ? [convo.id, actor.userId, businessNow()] : [convo.id, actor.userId])
  if (!row?.ok) return 'not_found'
  if (oneToOne(convo.kind)) return 'not_group'
  if ((await isHost(db, convo, actor.userId)) || (convo.kind === 'adult_group' && convo.ownerUserId === actor.userId)) return 'group_admin'
  return 'ok'
}

export async function isHost(db: Db, convo: Convo, userId: string): Promise<boolean> {
  if (userId === convo.providerUserId) return true
  if (convo.kind !== 'event') return false
  return Boolean(await maybeOne(db, `SELECT 1 FROM event_hosts WHERE event_id = $1 AND user_id = $2 AND status = 'accepted'`, [convo.eventId, userId]))
}

interface Standing { clientRows: number; activeRows: number; upcoming: boolean }

async function standing(db: Db, providerId: string, userId: string): Promise<Standing> {
  return (await maybeOne<Standing>(db,
    `SELECT count(*)::int AS "clientRows", count(*) FILTER (WHERE c.status = 'active')::int AS "activeRows",
       EXISTS (SELECT 1 FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.provider_id = $1 AND b.booked_by_user_id = $2 AND ${UPCOMING_BOOKING('$3')})
       OR EXISTS (SELECT 1 FROM event_registrations r JOIN events e ON e.id = r.event_id
         WHERE e.creator_provider_id = $1 AND r.booked_by_user_id = $2 AND ${UPCOMING_REG('$3')}) AS upcoming
     FROM clients c JOIN players p ON p.id = c.player_id
     WHERE c.provider_id = $1 AND (p.user_id = $2 OR p.guardian_user_id = $2)`, [providerId, userId, businessNow()]))!
}

const removed = (s: Standing) => !s.upcoming && s.clientRows > 0 && s.activeRows === 0

async function removedName(db: Db, providerId: string, userId: string): Promise<string> {
  const row = await maybeOne<{ name: string }>(db,
    `SELECT COALESCE((SELECT p.display_name FROM clients c JOIN players p ON p.id = c.player_id
        WHERE c.provider_id = $1 AND (p.user_id = $2 OR p.guardian_user_id = $2) ORDER BY p.display_name LIMIT 1),
       (SELECT display_name FROM users WHERE id = $2)) AS name`, [providerId, userId])
  return row?.name ?? ''
}

interface BlockState { other: string; mine: boolean; theirs: boolean; coachBlocked: boolean }

async function blockState(db: Db, convo: Convo, userId: string): Promise<BlockState> {
  const other = convo.kind === 'pair' ? otherOf(convo, userId) : userId === convo.providerUserId ? convo.directUserId! : convo.providerUserId!
  const r = (await maybeOne<{ mine: boolean; theirs: boolean }>(db,
    `SELECT EXISTS (SELECT 1 FROM user_blocks WHERE blocker_user_id = $1 AND blocked_user_id = $2) AS mine,
       EXISTS (SELECT 1 FROM user_blocks WHERE blocker_user_id = $2 AND blocked_user_id = $1) AS theirs`, [userId, other]))!
  const coachBlocked = convo.kind === 'direct' && await isBlocked(db, convo.providerId!, convo.directUserId!)
  const coachSide = userId === convo.providerUserId
  const crossPair = convo.kind === 'pair' && !r.mine && !r.theirs && await eitherBlocked(db, userId, other)
  return { other, mine: r.mine || (coachSide && coachBlocked), theirs: r.theirs || (!coachSide && coachBlocked) || crossPair, coachBlocked }
}

interface GroupSendBlock { message: string; reason: 'blocked_pair' | 'announcement' }

async function groupSendBlock(db: Db, actor: Actor, convo: Convo): Promise<GroupSendBlock | null> {
  const coachName = convo.coachName!
  if (actor.userId !== convo.providerUserId && await isBlocked(db, convo.providerId!, actor.userId)) return { message: MESSAGE_COPY.cantMessage.replace('{name}', coachName), reason: 'blocked_pair' }
  if (convo.mode === 'announcement' && !(await isHost(db, convo, actor.userId))) return { message: MESSAGE_COPY.announcement.replace('{coach}', coachName), reason: 'announcement' }
  return null
}

async function sendBlocker(db: Db, actor: Actor, convo: Convo): Promise<string | null> {
  if (convo.archivedAt) return MESSAGE_COPY.archivedChat
  if (convo.kind === 'pair') {
    const b = await blockState(db, convo, actor.userId)
    const name = await nameOf(db, b.other)
    if (b.mine) return MESSAGE_COPY.youBlocked.replace('{name}', name)
    if (b.theirs) return MESSAGE_COPY.cantMessage.replace('{name}', name)
    return await isConnected(db, actor.userId, b.other) ? null : CONNECT_COPY.notConnected.replace('{name}', name)
  }
  if (convo.kind === 'adult_group') {
    if (convo.mode === 'announcement' && actor.userId !== convo.ownerUserId) return 'Only the group admin can post in this group right now.'
    return null
  }
  const providerId = convo.providerId!
  const coachName = convo.coachName!
  if (convo.kind !== 'direct') return (await groupSendBlock(db, actor, convo))?.message ?? null
  const familyUserId = convo.directUserId!
  const coachSide = actor.userId === convo.providerUserId
  const b = await blockState(db, convo, actor.userId)
  if (b.mine) return MESSAGE_COPY.youBlocked.replace('{name}', coachSide ? await nameOf(db, familyUserId) : coachName)
  if (b.theirs) return MESSAGE_COPY.cantMessage.replace('{name}', coachSide ? await nameOf(db, familyUserId) : coachName)
  const s = await standing(db, providerId, familyUserId)
  if (removed(s)) {
    return coachSide ? MESSAGE_COPY.removedByCoach.replace('{name}', await removedName(db, providerId, familyUserId))
      : MESSAGE_COPY.removedStudent.replace('{coach}', coachName)
  }
  if (await isConnected(db, convo.providerUserId!, familyUserId)) return null
  return CONNECT_COPY.notConnected.replace('{name}', coachSide ? await nameOf(db, familyUserId) : coachName)
}


async function ensureGroupThreads(db: Db, userId: string): Promise<void> {
  const missing = await db.query<{ offeringId: string | null; eventId: string | null }>(
    `SELECT o.id AS "offeringId", NULL AS "eventId" FROM offerings o JOIN providers pr ON pr.id = o.provider_id
     WHERE ${GROUP_OFFERING('o')} AND NOT EXISTS (SELECT 1 FROM conversations c WHERE c.offering_id = o.id)
       AND EXISTS (SELECT 1 FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = o.id AND ${IN_GROUP}
         AND (b.booked_by_user_id = $1 OR pr.user_id = $1))
     UNION ALL
     SELECT NULL, e.id FROM events e JOIN providers pr ON pr.id = e.creator_provider_id
     WHERE e.status <> 'draft' AND NOT EXISTS (SELECT 1 FROM conversations c WHERE c.event_id = e.id AND c.kind = 'event')
       AND EXISTS (SELECT 1 FROM event_registrations r WHERE r.event_id = e.id AND ${OPEN_REG}
         AND (r.booked_by_user_id = $1 OR pr.user_id = $1))`, [userId])
  for (const m of missing) {
    if (m.offeringId) {
      const o = (await maybeOne<{ providerId: string }>(db, `SELECT provider_id AS "providerId" FROM offerings WHERE id = $1`, [m.offeringId]))!
      await offeringThread(db, o.providerId, m.offeringId)
    } else await eventThread(db, m.eventId!)
  }
}

async function groupPhotoTiles(db: Db, viewerUserId: string, rows: { id: string; viewerHost: boolean }[]): Promise<Map<string, ThreadPhotoTile[]>> {
  const out = new Map<string, ThreadPhotoTile[]>()
  if (!rows.length) return out
  const hostOf = new Map(rows.map((r) => [r.id, r.viewerHost]))
  const members = await db.query<{ conversationId: string; host: boolean; showName: boolean; photoUrl: string | null }>(
    `SELECT m.conversation_id AS "conversationId", ${HOST_SQL('u.id')} AS host, m.show_name AS "showName", u.avatar_url AS "photoUrl"
     FROM conversation_members m JOIN users u ON u.id = m.user_id AND u.deleted_at IS NULL
       JOIN conversations c ON c.id = m.conversation_id LEFT JOIN providers pr ON pr.id = c.provider_id
     WHERE m.conversation_id = ANY($1::text[]) AND m.left_at IS NULL AND m.user_id <> $2
       AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE (b.blocker_user_id = $2 AND b.blocked_user_id = u.id) OR (b.blocker_user_id = u.id AND b.blocked_user_id = $2))
       AND NOT EXISTS (SELECT 1 FROM provider_blocks vb WHERE vb.provider_id = c.provider_id AND vb.user_id = u.id)
     ORDER BY m.conversation_id, ${HOST_SQL('u.id')} DESC, CASE WHEN c.kind = 'adult_group' THEN md5($2 || m.conversation_id || u.id) END, m.joined_at, u.id`, [rows.map((r) => r.id), viewerUserId])
  for (const m of members) {
    const tiles = out.get(m.conversationId) ?? []
    if (tiles.length >= THREAD_TILE_CAP) continue
    tiles.push({ photoUrl: memberPhoto(hostOf.get(m.conversationId) ?? false, { mine: false, host: m.host, showName: m.showName, alias: null, name: '', photoUrl: m.photoUrl }) })
    out.set(m.conversationId, tiles)
  }
  return out
}

async function hiddenPeers(db: Db, viewerUserId: string, peerIds: string[]): Promise<Set<string>> {
  if (!peerIds.length) return new Set()
  const rows = await db.query<{ id: string }>(
    `SELECT u.id FROM users u WHERE u.id = ANY($1::text[]) AND (u.deleted_at IS NOT NULL
       OR EXISTS (SELECT 1 FROM user_blocks b WHERE (b.blocker_user_id = $2 AND b.blocked_user_id = u.id) OR (b.blocker_user_id = u.id AND b.blocked_user_id = $2)))`, [peerIds, viewerUserId])
  return new Set(rows.map((r) => r.id))
}

export async function listThreads(db: Db, actor: Actor, at?: Date | null, opts?: { includeArchived?: boolean }): Promise<Thread[]> {
  await ensureGroupThreads(db, actor.userId)
  const synced = await db.query<{ id: string; kind: ThreadKind }>(
    `SELECT DISTINCT c.id, c.kind FROM conversations c JOIN providers pr ON pr.id = c.provider_id WHERE
       (c.kind = 'offering' AND (pr.user_id = $1 OR EXISTS (SELECT 1 FROM bookings b WHERE b.offering_id = c.offering_id AND b.booked_by_user_id = $1)))
       OR (c.kind = 'event' AND (EXISTS (SELECT 1 FROM event_hosts h WHERE h.event_id = c.event_id AND h.user_id = $1 AND h.status = 'accepted')
         OR EXISTS (SELECT 1 FROM event_registrations r WHERE r.event_id = c.event_id AND r.booked_by_user_id = $1)))
       OR (c.kind = 'group' AND (pr.user_id = $1 OR EXISTS (SELECT 1 FROM student_group_members gm JOIN players p ON p.id = gm.player_id
         WHERE gm.group_id = c.group_id AND (p.user_id = $1 OR p.guardian_user_id = $1))))`, [actor.userId])
  for (const t of synced) await syncMembers(db, t.id, t.kind)
  const rows = await db.query<Omit<Thread, 'title' | 'username' | 'photoUrl' | 'subtitle' | 'swipeLeft' | 'photoTiles' | 'mentionSpans'> & { viewerHost: boolean; lastMessageId: string | null; lastMessageKind: string | null; peerId: string | null; title: string; providerUserId: string | null; coachName: string | null; directName: string | null; otherName: string | null;
    coachUsername: string | null; directUsername: string | null; otherUsername: string | null; coachPhoto: string | null; directPhoto: string | null; otherPhoto: string | null; directUserId: string | null; pairUserA: string | null; pairUserB: string | null; pinnedAt: Date | null }>(
    `SELECT c.id, c.kind, c.provider_id AS "providerId", c.title, c.mode, c.offering_id AS "offeringId", c.event_id AS "eventId", c.session_id AS "sessionId", c.direct_user_id AS "directUserId", c.pair_user_a AS "pairUserA", c.pair_user_b AS "pairUserB",
       ss.starts_at AS "sessionStartsAt", ss.ends_at AS "sessionEndsAt", so.timezone AS "sessionTimezone",
       lm.at AS "lastMessageAt", lm.text AS "lastMessage", COALESCE(lm.mine, false) AS "lastMessageMine", lm."lastMessageId" AS "lastMessageId", lm."lastMessageKind" AS "lastMessageKind", ${HOST_SQL('cm.user_id')} AS "viewerHost",
       CASE c.kind WHEN 'pair' THEN ou.id WHEN 'direct' THEN CASE WHEN $1 = pr.user_id THEN du.id ELSE pu.id END END AS "peerId",
       pu.display_name AS "coachName", du.display_name AS "directName", pr.user_id AS "providerUserId", ou.display_name AS "otherName",
       pu.username AS "coachUsername", du.username AS "directUsername", ou.username AS "otherUsername",
       pu.avatar_url AS "coachPhoto", du.avatar_url AS "directPhoto", ou.avatar_url AS "otherPhoto",
       ${MUTED_SQL('cm')} AS muted, cm.pinned_at AS "pinnedAt", ${NOTIFY_TIER_SQL('cm')} AS "notifyTier", ${MUTE_UNTIL_SQL('cm')} AS "muteUntil", ${MUTE_CHOICE_SQL('cm')} AS "muteChoice", ${at === undefined ? PAST_SQL() : PAST_SQL(`COALESCE($2::timestamptz, now())`)} AS past,
       GREATEST((SELECT count(*) FROM messages m WHERE m.conversation_id = c.id AND ((m.kind = 'text' AND m.sender_user_id <> $1) OR (m.kind = 'update' AND ${UPDATE_VISIBLE_SQL('m', 'cm.user_id', 'c', 'pr')}))
          AND ${ARRIVAL_ELIGIBLE_SQL('m', 'cm')} AND m.created_at > COALESCE(cm.last_read_at, 'epoch'))::int, CASE WHEN cm.marked_unread THEN 1 ELSE 0 END) AS unread,
       EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.kind = 'update' AND ${UPDATE_VISIBLE_SQL('m', 'cm.user_id', 'c', 'pr')} AND (
         ${NEEDS_ACTION_LEGS_SQL}
       )) AS "needsAction"
     FROM conversation_members cm JOIN conversations c ON c.id = cm.conversation_id
     LEFT JOIN providers pr ON pr.id = c.provider_id LEFT JOIN users pu ON pu.id = pr.user_id LEFT JOIN users du ON du.id = c.direct_user_id
     LEFT JOIN sessions ss ON ss.id = c.session_id LEFT JOIN offerings so ON so.id = ss.offering_id
     LEFT JOIN users ou ON c.kind = 'pair' AND ou.id = CASE WHEN c.pair_user_a = $1 THEN c.pair_user_b ELSE c.pair_user_a END
     LEFT JOIN LATERAL (SELECT m.id AS "lastMessageId", m.kind AS "lastMessageKind", CASE WHEN m.kind = 'update' THEN m.title ELSE m.body END AS text, m.created_at AS at, (m.kind = 'text' AND m.sender_user_id = $1) AS mine
       FROM messages m WHERE m.conversation_id = c.id AND ${UPDATE_VISIBLE_SQL('m', 'cm.user_id', 'c', 'pr')} ORDER BY m.created_at DESC, m.id DESC LIMIT 1) lm ON true
     WHERE cm.user_id = $1 AND cm.left_at IS NULL AND ${opts?.includeArchived ? `(c.archived_at IS NULL OR (c.kind = 'offering' AND c.session_id IS NOT NULL))` : `c.archived_at IS NULL`} AND (c.kind NOT IN ('direct', 'pair') OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND ${UPDATE_VISIBLE_SQL('m', 'cm.user_id', 'c', 'pr')}))
       AND ${SHOWN_SQL()}
     ORDER BY cm.pin_rank ASC NULLS LAST, lm.at DESC NULLS LAST, c.created_at DESC, c.id`, [actor.userId, ...(at === undefined ? [] : [at])])
  const { subtitles, eventDates } = await groupThreadPresentation(db, rows.map((r) => r.id))
  const tiles = await groupPhotoTiles(db, actor.userId, rows.filter((r) => !oneToOne(r.kind)).map((r) => ({ id: r.id, viewerHost: r.viewerHost })))
  const hidden = await hiddenPeers(db, actor.userId, rows.flatMap((r) => (r.peerId ? [r.peerId] : [])))
  const now = at ?? businessNow()
  const offeringIds = [...new Set(rows.filter((r) => r.kind === 'offering' && r.offeringId).map((r) => r.offeringId!))]
  const nextByOffering = new Map((offeringIds.length ? await db.query<{ offeringId: string; id: string }>(
    `SELECT DISTINCT ON (s.offering_id) s.offering_id AS "offeringId", s.id FROM sessions s
     WHERE s.offering_id = ANY($1::text[]) AND s.status = 'scheduled' AND s.ends_at > $2::timestamptz ORDER BY s.offering_id, s.starts_at`,
    [offeringIds, now]) : []).map((r) => [r.offeringId, r.id]))
  const eventIds = [...new Set(rows.filter((r) => r.kind === 'event' && r.eventId).map((r) => r.eventId!))]
  const nextDayByEvent = new Map((eventIds.length ? await db.query<{ eventId: string; id: string }>(
    `SELECT DISTINCT ON (d.event_id) d.event_id AS "eventId", d.id FROM event_days d
     WHERE d.event_id = ANY($1::text[]) AND d.status = 'scheduled' AND d.ends_at > $2::timestamptz ORDER BY d.event_id, d.starts_at`,
    [eventIds, now]) : []).map((r) => [r.eventId, r.id]))
  const oneToOneKind = (k: ThreadKind) => k === 'direct' || k === 'pair'
  const viewerIds = await viewerThreadIds(db, actor.userId, [...nextByOffering.values()], nextDayByEvent)
  const blockByThread = new Map<string, { canBlock: boolean; iBlocked: boolean }>()
  await Promise.all(rows.filter((r) => oneToOneKind(r.kind)).map(async (r) => {
    const convo = {
      kind: r.kind, providerId: r.providerId, providerUserId: r.providerUserId,
      directUserId: r.directUserId, pairUsers: [r.pairUserA, r.pairUserB] as [string, string],
    } as Convo
    const blocks = await blockState(db, convo, actor.userId)
    const coach = actor.userId === r.providerUserId
    blockByThread.set(r.id, { canBlock: Boolean(blocks && (coach || !blocks.theirs)), iBlocked: Boolean(blocks?.mine) })
  }))
  // Build 82 (C#7): @member spans for text previews, viewer-aware. One
  // pre-check query gates the per-thread mentionSpansFor calls so threads
  // without mentions cost nothing beyond it.
  const previews = rows.filter((r) => !oneToOneKind(r.kind) && r.lastMessageKind === 'text' && r.lastMessageId && r.lastMessage)
  const previewSpanThreads = previews.length ? new Set((await db.query<{ id: string }>(
    `SELECT DISTINCT s.conversation_id AS id FROM chat_message_mention_spans s
     WHERE s.conversation_id = ANY($1::text[]) AND s.message_id = ANY($2::text[])`,
    [previews.map((r) => r.id), previews.map((r) => r.lastMessageId!)])) .map((r) => r.id)) : new Set<string>()
  const previewSpans = new Map<string, MentionSpan[]>()
  await Promise.all(previews.filter((r) => previewSpanThreads.has(r.id)).map(async (r) => {
    const spans = await mentionSpansFor(db, r.id, actor.userId, r.viewerHost,
      [{ key: r.id, messageId: r.lastMessageId!, body: r.lastMessage! }])
    const list = spans.get(r.id)
    if (list?.length) previewSpans.set(r.id, list)
  }))
  return rows.map(({ viewerHost: _viewerHost, lastMessageId: _lastMessageId, lastMessageKind: _lastMessageKind, peerId, providerUserId, coachName, directName, otherName, coachUsername, directUsername, otherUsername, coachPhoto, directPhoto, otherPhoto, directUserId: _directUserId, pairUserA: _pairUserA, pairUserB: _pairUserB, pinnedAt, ...r }): Thread => ({
    ...r, pinned: pinnedAt !== null, title: r.kind === 'pair' ? otherName ?? '' : r.kind !== 'direct' ? r.title : actor.userId === providerUserId ? directName ?? r.title : coachName ?? '',
    username: r.kind === 'pair' ? otherUsername : r.kind !== 'direct' ? null : actor.userId === providerUserId ? directUsername : coachUsername,
    photoUrl: peerId && hidden.has(peerId) ? null : r.kind === 'pair' ? otherPhoto : r.kind !== 'direct' ? null : actor.userId === providerUserId ? directPhoto : coachPhoto,
    photoTiles: tiles.get(r.id) ?? [],
    ...(previewSpans.has(r.id) ? { mentionSpans: previewSpans.get(r.id)! } : {}),
    ...(eventDates.has(r.id) ? { eventDates: eventDates.get(r.id)! } : {}),
    subtitle: subtitles.get(r.id) ?? null, swipeLeft: 'delete' as const,
    optionId: null,
    nextOccurrenceSessionId: r.kind === 'offering' && r.offeringId ? nextByOffering.get(r.offeringId) ?? null : r.kind === 'event' && r.eventId ? nextDayByEvent.get(r.eventId) ?? null : null,
    viewerBookingId: r.kind === 'offering' && r.offeringId && nextByOffering.get(r.offeringId) ? viewerIds.bookingBySession.get(nextByOffering.get(r.offeringId)!) ?? null : null,
    viewerRegistrationId: r.kind === 'event' && r.eventId ? viewerIds.regByEvent.get(r.eventId) ?? null : null,
    canBlock: blockByThread.get(r.id)?.canBlock ?? false,
    iBlocked: blockByThread.get(r.id)?.iBlocked ?? false,
  }))
}

export async function unreadCount(db: Db, userId: string): Promise<number> {
  return (await maybeOne<{ n: number }>(db,
    `SELECT COALESCE(sum(GREATEST((SELECT count(*) FROM messages m WHERE m.conversation_id = cm.conversation_id AND ((m.kind = 'text' AND m.sender_user_id <> $1)
         OR (m.kind = 'update' AND ${UPDATE_VISIBLE_SQL('m', 'cm.user_id', 'c', 'pr')}))
         AND ${ARRIVAL_ELIGIBLE_SQL('m', 'cm')} AND m.created_at > COALESCE(cm.last_read_at, 'epoch'))::int, CASE WHEN cm.marked_unread THEN 1 ELSE 0 END)), 0)::int AS n
     FROM conversation_members cm JOIN conversations c ON c.id = cm.conversation_id LEFT JOIN providers pr ON pr.id = c.provider_id
     WHERE cm.user_id = $1 AND cm.left_at IS NULL AND c.archived_at IS NULL AND NOT ${MUTED_SQL('cm')}`, [userId]))!.n
}

async function sourcePlayers(db: Db, convo: Convo, userId: string): Promise<Person[]> {
  const where = convo.kind === 'offering'
    ? `p.id IN (SELECT b.player_id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $2 AND ${IN_GROUP})`
    : convo.kind === 'event'
      ? `p.id IN (SELECT r.player_id FROM event_registrations r JOIN events e ON e.id = r.event_id WHERE r.event_id = $2 AND ${OPEN_REG})`
      : `p.id IN (SELECT player_id FROM student_group_members WHERE group_id = $2)`
  return db.query(`SELECT p.id AS "playerId", p.display_name AS name FROM players p
    WHERE (p.user_id = $1 OR p.guardian_user_id = $1) AND ${where} ORDER BY p.display_name, p.id`, [userId, convo.offeringId ?? convo.eventId ?? convo.groupId])
}

async function familyPlayers(db: Db, providerId: string, userId: string, activeOnly: boolean): Promise<Person[]> {
  return db.query<Person>(
    `SELECT p.id AS "playerId", p.display_name AS name FROM clients c JOIN players p ON p.id = c.player_id
     WHERE c.provider_id = $1 AND (p.user_id = $2 OR p.guardian_user_id = $2) AND (NOT $3 OR (c.status = 'active' AND p.removed_at IS NULL))
     ORDER BY p.guardian_user_id IS NOT NULL, p.display_name, p.id`, [providerId, userId, activeOnly])
}

export async function bookThemIn(db: Db, convo: Convo): Promise<{ players: Person[] } | null> {
  if (convo.kind !== 'direct') return null
  const players = await familyPlayers(db, convo.providerId!, convo.directUserId!, true)
  return players.length ? { players } : null
}

export interface Shown { mine: boolean; host: boolean; showName: boolean; alias: string | null; name: string; username?: string | null; photoUrl: string | null }

const visible = (viewerHost: boolean, s: Shown) => viewerHost || s.host || s.showName || s.mine

export type ShownAs = 'real' | 'alias'
export type ProfileTarget = { type: 'provider'; slug: string } | { type: 'person'; playerId: string }
export type MemberTap = { kind: 'student'; playerId: string } | { kind: 'player'; userId: string } | { kind: 'provider'; slug: string } | { kind: 'alias' } | null

export const shownAsOf = (viewerHost: boolean, s: Shown): ShownAs => (visible(viewerHost, s) ? 'real' : 'alias')

export async function profileTargets(db: Db, viewerUserId: string, subjects: { userId: string; shownAs: ShownAs }[]): Promise<Map<string, ProfileTarget | null>> {
  const out = new Map<string, ProfileTarget | null>()
  for (const subject of subjects) out.set(subject.userId, null)
  const real = [...new Set(subjects.filter((x) => x.shownAs === 'real').map((x) => x.userId))]
  if (!real.length) return out
  const providers = await db.query<{ userId: string; slug: string }>(`SELECT p.user_id AS "userId", p.slug FROM providers p JOIN users u ON u.id = p.user_id WHERE p.user_id = ANY($1::text[]) AND u.deleted_at IS NULL`, [real])
  const viewerProvider = await maybeOne<{ id: string }>(db, `SELECT id FROM providers WHERE user_id = $1`, [viewerUserId])
  const people = viewerProvider
    ? await db.query<{ userId: string; playerId: string }>(
      `SELECT DISTINCT ON (p.user_id) p.user_id AS "userId", p.id AS "playerId" FROM players p JOIN clients c ON c.player_id = p.id
       WHERE c.provider_id = $1 AND c.status = 'active' AND p.removed_at IS NULL AND p.guardian_user_id IS NULL AND p.user_id = ANY($2::text[])
         AND NOT EXISTS (SELECT 1 FROM users du WHERE du.id = p.user_id AND du.deleted_at IS NOT NULL) ORDER BY p.user_id, p.id`, [viewerProvider.id, real])
    : []
  for (const userId of real) {
    const provider = providers.find((x) => x.userId === userId)
    const person = people.find((x) => x.userId === userId)
    out.set(userId, provider ? { type: 'provider', slug: provider.slug } : person ? { type: 'person', playerId: person.playerId } : null)
  }
  return out
}

export async function memberTaps(db: Db, viewer: Pick<Actor, 'userId' | 'providerId'>, subjects: { userId: string; shownAs: ShownAs }[]): Promise<Map<string, { profile: ProfileTarget | null; tap: MemberTap }>> {
  const targets = await profileTargets(db, viewer.userId, subjects)
  const out = new Map<string, { profile: ProfileTarget | null; tap: MemberTap }>()
  for (const subject of subjects) {
    const profile = targets.get(subject.userId) ?? null
    if (profile?.type === 'provider') out.set(subject.userId, { profile, tap: { kind: 'provider', slug: profile.slug } })
    else if (profile?.type === 'person') out.set(subject.userId, { profile, tap: { kind: 'student', playerId: profile.playerId } })
    else if (subject.shownAs === 'alias') out.set(subject.userId, { profile, tap: { kind: 'alias' } })
    else out.set(subject.userId, { profile, tap: null })
  }
  const reals = subjects.filter((s) => {
    const entry = out.get(s.userId)
    return entry && !entry.profile && entry.tap === null && s.shownAs === 'real'
  }).map((s) => s.userId)
  const visible = await adultVisibleUsers(db, viewer.userId, viewer.providerId !== null, reals)
  for (const userId of reals) {
    if (visible.has(userId)) out.set(userId, { profile: null, tap: { kind: 'player', userId } })
  }
  if (viewer.providerId !== null) {
    const realIds = subjects.filter((s) => s.shownAs === 'real').map((s) => s.userId)
    if (realIds.length) {
      const providerRow = await maybeOne<{ id: string }>(db, `SELECT id FROM providers WHERE user_id = $1`, [viewer.userId])
      if (providerRow) {
        const kids = await db.query<{ guardianUserId: string; playerId: string }>(
          `SELECT DISTINCT ON (p.guardian_user_id) p.guardian_user_id AS "guardianUserId", p.id AS "playerId" FROM players p JOIN clients c ON c.player_id = p.id
           WHERE c.provider_id = $1 AND c.status = 'active' AND p.removed_at IS NULL AND p.guardian_user_id = ANY($2::text[])
             AND NOT EXISTS (SELECT 1 FROM users du WHERE du.id = p.guardian_user_id AND du.deleted_at IS NOT NULL) ORDER BY p.guardian_user_id, p.id`,
          [providerRow.id, realIds])
        for (const kid of kids) {
          const entry = out.get(kid.guardianUserId)
          if (entry && !entry.profile) out.set(kid.guardianUserId, { profile: null, tap: { kind: 'student', playerId: kid.playerId } })
        }
      }
    }
  }
  const ids = subjects.map((s) => s.userId)
  if (ids.length) {
    const blocked = new Set((await db.query<{ userId: string }>(
      `SELECT DISTINCT x.id AS "userId" FROM unnest($2::text[]) AS x(id)
       WHERE EXISTS (SELECT 1 FROM user_blocks WHERE (blocker_user_id = $1 AND blocked_user_id = x.id) OR (blocker_user_id = x.id AND blocked_user_id = $1))
          OR EXISTS (SELECT 1 FROM provider_blocks pb JOIN providers pr ON pr.id = pb.provider_id
            WHERE (pr.user_id = $1 AND pb.user_id = x.id) OR (pr.user_id = x.id AND pb.user_id = $1))`,
      [viewer.userId, ids])).map((r) => r.userId))
    for (const userId of ids) {
      if (blocked.has(userId)) {
        const entry = out.get(userId)
        if (entry) out.set(userId, { profile: entry.profile, tap: null })
      }
    }
  }
  return out
}

export function memberLabel(viewerHost: boolean, s: Shown): string {
  return visible(viewerHost, s) ? s.name : s.alias ?? MESSAGE_COPY.memberNoName
}

export const memberPhoto = (viewerHost: boolean, s: Shown) => (visible(viewerHost, s) ? s.photoUrl : null)
const memberUsername = (viewerHost: boolean, s: Shown) => (visible(viewerHost, s) ? s.username ?? null : null)

export type MessageRow = { mentionsMe: boolean; id: string; kind: 'text' | 'system' | 'update' | 'location' | 'contact'; body: string; audience: string | null; senderUserId: string | null; sentVia: string | null; createdAt: Date; mine: boolean; host: boolean; showName: boolean; alias: string | null; name: string | null; username: string | null; photoUrl: string | null; systemKind: 'booked' | 'joined' | null; updateKind: ChatUpdateKind | null; updateTitle: string | null; subjectType: string | null; subjectId: string | null; locLat: number | null; locLng: number | null; locLabel: string | null; contactPlayerId: string | null; contactProviderId: string | null }

export const MESSAGE_COLUMNS_SQL = `EXISTS (SELECT 1 FROM chat_message_mentions mmm WHERE mmm.message_id = m.id AND mmm.mentioned_user_id = $2) AS "mentionsMe", m.id, m.kind, m.body, m.audience, m.sender_user_id AS "senderUserId", m.created_at AS "createdAt", COALESCE(m.sender_user_id = $2, false) AS mine,
       COALESCE(${HOST_SQL('m.sender_user_id')}, false) AS host, COALESCE(sm.show_name, false) AS "showName", sm.alias, u.display_name AS name, u.username,
       u.avatar_url AS "photoUrl", m.system_kind AS "systemKind", m.update_kind AS "updateKind", m.title AS "updateTitle", m.sent_via AS "sentVia", m.subject_type AS "subjectType", m.subject_id AS "subjectId",
       m.loc_lat AS "locLat", m.loc_lng AS "locLng", m.loc_label AS "locLabel", m.contact_player_id AS "contactPlayerId", m.contact_provider_id AS "contactProviderId"`

export const MESSAGE_JOINS_SQL = `FROM messages m JOIN conversations c ON c.id = m.conversation_id LEFT JOIN providers pr ON pr.id = c.provider_id
       LEFT JOIN users u ON u.id = m.sender_user_id LEFT JOIN conversation_members sm ON sm.conversation_id = m.conversation_id AND sm.user_id = m.sender_user_id`

type UpdateButton = { label: string; path: string | null }
type UpdateButtons = { action: UpdateButton | null; secondAction: UpdateButton | null }

export type InviteState = 'waiting' | 'accepted' | 'declined' | 'cancelled' | 'expired' | null

// Build 72: invite card state from the subject booking status (non-null ONLY
// on booking-subject invite updates; null everywhere else).
export async function inviteStateFor(db: Db, subjectType: string | null, subjectId: string | null, updateKind: string): Promise<InviteState> {
  if (updateKind !== 'invite' || subjectType !== 'booking' || !subjectId) return null
  const [b] = await db.query<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [subjectId])
  if (!b) return null
  if (b.status === 'invited' || b.status === 'requested') return 'waiting'
  if (b.status === 'confirmed' || b.status === 'attended') return 'accepted'
  if (b.status === 'declined') return 'declined'
  if (b.status === 'expired') return 'expired'
  return 'cancelled'
}

export type InviteKind = 'private' | 'group' | 'hitting' | 'camp' | 'tournament'

const INVITE_BOOKING_KIND: Record<string, InviteKind> = { private: 'private', semi_private: 'private', group: 'group', hitting: 'hitting' }
const INVITE_EVENT_KIND: Record<string, InviteKind> = { camp: 'camp', match: 'tournament' }

export async function inviteKindsFor(db: Db, refs: { key: string; subjectType: string | null; subjectId: string }[]): Promise<Map<string, InviteKind>> {
  const out = new Map<string, InviteKind>()
  const put = (key: string, kind: string | undefined) => { const k = kind ? INVITE_BOOKING_KIND[kind] ?? INVITE_EVENT_KIND[kind] : undefined; if (k) out.set(key, k) }
  const bookings = refs.filter((r) => r.subjectType === 'booking')
  const regs = refs.filter((r) => r.subjectType === 'registration')
  if (bookings.length) {
    const rows = await db.query<{ id: string; kind: string }>(
      `SELECT b.id, o.kind FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id WHERE b.id = ANY($1::text[])`, [bookings.map((r) => r.subjectId)])
    const kindById = new Map(rows.map((r) => [r.id, r.kind]))
    for (const r of bookings) put(r.key, kindById.get(r.subjectId))
  }
  if (regs.length) {
    const rows = await db.query<{ id: string; kind: string }>(
      `SELECT r.id, e.kind FROM event_registrations r JOIN events e ON e.id = r.event_id WHERE r.id = ANY($1::text[])`, [regs.map((r) => r.subjectId)])
    const kindById = new Map(rows.map((r) => [r.id, r.kind]))
    for (const r of regs) put(r.key, kindById.get(r.subjectId))
  }
  return out
}

// 6.8 syslines: optional Money focus for payment cues. Latest backing row per
// kind (subject booking or registration); null when none — the client opens
// Money unfocused. Refunds link payments only by booking; registration
// refunds stay null (approved fail-soft).
export async function resolvePaymentId(db: Db, kind: ChatUpdateKind, subjectType: string | null, subjectId: string | null): Promise<string | null> {
  if (!subjectId || (subjectType !== 'booking' && subjectType !== 'registration')) return null
  const col = subjectType === 'booking' ? 'booking_id' : 'registration_id'
  const latest = async (table: string, order: string): Promise<string | null> => {
    const [row] = await db.query<{ id: string }>(
      `SELECT id FROM ${table} WHERE ${col} = $1 ORDER BY ${order} DESC LIMIT 1`, [subjectId])
    return row?.id ?? null
  }
  if (kind === 'payment_remind') return latest('payment_reminders', 'sent_at')
  if (kind === 'payment_sent') return latest('claim_checks', 'claimed_at')
  if (kind === 'payment_received') return latest('outside_receipts', 'received_at')
  if (kind === 'refund' && subjectType === 'booking') {
    const [pay] = await db.query<{ id: string }>(
      `SELECT id FROM payments WHERE booking_id = $1 ORDER BY created_at DESC LIMIT 1`, [subjectId])
    if (!pay) return null
    const [rfd] = await db.query<{ id: string }>(
      `SELECT id FROM payment_refunds WHERE payment_id = $1 ORDER BY refunded_at DESC LIMIT 1`, [pay.id])
    return rfd?.id ?? null
  }
  return null
}

export async function resolveUpdateButtons(db: Db, kind: ChatUpdateKind, subjectType: string | null, subjectId: string | null, messageId: string): Promise<UpdateButtons> {
  const secondAction = CHAT_UPDATE_SECOND_ACTIONS[kind] ?? null
  const fallback = CHAT_UPDATE_ACTIONS[kind] ?? null
  const done = (action: UpdateButtons['action'], second: UpdateButtons['secondAction'] = secondAction): UpdateButtons => ({ action, secondAction: second })
  if (kind === 'payment_sent') {
    const [row] = await db.query<{ audience: string }>(`SELECT audience FROM messages WHERE id = $1`, [messageId])
    if (row?.audience === 'coach' && subjectId) {
      const [live] = await db.query<{ one: number }>(
        `SELECT 1 AS one WHERE EXISTS (
           SELECT 1 FROM claim_checks cc
           LEFT JOIN bookings b ON b.id = cc.booking_id
           LEFT JOIN event_registrations r ON r.id = cc.registration_id
           WHERE (cc.booking_id = $1 OR cc.registration_id = $1) AND cc.answered_at IS NULL
             AND (b.id IS NULL OR b.status = ANY($2)) AND (r.id IS NULL OR r.status IN ${REG_OPEN_SQL}))
          OR EXISTS (SELECT 1 FROM bookings b WHERE b.id = $1 AND b.status = ANY($2) AND b.payment_status NOT IN ('paid', 'paid_external', 'credit', 'waived', 'refunded'))`, [subjectId, OPEN_STATUSES])
      if (live) return { action: { label: 'Got it', path: null }, secondAction: { label: 'Remind', path: null } }
      return done({ label: 'View payment', path: '/money' }, null)
    }
    return row?.audience === 'coach'
      ? { action: { label: 'Got it', path: null }, secondAction: { label: 'Remind', path: null } }
      : done({ label: 'View payment', path: '/money' }, null)
  }
  if (!subjectId) return done(fallback)
  if (subjectType === 'booking' && kind === 'invite' && subjectId) {
    const [s] = await db.query<{ id: string; status: string }>(`SELECT session_id AS id, status FROM bookings WHERE id = $1`, [subjectId])
    const view = s ? { label: 'View booking', path: `/sessions/${s.id}` } : fallback
    const [row] = await db.query<{ audience: string }>(`SELECT audience FROM messages WHERE id = $1`, [messageId])
    // Build 72: Accept/Decline only while the invite is still waiting; after
    // accept/decline/cancel the card keeps state (inviteState) with no buttons.
    if (row?.audience && row.audience !== 'coach' && s?.status === 'invited') return { action: view, secondAction: { label: 'Decline', path: null } }
    return done(view, null)
  }
  if (subjectType === 'booking' && kind === 'booking_moved' && subjectId) {
    const [row] = await db.query<{ audience: string }>(`SELECT audience FROM messages WHERE id = $1`, [messageId])
    if (row?.audience && row.audience !== 'coach') {
      const [b] = await db.query<{ unanswered: boolean }>(
        `SELECT (moved_at IS NOT NULL AND move_answered_at IS NULL AND status = ANY($2) AND status <> 'invited') AS unanswered FROM bookings WHERE id = $1`, [subjectId, OPEN_STATUSES])
      if (b?.unanswered) return { action: { label: 'OK', path: null }, secondAction: { label: 'Can\u2019t make it', path: null } }
    }
  }
  if (subjectType === 'booking' && (kind === 'booking_confirmed' || kind === 'booking_moved' || kind === 'booking_cancelled')) {
    const [s] = await db.query<{ id: string }>(`SELECT session_id AS id FROM bookings WHERE id = $1`, [subjectId])
    return done(s ? { label: 'View booking', path: `/sessions/${s.id}` } : fallback)
  }
  if (subjectType === 'booking' && kind === 'waitlist') {
    const [s] = await db.query<{ id: string }>(`SELECT session_id AS id FROM bookings WHERE id = $1`, [subjectId])
    return done(s ? { label: 'View lesson', path: `/s/${s.id}` } : fallback)
  }
  if (subjectType === 'session' && (kind === 'lesson_moved' || kind === 'lesson_cancelled' || kind === 'court_changed')) {
    return done({ label: 'View lesson', path: `/s/${subjectId}` })
  }
  if (subjectType === 'registration' && kind === 'invite') {
    const [r] = await db.query<{ eventId: string; optionId: string }>(
      `SELECT event_id AS "eventId", option_id AS "optionId" FROM event_registrations WHERE id = $1`, [subjectId])
    return done(r ? { label: 'View invite', path: `/events/${r.eventId}?option=${r.optionId}` } : fallback)
  }
  if (subjectType === 'event_day' && (kind === 'camp_day_cancelled' || kind === 'camp_day_plan')) {
    const [e] = await db.query<{ id: string }>(`SELECT event_id AS id FROM event_days WHERE id = $1`, [subjectId])
    const label = kind === 'camp_day_plan' ? 'Day plan' : 'View day'
    return done(e ? { label, path: `/events/${e.id}/days/${subjectId}` } : fallback)
  }
  return done(fallback)
}

// Build 79-7: shared-contact cards. Names are server-resolved at read time;
// viewHref is viewer-safe: coaches get /p/<slug>, players get /people/<id>
// only when the viewer coaches them, otherwise null. A contact whose player
// or provider was deleted after sending resolves to the sent body as its
// name with no link.
export async function resolveContacts(db: Db, actor: Actor, rows: MessageRow[]): Promise<Map<string, MessageContact>> {
  const out = new Map<string, MessageContact>()
  const cRows = rows.filter((r) => r.kind === 'contact' && (r.contactPlayerId || r.contactProviderId))
  if (!cRows.length) return out
  const playerIds = [...new Set(cRows.map((r) => r.contactPlayerId).filter((x): x is string => !!x))]
  const providerIds = [...new Set(cRows.map((r) => r.contactProviderId).filter((x): x is string => !!x))]
  const players = playerIds.length ? await db.query<{ id: string; name: string; username: string | null; userId: string | null; guardian: string | null }>(
    `SELECT p.id, p.display_name AS name, u.username, p.user_id AS "userId", p.guardian_user_id AS guardian
     FROM players p LEFT JOIN users u ON u.id = COALESCE(p.guardian_user_id, p.user_id) WHERE p.id = ANY($1::text[])`, [playerIds]) : []
  const byPlayer = new Map(players.map((p) => [p.id, p]))
  const coached = playerIds.length && actor.providerId
    ? new Set((await db.query<{ id: string }>(`SELECT player_id AS id FROM clients WHERE provider_id = $1 AND player_id = ANY($2::text[])`, [actor.providerId, playerIds])).map((r) => r.id))
    : new Set<string>()
  const providers = providerIds.length ? await db.query<{ id: string; name: string; slug: string; username: string | null }>(
    `SELECT pr.id, u.display_name AS name, pr.slug, u.username FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = ANY($1::text[])`, [providerIds]) : []
  const byProvider = new Map(providers.map((p) => [p.id, p]))
  for (const r of cRows) {
    if (r.contactProviderId) {
      const p = byProvider.get(r.contactProviderId)
      out.set(r.id, p
        ? { playerId: null, providerId: p.id, name: p.name, slug: p.slug, username: p.username, viewHref: `/p/${p.slug}` }
        : { playerId: null, providerId: null, name: r.body, slug: null, username: null, viewHref: null })
    } else if (r.contactPlayerId) {
      const p = byPlayer.get(r.contactPlayerId)
      const visible = !!p && (coached.has(p.id) || (p.userId !== null && p.userId === actor.userId) || (p.guardian !== null && p.guardian === actor.userId))
      out.set(r.id, p
        ? { playerId: p.id, providerId: null, name: p.name, slug: null, username: p.username, viewHref: visible ? `/people/${p.id}` : null }
        : { playerId: null, providerId: null, name: r.body, slug: null, username: null, viewHref: null })
    }
  }
  return out
}

export async function presentMessages(db: Db, actor: Actor, convo: Convo, rows: MessageRow[]): Promise<Message[]> {  const direct = oneToOne(convo.kind)
  const viewerHost = await isHost(db, convo, actor.userId)
  const shownAsFor = (r: (typeof rows)[number]): ShownAs => (direct ? 'real' : shownAsOf(viewerHost, { ...r, name: r.name ?? '' }))
  const peerIds = direct ? [...new Set(rows.flatMap((r) => (r.kind === 'text' && !r.mine && r.senderUserId ? [r.senderUserId] : [])))] : []
  const authorizedPeers = new Set(peerIds.length
    ? (await db.query<{ id: string }>(`SELECT u.id FROM users u WHERE u.id = ANY($2::text[]) AND ${PHOTO_USER_OK('$1')}`, [actor.userId, peerIds])).map((r) => r.id)
    : [])
  const faceOk = (r: (typeof rows)[number]) => !direct || r.mine || (r.senderUserId !== null && authorizedPeers.has(r.senderUserId))
  const targets = await profileTargets(db, actor.userId, rows.filter((r) => (r.kind === 'text' || r.kind === 'location' || r.kind === 'contact') && r.senderUserId && faceOk(r)).map((r) => ({ userId: r.senderUserId!, shownAs: shownAsFor(r) })))
  const spans = direct ? new Map<string, MentionSpan[]>() : await mentionSpansFor(db, convo.id, actor.userId, viewerHost, rows.filter((r) => r.kind === 'text').map((r) => ({ key: r.id, messageId: r.id, body: r.body })))
  const textIds = rows.filter((r) => r.kind === 'text').map((r) => r.id)
  const announced = direct || !textIds.length ? new Set<string>()
    : new Set((await db.query<{ id: string }>(`SELECT message_id AS id FROM chat_group_announcements WHERE conversation_id = $1 AND message_id = ANY($2::text[])`, [convo.id, textIds])).map((a) => a.id))
  const buttons = new Map<string, UpdateButtons>()
  await Promise.all(rows
    .filter((r) => r.kind === 'update' && r.updateKind && r.updateTitle)
    .map(async (r) => { buttons.set(r.id, await resolveUpdateButtons(db, r.updateKind!, r.subjectType, r.subjectId, r.id)) }))
  const payIds = new Map<string, string | null>()
  await Promise.all(rows
    .filter((r) => r.kind === 'update' && r.updateKind)
    .map(async (r) => { payIds.set(r.id, await resolvePaymentId(db, r.updateKind!, r.subjectType, r.subjectId)) }))
  const inviteStates = new Map<string, InviteState>()
  await Promise.all(rows
    .filter((r) => r.kind === 'update' && r.updateKind)
    .map(async (r) => { inviteStates.set(r.id, await inviteStateFor(db, r.subjectType, r.subjectId, r.updateKind!)) }))
  const inviteKinds = await inviteKindsFor(db, rows
    .filter((r) => r.kind === 'update' && r.updateKind === 'invite' && r.subjectId)
    .map((r) => ({ key: r.id, subjectType: r.subjectType, subjectId: r.subjectId! })))
  const contacts = await resolveContacts(db, actor, rows)
  // 6.8 syslines: person spans for system + update rows (direct: coach +
  // family candidates; groups: coach only). Fail-closed: ambiguous names are
  // omitted and the client renders the canonical body.
  const spanIds = [...new Set([convo.providerUserId, convo.kind === 'direct' ? convo.directUserId : null].filter((x): x is string => !!x))]
  const spanNames = spanIds.length
    ? await db.query<{ id: string; name: string }>(`SELECT id, display_name AS name FROM users WHERE id = ANY($1::text[])`, [spanIds])
    : []
  const spanById = new Map(spanNames.map((n) => [n.id, n.name]))
  const spanPeople = spanIds
    .map((id) => ({ userId: id, name: spanById.get(id) ?? '' }))
    .filter((p) => p.name)
  const spanViewer = { userId: actor.userId, name: actor.displayName }
  const spanMap = new Map<string, PersonSpan[]>()
  for (const r of rows) {
    if (r.kind === 'text') continue
    const familyId = convo.kind === 'direct' ? convo.directUserId : null
    const familyName = familyId ? spanById.get(familyId) : undefined
    const pronouns = r.updateKind === 'payment_sent' && r.audience === 'coach' && familyId && familyName
      ? [{ word: 'they', userId: familyId, name: familyName.trim().split(/\s+/)[0] ?? familyName }]
      : undefined
    spanMap.set(r.id, personSpans(r.body, spanPeople, spanViewer, pronouns))
  }
  return rows.map((r) => {
    const shown = { ...r, name: r.name ?? '' }
    const rich = r.kind === 'location' || r.kind === 'contact'
    return {
      id: r.id, sentVia: r.mine ? (r.sentVia ?? null) : null, mentionsMe: r.mentionsMe, ...(spans.has(r.id) ? { mentionSpans: spans.get(r.id) } : {}), ...(spanMap.has(r.id) ? { personSpans: spanMap.get(r.id)! } : {}), ...(announced.has(r.id) ? { isAnnouncement: true as const } : {}), kind: (rich ? r.kind : r.kind === 'text' ? 'text' : 'system') as Message['kind'], body: r.body, createdAt: r.createdAt, mine: r.mine, fromCoach: r.host,
      senderName: r.kind !== 'text' && !rich ? '' : direct ? shown.name : memberLabel(viewerHost, shown),
      senderUsername: r.kind !== 'text' && !rich ? null : direct ? (faceOk(r) ? r.username : null) : memberUsername(viewerHost, shown),
      senderPhotoUrl: r.kind !== 'text' && !rich ? null : direct ? (faceOk(r) ? r.photoUrl : null) : memberPhoto(viewerHost, shown),
      system: r.systemKind ? { kind: r.systemKind } : null,
      update: r.kind === 'update' && r.updateKind && r.updateTitle
        ? { kind: r.updateKind, title: r.updateTitle, bookingId: r.subjectType === 'booking' ? r.subjectId : null, registrationId: r.subjectType === 'registration' ? r.subjectId : null, paymentId: payIds.get(r.id) ?? null, inviteState: inviteStates.get(r.id) ?? null, inviteKind: r.updateKind === 'invite' ? inviteKinds.get(r.id) ?? null : null, ...(buttons.get(r.id) ?? { action: CHAT_UPDATE_ACTIONS[r.updateKind] ?? null, secondAction: CHAT_UPDATE_SECOND_ACTIONS[r.updateKind] ?? null }) }
        : null,
      location: r.kind === 'location' && r.locLat !== null && r.locLng !== null ? { lat: r.locLat, lng: r.locLng, label: r.locLabel } : null,
      contact: r.kind === 'contact' ? contacts.get(r.id) ?? { playerId: null, providerId: null, name: r.body, slug: null, username: null, viewHref: null } : null,
      senderShownAs: r.kind === 'text' || rich ? shownAsFor(r) : null,
      senderProfile: (r.kind === 'text' || rich) && r.senderUserId && shownAsFor(r) === 'real' && faceOk(r) ? targets.get(r.senderUserId) ?? null : null,
    }
  })
}

async function peerChildren(db: Db, convo: Convo, viewerUserId: string, peerUserId: string | null): Promise<ThreadPeerChild[]> {
  // Privacy: the child list exists ONLY for the coach viewing a guardian
  // whose kids are clients of that coach (the invite flow). Every other
  // viewer/relationship gets no `children` key at all.
  if (!peerUserId || convo.kind !== 'direct' || !convo.providerId || viewerUserId !== convo.providerUserId) return []
  const kids = await db.query<{ id: string; name: string }>(
    `SELECT p.id, p.display_name AS name FROM players p JOIN clients c ON c.player_id = p.id
     WHERE p.guardian_user_id = $1 AND c.provider_id = $2 AND p.removed_at IS NULL
     GROUP BY p.id, p.display_name ORDER BY p.display_name, p.id`, [peerUserId, convo.providerId])
  const provider = { providerId: convo.providerId, userId: convo.providerUserId }
  const out: ThreadPeerChild[] = []
  for (const k of kids) {
    let invitable = false
    try {
      const t = await inviteTargets(db, provider, { playerId: k.id })
      invitable = t.private.available || t.groups.length > 0 || t.events.length > 0
    } catch { invitable = false }
    out.push({ id: k.id, name: k.name, invitable })
  }
  return out
}

async function nextOccurrenceSession(db: Db, offeringId: string, now: Date): Promise<string | null> {
  return (await maybeOne<{ id: string }>(db,
    `SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND ends_at > $2::timestamptz ORDER BY starts_at LIMIT 1`, [offeringId, now]))?.id ?? null
}

async function nextEventDay(db: Db, eventId: string, now: Date): Promise<string | null> {
  return (await maybeOne<{ id: string }>(db,
    `SELECT id FROM event_days WHERE event_id = $1 AND status = 'scheduled' AND ends_at > $2::timestamptz ORDER BY starts_at LIMIT 1`, [eventId, now]))?.id ?? null
}

// Build 77 (18): the viewer's own booking / registration for a thread's next
// occurrence. Viewer-scoped only: booked_by the viewer or for the viewer's
// players, live statuses, first by creation. Never anyone else's.
export interface ViewerThreadIds { bookingBySession: Map<string, string>; regByEvent: Map<string, string> }

export async function viewerThreadIds(db: Db, viewerId: string, sessionIds: string[], nextDayByEvent: Map<string, string>): Promise<ViewerThreadIds> {
  const bookingBySession = new Map<string, string>()
  if (sessionIds.length) {
    for (const r of await db.query<{ sid: string; id: string }>(
      `SELECT DISTINCT ON (b.session_id) b.session_id AS sid, b.id FROM bookings b LEFT JOIN players p ON p.id = b.player_id
       WHERE b.session_id = ANY($1::text[]) AND b.status = ANY($3)
         AND (b.booked_by_user_id = $2 OR p.user_id = $2 OR p.guardian_user_id = $2)
       ORDER BY b.session_id, b.created_at, b.id`,
      [sessionIds, viewerId, OPEN_STATUSES])) bookingBySession.set(r.sid, r.id)
  }
  const regByEvent = new Map<string, string>()
  const eventIds = [...nextDayByEvent.keys()]
  if (eventIds.length) {
    for (const r of await db.query<{ eid: string; id: string; days: string[] }>(
      `SELECT r.event_id AS eid, r.id, ${regDaysSql('r', 'o')} AS days FROM event_registrations r
       JOIN event_options o ON o.id = r.option_id LEFT JOIN players p ON p.id = r.player_id
       WHERE r.event_id = ANY($1::text[]) AND r.status IN ('held','confirmed','waitlisted','offered')
         AND (r.booked_by_user_id = $2 OR p.user_id = $2 OR p.guardian_user_id = $2)
       ORDER BY r.event_id, r.created_at, r.id`,
      [eventIds, viewerId])) {
      if (!regByEvent.has(r.eid) && r.days?.includes(nextDayByEvent.get(r.eid)!)) regByEvent.set(r.eid, r.id)
    }
  }
  return { bookingBySession, regByEvent }
}

// Build 72 (4): the open-action legs, shared by the threads-list query and
// the single-thread read (one definition; item-4 edits land here once).
const NEEDS_ACTION_LEGS_SQL = `
         (m.update_kind = 'invite' AND m.subject_type = 'booking' AND $1 <> pr.user_id AND EXISTS (SELECT 1 FROM bookings b WHERE b.id = m.subject_id AND b.status = 'invited' AND b.booked_by_user_id = $1))
         OR (m.update_kind = 'booking_moved' AND m.subject_type = 'booking' AND EXISTS (SELECT 1 FROM bookings b WHERE b.id = m.subject_id AND b.moved_at IS NOT NULL AND b.move_answered_at IS NULL AND b.status IN ${OPEN_SQL} AND b.status <> 'invited' AND b.booked_by_user_id = $1))
         OR (m.update_kind = 'payment_remind' AND m.subject_type = 'booking' AND EXISTS (SELECT 1 FROM bookings b WHERE b.id = m.subject_id AND b.status IN ('held','confirmed','invited') AND b.payment_status NOT IN ('paid','paid_external','credit','waived','refunded') AND b.booked_by_user_id = $1))
         OR (m.update_kind = 'payment_remind' AND m.subject_type = 'registration' AND EXISTS (SELECT 1 FROM event_registrations r WHERE r.id = m.subject_id AND r.status IN ('held','confirmed') AND r.payment_status NOT IN ('paid','paid_external','credit','waived','refunded') AND r.booked_by_user_id = $1))
         OR (m.update_kind = 'payment_sent' AND $1 = pr.user_id AND EXISTS (SELECT 1 FROM claim_checks cc WHERE (cc.booking_id = m.subject_id OR cc.registration_id = m.subject_id) AND cc.answered_at IS NULL))
         OR (m.update_kind = 'payment_sent' AND m.subject_type = 'booking' AND $1 = pr.user_id AND EXISTS (SELECT 1 FROM bookings b WHERE b.id = m.subject_id AND b.payment_status NOT IN ('paid', 'paid_external', 'credit', 'waived', 'refunded')))`

export async function threadNeedsAction(db: Db, userId: string, conversationId: string): Promise<boolean> {
  const [r] = await db.query<{ action: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM messages m JOIN conversations c ON c.id = m.conversation_id LEFT JOIN providers pr ON pr.id = c.provider_id
       WHERE m.conversation_id = $2 AND m.kind = 'update' AND ${UPDATE_VISIBLE_SQL('m', '$1', 'c', 'pr')} AND (${NEEDS_ACTION_LEGS_SQL})) AS action`, [userId, conversationId])
  return r?.action ?? false
}

export async function threadViewOf(db: Db, actor: Actor, convo: Awaited<ReturnType<typeof requireMember>>, at?: Date | null): Promise<ThreadView> {
  const conversationId = convo.id
  const direct = oneToOne(convo.kind)
  const groupBlock = !direct && convo.kind !== 'adult_group' ? await groupSendBlock(db, actor, convo) : null
  const extra = (await maybeOne<{ directName: string | null; past: boolean }>(db,
    `SELECT du.display_name AS "directName", ${at === undefined ? PAST_SQL() : PAST_SQL(`COALESCE($2::timestamptz, now())`)} AS past FROM conversations c LEFT JOIN users du ON du.id = c.direct_user_id WHERE c.id = $1`, [conversationId, ...(at === undefined ? [] : [at])]))!
  const coach = actor.userId === convo.providerUserId
  const other = direct ? await maybeOne<{ id: string; name: string; username: string; photoUrl: string | null }>(db, `SELECT id, display_name AS name, username, avatar_url AS "photoUrl" FROM users WHERE id = $1`,
    [convo.kind === 'pair' ? otherOf(convo, actor.userId) : coach ? convo.directUserId : convo.providerUserId]) : null
  const peerShown = other && other.id !== actor.userId
    && Boolean(await maybeOne(db, `SELECT 1 FROM users u WHERE u.id = $2 AND ${PHOTO_USER_OK('$1')}`, [actor.userId, other.id]))
  const peerProfile = peerShown ? (await profileTargets(db, actor.userId, [{ userId: other!.id, shownAs: 'real' }])).get(other!.id) ?? null : null
  const blocks = direct ? await blockState(db, convo, actor.userId) : null
  const blocked = Boolean(blocks && (blocks.mine || blocks.theirs))
  const kids = other && other.id !== actor.userId ? await peerChildren(db, convo, actor.userId, other.id) : []
  const now = at ?? businessNow()
  const nextSession = convo.kind === 'offering' && convo.offeringId ? await nextOccurrenceSession(db, convo.offeringId, now) : null
  const nextDay = convo.kind === 'event' && convo.eventId ? await nextEventDay(db, convo.eventId, now) : null
  const viewerIds = await viewerThreadIds(db, actor.userId, nextSession ? [nextSession] : [], nextDay && convo.eventId ? new Map([[convo.eventId, nextDay]]) : new Map())
  return {

    id: convo.id, kind: convo.kind, mode: convo.mode, muted: convo.muted, notifyTier: convo.notifyTier, muteUntil: convo.muteUntil, muteChoice: convo.muteChoice, blocked, coach, past: extra.past, needsAction: await threadNeedsAction(db, actor.userId, convo.id),
    title: convo.kind === 'pair' ? other?.name ?? '' : !direct ? convo.title : coach ? extra.directName ?? convo.title : convo.coachName ?? '',
    username: peerShown ? other!.username : null,
    subtitle: (await groupSubtitles(db, [convo.id])).get(convo.id) ?? null,
    cantSend: await sendBlocker(db, actor, convo),
    ...(convo.kind === 'adult_group' && actor.userId === convo.ownerUserId ? { admin: true } : {}),
    replyPrivately: groupBlock?.reason === 'announcement' && !(await providerStartRefusal(db, actor, convo.providerId!)) ? { providerId: convo.providerId!, connected: true, coach: convo.coachName! } : null,
    people: convo.kind === 'direct' && coach ? await familyPlayers(db, convo.providerId!, convo.directUserId!, false) : [],
    bookThemIn: coach && !blocked ? await bookThemIn(db, convo) : null,
    pinned: (await maybeOne<{ pinnedAt: Date | null }>(db, `SELECT pinned_at AS "pinnedAt" FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`, [convo.id, actor.userId]))?.pinnedAt != null,
    canBlock: Boolean(blocks && (coach || !blocks.theirs)),
    iBlocked: Boolean(blocks?.mine),
    // Reporter banner flag: true ONLY when the viewer filed a report against
    // the peer (plain self-blocks keep the youBlocked self-state instead).
    // Reported-side and plain-blocked views never carry it (no oracle).
    ...(direct && reportV3Enabled() && blocks?.mine && other && other.id !== actor.userId && (await maybeOne(db,
      `SELECT 1 FROM message_reports WHERE reporter_user_id = $1 AND reported_user_id = $2`,
      [actor.userId, other.id])) ? { pairBlocked: true as const } : {}),
    offeringId: convo.offeringId,
    eventId: convo.eventId,
    optionId: null,
    nextOccurrenceSessionId: nextSession ?? nextDay,
    viewerBookingId: nextSession ? viewerIds.bookingBySession.get(nextSession) ?? null : null,
    viewerRegistrationId: nextDay && convo.eventId ? viewerIds.regByEvent.get(convo.eventId) ?? null : null,
    dates: await datesForThread(db, actor.userId, convo, now),
    pins: await pinsForThread(db, actor, convo.id),
    canReportGroup: !direct && (await groupReportAccess(db, actor, convo)) === 'ok',
    peer: other && other.id !== actor.userId ? { label: other.name, photoUrl: peerShown ? other.photoUrl : null, shownAs: 'real', profile: peerProfile, ...(kids.length ? { children: kids } : {}) } : null,
  }
}

export async function readThread(db: Db, actor: Actor, conversationId: string, at?: Date | null): Promise<{ thread: ThreadView; messages: Message[] }> {
  const convo = await requireMember(db, actor, conversationId)
  const rows = await db.query<MessageRow>(
    `SELECT * FROM (SELECT ${MESSAGE_COLUMNS_SQL}
       ${MESSAGE_JOINS_SQL}
       WHERE m.conversation_id = $1 AND ${UPDATE_VISIBLE_SQL('m', '$2', 'c', 'pr')} ORDER BY m.created_at DESC, m.id DESC LIMIT 200) recent ORDER BY "createdAt", "id"`, [conversationId, actor.userId])
  const messages = await presentMessages(db, actor, convo, rows)
  await db.query(`UPDATE conversation_members SET last_read_at = now(), marked_unread = false WHERE conversation_id = $1 AND user_id = $2`, [conversationId, actor.userId])
  return { thread: await threadViewOf(db, actor, convo, at), messages }
}

function preview(body: string): string {
  return body.length > 160 ? `${body.slice(0, 157)}…` : body
}

export interface RichSend { location?: { lat: number; lng: number; label?: string }; contact?: { playerId?: string; providerId?: string } }

export async function sendMessage(db: Db, actor: Actor, conversationId: string, body: string, mentions?: string[], mentionSpans?: unknown, rich?: RichSend): Promise<Message> {
  const convo = await requireMember(db, actor, conversationId)
  const blocker = await sendBlocker(db, actor, convo)
  if (blocker) throw fail.forbidden(blocker)
  const kind = rich?.contact ? 'contact' as const : rich?.location ? 'location' as const : 'text' as const
  if (kind !== 'text' && (mentions?.length || mentionSpans !== undefined)) throw invalidMention()
  const id = newId('msg')
  return tx(async (t) => {
    if (oneToOne(convo.kind) && mentions?.length) throw invalidMention()
    if (oneToOne(convo.kind) && mentionSpans !== undefined && !(Array.isArray(mentionSpans) && mentionSpans.length === 0)) throw invalidMention()
    let loc: { lat: number; lng: number; label: string | null } | null = null
    let contact: { playerId: string | null; providerId: string | null; name: string } | null = null
    if (rich?.location) {
      const { lat, lng, label } = rich.location
      if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) throw fail.badRequest('That location isn’t valid.', { reason: 'location_invalid' })
      loc = { lat, lng, label: label?.trim() ? label.trim().slice(0, 120) : null }
      if (!body.trim()) body = loc.label ?? 'Shared location'
    }
    if (rich?.contact) {
      const { playerId, providerId } = rich.contact
      if ((playerId ? 1 : 0) + (providerId ? 1 : 0) !== 1) throw fail.badRequest('Share one contact: a player or a coach.', { reason: 'contact_invalid' })
      if (playerId) {
        const p = await maybeOne<{ name: string; junior: boolean }>(t, `SELECT display_name AS name, guardian_user_id IS NOT NULL AS junior FROM players WHERE id = $1`, [playerId])
        if (!p) throw fail.notFound('Player')
        if (p.junior) throw fail.badRequest('Contacts can’t include juniors.', { reason: 'contact_junior' })
        contact = { playerId, providerId: null, name: p.name }
      } else {
        const p = await maybeOne<{ name: string }>(t, `SELECT u.display_name AS name FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1`, [providerId!])
        if (!p) throw fail.notFound('Coach')
        contact = { playerId: null, providerId: providerId!, name: p.name }
      }
      if (!body.trim()) body = contact.name
    }
    const targets = await resolveMentionRefs(t, conversationId, convo.providerId, actor.userId, mentions)
    const mentioned = [...new Set(targets.values())]
    const spans = checkMentionSpans(body, mentions, mentionSpans)
    await t.query(
      `INSERT INTO messages (id, conversation_id, sender_user_id, body, kind, loc_lat, loc_lng, loc_label, contact_player_id, contact_provider_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [id, conversationId, actor.userId, body, kind, loc?.lat ?? null, loc?.lng ?? null, loc?.label ?? null, contact?.playerId ?? null, contact?.providerId ?? null])
    for (const userId of mentioned) await t.query(`INSERT INTO chat_message_mentions (message_id, conversation_id, mentioned_user_id) VALUES ($1, $2, $3)`, [id, conversationId, userId])
    for (const [ordinal, span] of spans.entries()) {
      await t.query(`INSERT INTO chat_message_mention_spans (message_id, ordinal, conversation_id, mentioned_user_id, start_offset, end_offset) VALUES ($1, $2, $3, $4, $5, $6)`,
        [id, ordinal, conversationId, targets.get(span.ref)!, span.start, span.end])
    }
    await t.query(`UPDATE conversations SET last_message_at = now() WHERE id = $1`, [conversationId])
    await t.query(`UPDATE conversation_members SET last_read_at = now() WHERE conversation_id = $1 AND user_id = $2`, [conversationId, actor.userId])
    const host = await isHost(t, convo, actor.userId)
    const me = (await maybeOne<{ alias: string | null; showName: boolean; photoUrl: string | null }>(t,
      `SELECT m.alias, m.show_name AS "showName", u.avatar_url AS "photoUrl" FROM conversation_members m JOIN users u ON u.id = m.user_id
       WHERE m.conversation_id = $1 AND m.user_id = $2`, [conversationId, actor.userId]))!
    const recipients = await t.query<{ userId: string; host: boolean; tier: NotifyTier | 'mute' }>(
      `SELECT m.user_id AS "userId", ${HOST_SQL('m.user_id')} AS host, ${NOTIFY_TIER_SQL('m')} AS tier FROM conversation_members m JOIN conversations c ON c.id = m.conversation_id
       LEFT JOIN providers pr ON pr.id = c.provider_id WHERE m.conversation_id = $1 AND m.user_id <> $2 AND m.left_at IS NULL AND NOT ${MUTED_SQL('m')}`,
      [conversationId, actor.userId])
    const mentionedSet = new Set(mentioned)
    const broadcast = !oneToOne(convo.kind) && convo.kind !== 'adult_group' && convo.mode === 'announcement' && host
    const link = `/messages/${conversationId}`
    for (const r of recipients) {
      const name = oneToOne(convo.kind) ? actor.displayName : memberLabel(r.host, { ...me, mine: false, host, name: actor.displayName })
      const title = oneToOne(convo.kind) ? MESSAGE_COPY.from.replace('{name}', name) : MESSAGE_COPY.fromIn.replace('{name}', name).replace('{title}', convo.title)
      const emailed = await maybeOne(t,
        `SELECT 1 FROM notifications WHERE user_id = $1 AND link = $2 AND email_status <> 'skipped' AND created_at > now() - interval '10 minutes'`, [r.userId, link])
      await enqueue(t, {
        userId: r.userId, kind: broadcast ? 'message.broadcast' : 'message.new', title, body: preview(body),
        link, dedupeKey: `msg:${id}:${r.userId}`, ...(emailed ? { email: false as const } : {}), ...(plainSendPushes(r.tier, mentionedSet.has(r.userId)) ? {} : { push: false as const }),
      })
    }
    const sent = (await mentionSpansFor(t, conversationId, actor.userId, host, [{ key: id, messageId: id, body }])).get(id)
    const contactCard = contact
      ? await resolveContacts(t, actor, [{ id, kind: 'contact', body: contact.name, contactPlayerId: contact.playerId, contactProviderId: contact.providerId } as MessageRow]).then((m) => m.get(id) ?? null)
      : null
    return { id, mentionsMe: false, ...(sent ? { mentionSpans: sent } : {}), kind, body, createdAt: new Date(), mine: true, sentVia: null, fromCoach: host, senderName: actor.displayName, senderUsername: actor.username, senderPhotoUrl: me.photoUrl, system: null, update: null, location: loc, contact: contactCard, senderShownAs: 'real' as const, senderProfile: null }
  })
}

export async function directThread(db: Db, providerId: string, familyUserId: string): Promise<string> {
  const find = () => maybeOne<{ id: string }>(db, `SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'`, [providerId, familyUserId])
  const names = (await maybeOne<{ title: string; providerUserId: string }>(db,
    `SELECT u.display_name AS title, pr.user_id AS "providerUserId" FROM users u, providers pr WHERE u.id = $2 AND pr.id = $1`, [providerId, familyUserId]))!
  if (!(await find())) {
    await db.query(`INSERT INTO conversations (id, provider_id, kind, direct_user_id, title) VALUES ($1, $2, 'direct', $3, $4) ON CONFLICT DO NOTHING`,
      [newId('cnv'), providerId, familyUserId, names.title])
  }
  const id = (await find())!.id
  await db.query(
    `INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2), ($1, $3)
     ON CONFLICT (conversation_id, user_id) DO UPDATE SET left_at = NULL`, [id, names.providerUserId, familyUserId])
  return id
}

async function familyUserOf(db: Db, playerId: string): Promise<string> {
  return (await maybeOne<{ userId: string }>(db, `SELECT COALESCE(guardian_user_id, user_id) AS "userId" FROM players WHERE id = $1`, [playerId]))!.userId
}

export async function startWithClient(db: Db, actor: Actor & { providerId: string }, playerId: string): Promise<string> {
  const row = await maybeOne<{ status: string }>(db, `SELECT status FROM clients WHERE provider_id = $1 AND player_id = $2`, [actor.providerId, playerId])
  if (!row) throw fail.notFound('Student')
  const threadId = await directThread(db, actor.providerId, await familyUserOf(db, playerId))
  if (row.status !== 'active') {
    const blocker = await sendBlocker(db, actor, (await loadConvo(db, threadId))!)
    if (blocker) throw fail.forbidden(blocker)
  }
  return threadId
}

async function providerStartRefusal(db: Db, actor: Actor, providerId: string): Promise<Error | null> {
  const provider = await maybeOne<{ userId: string; name: string }>(db,
    `SELECT pr.user_id AS "userId", u.display_name AS name FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1`, [providerId])
  if (!provider) return fail.notFound('Coach')
  if (provider.userId === actor.userId) return fail.badRequest(MESSAGE_COPY.ownPage)
  if (await isBlocked(db, providerId, actor.userId)) return fail.forbidden(MESSAGE_COPY.pairBlocked, { reason: 'blocked_pair' })
  if (await eitherBlocked(db, actor.userId, provider.userId)) return fail.forbidden(MESSAGE_COPY.pairBlocked, { reason: 'blocked_pair' })
  const s = await standing(db, providerId, actor.userId)
  if (removed(s)) return fail.forbidden(MESSAGE_COPY.removedStudent.replace('{coach}', provider.name))
  if (!(await isConnected(db, actor.userId, provider.userId))) return notConnected(provider.name)
  return null
}

export async function startWithProvider(db: Db, actor: Actor, providerId: string): Promise<string> {
  const refusal = await providerStartRefusal(db, actor, providerId)
  if (refusal) throw refusal
  return directThread(db, providerId, actor.userId)
}

async function pairThread(db: Db, a: string, b: string): Promise<string> {
  const [low, high] = a < b ? [a, b] : [b, a]
  await db.query(`INSERT INTO conversations (id, kind, pair_user_a, pair_user_b, title) VALUES ($1, 'pair', $2, $3, '') ON CONFLICT DO NOTHING`, [newId('cnv'), low, high])
  const id = (await maybeOne<{ id: string }>(db, `SELECT id FROM conversations WHERE kind = 'pair' AND pair_user_a = $1 AND pair_user_b = $2`, [low, high]))!.id
  await db.query(
    `INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2), ($1, $3)
     ON CONFLICT (conversation_id, user_id) DO UPDATE SET left_at = NULL`, [id, low, high])
  return id
}

export async function startWithUser(db: Db, actor: Actor, userId: string): Promise<string> {
  if (userId === actor.userId) throw fail.badRequest(MESSAGE_COPY.ownPage)
  const target = await maybeOne<{ providerId: string | null }>(db,
    `SELECT pr.id AS "providerId" FROM users u LEFT JOIN providers pr ON pr.user_id = u.id WHERE u.id = $1 AND u.onboarded_at IS NOT NULL`, [userId])
  if (!target) throw fail.notFound('Person')
  const connected = await isConnected(db, actor.userId, userId)
  if (!connected && !(await canSee(db, actor, userId))) throw fail.notFound('Person')
  if (await eitherBlocked(db, actor.userId, userId)) throw fail.forbidden(MESSAGE_COPY.pairBlocked, { reason: 'blocked_pair' })
  if (target.providerId && !actor.providerId) return startWithProvider(db, actor, target.providerId)
  if (!connected) throw notConnected(await nameOf(db, userId))
  return oneToOneThread(db, actor.userId, userId)
}

export async function oneToOneThread(db: Db, a: string, b: string): Promise<string> {
  const rows = await db.query<{ userId: string; providerId: string }>(`SELECT user_id AS "userId", id AS "providerId" FROM providers WHERE user_id IN ($1, $2)`, [a, b])
  if (rows.length === 1) return directThread(db, rows[0].providerId, rows[0].userId === a ? b : a)
  return pairThread(db, a, b)
}

export async function startForRegistration(db: Db, actor: Actor, registrationId: string): Promise<string> {
  const reg = await maybeOne<{ providerId: string; bookerId: string }>(db,
    `SELECT e.creator_provider_id AS "providerId", r.booked_by_user_id AS "bookerId" FROM event_registrations r JOIN events e ON e.id = r.event_id WHERE r.id = $1`, [registrationId])
  if (!reg || reg.providerId !== actor.providerId) throw fail.notFound('Sign-up')
  return directThread(db, reg.providerId, reg.bookerId)
}

async function groupConvo(db: Db, insert: { kind: ThreadKind; providerId: string; title: string; mode: ChatMode; column: 'offering_id' | 'event_id' | 'group_id'; value: string }): Promise<string> {
  await db.query(
    `INSERT INTO conversations (id, provider_id, kind, ${insert.column}, title, mode) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
    [newId('cnv'), insert.providerId, insert.kind, insert.value, insert.title, insert.mode])
  const id = (await maybeOne<{ id: string }>(db, `SELECT id FROM conversations WHERE ${insert.column} = $1 AND kind = $2`, [insert.value, insert.kind]))!.id
  await syncMembers(db, id, insert.kind)
  return id
}

export async function createThreadRowsInTx(t: Db, spec: { kind: 'event' | 'offering'; providerId: string; title: string; audience: string; column: 'event_id' | 'offering_id'; value: string }): Promise<string> {
  await t.query(
    `INSERT INTO conversations (id, provider_id, kind, ${spec.column}, title, mode) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
    [newId('cnv'), spec.providerId, spec.kind, spec.value, spec.title, spec.audience === 'juniors' ? 'announcement' : 'chat'])
  const id = (await maybeOne<{ id: string }>(t, `SELECT id FROM conversations WHERE ${spec.column} = $1 AND kind = $2`, [spec.value, spec.kind]))!.id
  await syncMemberRows(t, id, spec.kind)
  return id
}

export async function settleAliases(conversationId: string): Promise<void> {
  try {
    await assignAliases(conversationId)
  } catch (error) {
    logger.warn('chat.alias_settle_failed', { conversationId, error })
  }
}

export async function offeringThread(db: Db, providerId: string, offeringId: string): Promise<string> {
  const offering = await maybeOne<{ title: string; audience: string }>(db,
    `SELECT o.title, o.audience FROM offerings o WHERE o.id = $1 AND o.provider_id = $2 AND COALESCE(cardinality(o.repeat_weekdays), 0) = 0 AND ${GROUP_OFFERING('o')}`, [offeringId, providerId])
  if (!offering) throw fail.notFound('Group')
  return groupConvo(db, { kind: 'offering', providerId, title: offering.title, mode: offering.audience === 'juniors' ? 'announcement' : 'chat', column: 'offering_id', value: offeringId })
}

// Build 78 (2): one normal group chat per booked date of a repeating series
// ("{title} · {Wed Dec 16}"): coach + that date's booked players only. No
// whole-series chat for repeating offerings (offeringThread refuses them).
export const perDateTitle = (title: string, startsAt: Date, timeZone: string): string => {
  const at = new Date(startsAt)
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' }).format(at)
  const monthDay = new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric' }).format(at)
  return `${title} · ${weekday} ${monthDay}`
}

export async function sessionThread(t: Db, session: { id: string; offeringId: string; providerId: string; title: string; audience: string; startsAt: Date; timezone: string }): Promise<string> {
  await t.query(
    `INSERT INTO conversations (id, provider_id, kind, offering_id, session_id, title, mode) VALUES ($1, $2, 'offering', $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
    [newId('cnv'), session.providerId, session.offeringId, session.id, perDateTitle(session.title, session.startsAt, session.timezone), session.audience === 'juniors' ? 'announcement' : 'chat'])
  const id = (await maybeOne<{ id: string }>(t, `SELECT id FROM conversations WHERE session_id = $1 AND kind = 'offering'`, [session.id]))!.id
  await syncMemberRows(t, id, 'offering')
  return id
}

export async function isRepeatingOffering(db: Db, offeringId: string): Promise<boolean> {
  return Boolean(await maybeOne(db, `SELECT 1 FROM offerings WHERE id = $1 AND COALESCE(cardinality(repeat_weekdays), 0) > 0`, [offeringId]))
}

// Build 78 (2): per-date chats leave the active list silently 24h after the
// session ends. They stay readable (Search, Calendar) but read-only.
export async function archivePastSessionChats(db: Db): Promise<number> {
  return (await db.query<{ id: string }>(
    `UPDATE conversations SET archived_at = now() WHERE kind = 'offering' AND session_id IS NOT NULL AND archived_at IS NULL
     AND EXISTS (SELECT 1 FROM sessions s WHERE s.id = conversations.session_id AND s.ends_at < now() - make_interval(hours => 24)) RETURNING id`)).length
}

export async function startOfferingThread(db: Db, actor: Actor, offeringId: string): Promise<string> {
  if (actor.providerId) {
    try {
      return await offeringThread(db, actor.providerId, offeringId)
    } catch (e) {
      // A private (non-group) offering has no group thread: resolve the
      // booked participant's 1:1 instead. Nothing booked → keep not_found.
      // Repeating series have per-date chats only: never fall back.
      if (!(e instanceof AppError) || e.code !== 'not_found') throw e
      if (await isRepeatingOffering(db, offeringId)) throw e
      const [bk] = await db.query<{ playerId: string }>(
        `SELECT b.player_id AS "playerId" FROM bookings b JOIN sessions s ON s.id = b.session_id
         WHERE s.offering_id = $1 AND s.provider_id = $2 AND b.player_id IS NOT NULL
           AND b.status NOT IN ('cancelled', 'expired', 'declined')
         ORDER BY s.starts_at, b.created_at, b.id LIMIT 1`,
        [offeringId, actor.providerId],
      )
      if (!bk) throw e
      return startWithClient(db, { ...actor, providerId: actor.providerId }, bk.playerId)
    }
  }
  const [row] = await db.query<{ providerId: string; coachUserId: string }>(
    `SELECT o.provider_id AS "providerId", pr.user_id AS "coachUserId" FROM offerings o JOIN providers pr ON pr.id = o.provider_id
     WHERE o.id = $1 AND COALESCE(cardinality(o.repeat_weekdays), 0) = 0 AND ${GROUP_OFFERING('o')} AND EXISTS (
       SELECT 1 FROM bookings b JOIN sessions s ON s.id = b.session_id
       WHERE b.offering_id = o.id AND b.booked_by_user_id = $2 AND (${IN_GROUP} OR (${UPCOMING_BOOKING('$3::timestamptz')})))`,
    [offeringId, actor.userId, businessNow()])
  if (!row) throw fail.notFound('Group')
  if (await eitherBlocked(db, row.coachUserId, actor.userId)) throw fail.notFound('Group')
  return offeringThread(db, row.providerId, offeringId)
}

// Build 78 (2): open a repeating series' per-date chat for one session.
export async function startSessionThread(db: Db, actor: Actor, sessionId: string): Promise<string> {
  const [s] = await db.query<{ offeringId: string; providerId: string; title: string; audience: string; startsAt: Date; timezone: string; kind: string; repeating: boolean }>(
    `SELECT s.offering_id AS "offeringId", s.provider_id AS "providerId", o.title, o.audience, s.starts_at AS "startsAt", o.timezone, o.kind, o.repeat_weekdays IS NOT NULL AS repeating
     FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1`, [sessionId])
  if (!s) throw fail.notFound('Session')
  if (!['group', 'semi_private'].includes(s.kind) || !s.repeating) {
    return startOfferingThread(db, actor, s.offeringId)
  }
  // The open gate mirrors membership (qualifyingSql): waitlisted players are
  // refused here, not handed a thread id they can neither list nor post in.
  const member = actor.providerId === s.providerId || Boolean(await maybeOne(db,
    `SELECT 1 FROM bookings b LEFT JOIN players p ON p.id = b.player_id JOIN sessions s ON s.id = b.session_id
     WHERE b.session_id = $1 AND (${IN_GROUP} OR (${UPCOMING_BOOKING('$3::timestamptz')})) AND (b.booked_by_user_id = $2 OR p.user_id = $2 OR p.guardian_user_id = $2) LIMIT 1`,
    [sessionId, actor.userId, businessNow()]))
  if (!member) throw fail.notFound('Session')
  return tx((t) => sessionThread(t, { id: sessionId, offeringId: s.offeringId, providerId: s.providerId, title: s.title, audience: s.audience, startsAt: s.startsAt, timezone: s.timezone }))
}

export async function eventThread(db: Db, eventId: string): Promise<string> {
  const event = await maybeOne<{ title: string; providerId: string; audience: string; kind: string }>(db,
    `SELECT title, creator_provider_id AS "providerId", audience, kind FROM events WHERE id = $1`, [eventId])
  if (!event) throw fail.notFound('Event')
  const mode: ChatMode = event.audience === 'juniors' ? 'announcement' : 'chat'
  return groupConvo(db, { kind: 'event', providerId: event.providerId, title: event.title, mode, column: 'event_id', value: eventId })
}

export async function groupThread(db: Db, providerId: string, groupId: string): Promise<string> {
  const group = await maybeOne<{ name: string; juniors: boolean }>(db,
    `SELECT g.name, EXISTS (SELECT 1 FROM student_group_members gm JOIN players p ON p.id = gm.player_id WHERE gm.group_id = g.id AND p.guardian_user_id IS NOT NULL) AS juniors
     FROM student_groups g WHERE g.id = $1 AND g.provider_id = $2`, [groupId, providerId])
  if (!group) throw fail.notFound('Group')
  return groupConvo(db, { kind: 'group', providerId, title: group.name, mode: group.juniors ? 'announcement' : 'chat', column: 'group_id', value: groupId })
}

export interface Member { ref?: string; admin?: boolean; mention: string | null; label: string; username: string | null; photoUrl: string | null; me: boolean; coach: boolean; shownAs: ShownAs; profile: ProfileTarget | null; tap?: MemberTap; players?: Person[] }

async function leaveBlocker(db: Db, convo: Convo, userId: string): Promise<string | null> {
  if (convo.kind === 'offering') {
    const booked = await maybeOne(db,
      `SELECT 1 FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN conversations c ON c.id = $1
       WHERE b.offering_id = c.offering_id AND (c.session_id IS NULL OR b.session_id = c.session_id) AND b.booked_by_user_id = $2
         AND b.status IN ('confirmed','invited','requested') AND s.status = 'scheduled' AND s.ends_at > $3::timestamptz`, [convo.id, userId, businessNow()])
    return booked ? MESSAGE_COPY.leaveBooked : null
  }
  if (convo.kind === 'event') {
    const booked = await maybeOne(db,
      `SELECT 1 FROM event_registrations r JOIN events e ON e.id = r.event_id WHERE r.event_id = $1 AND r.booked_by_user_id = $2
         AND r.status IN ('held','confirmed','waitlisted','offered') AND e.status = 'published'
         AND (SELECT max(d.ends_at) FROM event_days d WHERE d.event_id = e.id) > $3::timestamptz`, [convo.eventId, userId, businessNow()])
    return booked ? MESSAGE_COPY.leaveBooked : null
  }
  return null
}

async function parentNameWarning(db: Db, convo: Convo, viewerHost: boolean, userId: string): Promise<boolean> {
  if (oneToOne(convo.kind) || viewerHost) return false
  const sql = qualifyingSql(convo.kind, true, '$3')
  if (!sql) return false
  return Boolean(await maybeOne(db, `SELECT 1 FROM (${sql}) q WHERE q.u = $2 AND ${NOT_BLOCKED} LIMIT 1`, [convo.id, userId, businessNow()]))
}

export async function listMembers(db: Db, actor: Actor, conversationId: string, mentionPicker = false): Promise<{ members: Member[]; muted: boolean; notifyTier: NotifyTier | 'mute'; muteUntil: Date | null; muteChoice: MuteChoice; showName: boolean; showNameParentWarning: boolean; canLeave: boolean; leaveReason: string | null; canReportGroup: boolean }> {
  const convo = await requireMember(db, actor, conversationId)
  const viewerHost = await isHost(db, convo, actor.userId)
  const rows = await db.query<{ userId: string; name: string; username: string; host: boolean; showName: boolean; alias: string | null; photoUrl: string | null }>(
    `SELECT u.id AS "userId", u.display_name AS name, u.username, ${HOST_SQL('u.id')} AS host, m.show_name AS "showName", m.alias, u.avatar_url AS "photoUrl"
     FROM conversation_members m JOIN users u ON u.id = m.user_id JOIN conversations c ON c.id = m.conversation_id LEFT JOIN providers pr ON pr.id = c.provider_id
     WHERE m.conversation_id = $1 AND m.left_at IS NULL AND (c.kind <> 'adult_group' OR u.deleted_at IS NULL) ORDER BY ${HOST_SQL('u.id')} DESC, m.joined_at, u.id`, [conversationId])
  const mentionable = oneToOne(convo.kind) ? new Set<string>() : new Set(await mentionableUsers(db, conversationId, convo.providerId, actor.userId))
  const memberShownAs = (r: (typeof rows)[number]): ShownAs => (oneToOne(convo.kind) ? 'real' : shownAsOf(viewerHost, { ...r, mine: r.userId === actor.userId }))
  if (mentionPicker) {
    const members = rows.filter((r) => mentionable.has(r.userId)).map((r): Member => {
      const shown = { ...r, mine: false }
      return { mention: mentionRef(conversationId, actor.userId, r.userId), label: memberLabel(viewerHost, shown),
        photoUrl: memberPhoto(viewerHost, shown), username: null, me: false, coach: r.host, shownAs: memberShownAs(r), profile: null }
    })
    return { members, muted: convo.muted, notifyTier: convo.notifyTier, muteUntil: convo.muteUntil, muteChoice: convo.muteChoice, showName: false, showNameParentWarning: false, canLeave: false, leaveReason: null, canReportGroup: false }
  }
  const targets = await profileTargets(db, actor.userId, rows.map((r) => ({ userId: r.userId, shownAs: memberShownAs(r) })))
  const members: Member[] = []
  for (const r of rows) {
    const me = r.userId === actor.userId
    const shown = { ...r, mine: me }
    const shownAs = memberShownAs(r)
    const profile = shownAs === 'real' ? targets.get(r.userId) ?? null : null
    const mention = mentionable.has(r.userId) ? mentionRef(conversationId, actor.userId, r.userId) : null
    const member: Member = oneToOne(convo.kind) ? { mention, label: r.name, username: r.username, photoUrl: r.photoUrl, me, coach: r.host, shownAs, profile }
      : { mention, label: memberLabel(viewerHost, shown), username: memberUsername(viewerHost, shown), photoUrl: memberPhoto(viewerHost, shown), me, coach: r.host, shownAs, profile }
    if (convo.kind === 'adult_group') {
      member.ref = memberRef(conversationId, actor.userId, r.userId)
      member.admin = r.userId === convo.ownerUserId
    }
    if (viewerHost && !r.host) member.players = convo.kind === 'direct' ? await familyPlayers(db, convo.providerId!, r.userId, false) : await sourcePlayers(db, convo, r.userId)
    members.push(member)
  }
  if (convo.kind === 'adult_group') members.sort((a, b) => (a.ref! < b.ref! ? -1 : a.ref! > b.ref! ? 1 : 0))
  const leaveReason = oneToOne(convo.kind) || viewerHost ? null : await leaveBlocker(db, convo, actor.userId)
  const showName = rows.find((r) => r.userId === actor.userId)?.showName ?? false
  const showNameParentWarning = await parentNameWarning(db, convo, viewerHost, actor.userId)
  return { members, muted: convo.muted, notifyTier: convo.notifyTier, muteUntil: convo.muteUntil, muteChoice: convo.muteChoice, showName, showNameParentWarning, canLeave: !oneToOne(convo.kind) && !viewerHost && !leaveReason, leaveReason,
    canReportGroup: !oneToOne(convo.kind) && (await groupReportAccess(db, actor, convo)) === 'ok' }
}

export async function setShowName(db: Db, actor: Actor, conversationId: string, show: boolean): Promise<void> {
  const convo = await requireMember(db, actor, conversationId)
  if (oneToOne(convo.kind)) throw fail.badRequest(MESSAGE_COPY.onlyGroups)
  await db.query(`UPDATE conversation_members SET show_name = $3 WHERE conversation_id = $1 AND user_id = $2`, [conversationId, actor.userId, show])
}

export async function setMuted(db: Db, actor: Actor, conversationId: string, muted: boolean): Promise<void> {
  await requireMember(db, actor, conversationId)
  await db.query(
    `UPDATE conversation_members SET muted_at = CASE WHEN $3 THEN now() END, mute_until = NULL, mute_choice = NULL, notify_tier = CASE WHEN $3 THEN 'all' ELSE notify_tier END
     WHERE conversation_id = $1 AND user_id = $2`, [conversationId, actor.userId, muted])
}

export async function setNotify(db: Db, actor: Actor, conversationId: string, input: { tier: NotifyTier } | { mute: MuteFor }): Promise<{ notifyTier: NotifyTier | 'mute'; muted: boolean; muteUntil: Date | null; muteChoice: MuteChoice }> {
  const convo = await requireMember(db, actor, conversationId)
  if (oneToOne(convo.kind)) throw fail.badRequest(MESSAGE_COPY.onlyGroups)
  if ('tier' in input) {
    await db.query(`UPDATE conversation_members SET notify_tier = $3, muted_at = NULL, mute_until = NULL, mute_choice = NULL WHERE conversation_id = $1 AND user_id = $2`, [conversationId, actor.userId, input.tier])
  } else if (input.mute === 'always') {
    await db.query(`UPDATE conversation_members SET notify_tier = 'all', muted_at = now(), mute_until = NULL, mute_choice = NULL WHERE conversation_id = $1 AND user_id = $2`, [conversationId, actor.userId])
  } else {
    await db.query(`UPDATE conversation_members SET notify_tier = 'all', muted_at = NULL, mute_until = now() + $3::interval, mute_choice = $4 WHERE conversation_id = $1 AND user_id = $2`,
      [conversationId, actor.userId, MUTE_INTERVALS[input.mute], input.mute])
  }
  const after = await requireMember(db, actor, conversationId)
  return { notifyTier: after.notifyTier, muted: after.muted, muteUntil: after.muteUntil, muteChoice: after.muteChoice }
}

export async function setUnread(db: Db, actor: Actor, conversationId: string, unread: boolean): Promise<void> {
  await requireMember(db, actor, conversationId)
  await db.query(`UPDATE conversation_members SET marked_unread = $3, last_read_at = CASE WHEN $3 THEN last_read_at ELSE now() END WHERE conversation_id = $1 AND user_id = $2`,
    [conversationId, actor.userId, unread])
}

export async function pinThread(db: Db, actor: Actor, conversationId: string): Promise<{ pinned: boolean }> {
  await requireMember(db, actor, conversationId)
  await db.query(`UPDATE conversation_members SET pinned_at = clock_timestamp(),
      pin_rank = (SELECT COALESCE(MAX(pin_rank), 0) + 1 FROM conversation_members WHERE user_id = $2)
    WHERE conversation_id = $1 AND user_id = $2`,
    [conversationId, actor.userId])
  return { pinned: true }
}

export async function unpinThread(db: Db, actor: Actor, conversationId: string): Promise<{ pinned: boolean }> {
  await requireMember(db, actor, conversationId)
  await db.query(`UPDATE conversation_members SET pinned_at = NULL, pin_rank = NULL WHERE conversation_id = $1 AND user_id = $2`,
    [conversationId, actor.userId])
  return { pinned: false }
}

export async function moveThreadPin(db: Db, actor: Actor, conversationId: string, beforeId: string | null): Promise<{ moved: boolean }> {
  await requireMember(db, actor, conversationId)
  const self = await maybeOne<{ rank: number | null }>(db,
    `SELECT pin_rank AS rank FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`, [conversationId, actor.userId])
  if (self?.rank == null) throw fail.conflict('Pin this chat before reordering it.', { reason: 'not_pinned' })
  if (beforeId === conversationId) return { moved: false }
  if (beforeId !== null) {
    await requireMember(db, actor, beforeId)
    const target = await maybeOne<{ rank: number | null }>(db,
      `SELECT pin_rank AS rank FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`, [beforeId, actor.userId])
    if (target?.rank == null) throw fail.conflict('Pin this chat before reordering it.', { reason: 'not_pinned' })
  }
  const pinned = await db.query<{ id: string; rank: number }>(
    `SELECT conversation_id AS id, pin_rank AS rank FROM conversation_members WHERE user_id = $1 AND pin_rank IS NOT NULL ORDER BY pin_rank ASC, conversation_id`, [actor.userId])
  if (beforeId === null) {
    if (pinned[pinned.length - 1].id === conversationId) return { moved: false }
    const rest = pinned.filter((r) => r.id !== conversationId)
    await db.query(`UPDATE conversation_members SET pin_rank = $3 WHERE conversation_id = $1 AND user_id = $2`,
      [conversationId, actor.userId, rest.length ? rest[rest.length - 1].rank + 1 : 0])
    return { moved: true }
  }
  const selfIdx = pinned.findIndex((r) => r.id === conversationId)
  const rest = pinned.filter((r) => r.id !== conversationId)
  const at = rest.findIndex((r) => r.id === beforeId)
  if (selfIdx === pinned.findIndex((r) => r.id === beforeId) - 1) return { moved: false }
  const target = rest[at].rank
  const rank = at === 0 ? target - 1 : (rest[at - 1].rank + target) / 2
  await db.query(`UPDATE conversation_members SET pin_rank = $3 WHERE conversation_id = $1 AND user_id = $2`,
    [conversationId, actor.userId, rank])
  return { moved: true }
}

export async function hideThread(db: Db, actor: Actor, conversationId: string): Promise<void> {
  // Build 80: Delete-for-me covers every thread kind, active groups included.
  // Per member/thread only (hidden_at on this member's row); mute, notify tier
  // and history are untouched, so Delete never loses Mute.
  await requireMember(db, actor, conversationId)
  await db.query(`UPDATE conversation_members SET hidden_at = clock_timestamp(), marked_unread = false, last_read_at = now() WHERE conversation_id = $1 AND user_id = $2`, [conversationId, actor.userId])
}

const CIVIL_DATE = /^\d{4}-\d{2}-\d{2}$/

export async function threadDates(db: Db, actor: Actor, conversationId: string, now?: Date | null): Promise<ThreadDate[]> {
  const convo = await requireMember(db, actor, conversationId)
  return datesForThread(db, actor.userId, convo, now ?? businessNow())
}

async function datesForThread(db: Db, userId: string, convo: { id: string; offeringId: string | null; eventId: string | null }, now: Date): Promise<ThreadDate[]> {
  const conversationId = convo.id
  const removed = new Set((await db.query<{ date: string }>(
    `SELECT date FROM chat_thread_removed_dates WHERE conversation_id = $1 AND user_id = $2`, [conversationId, userId])).map((r) => r.date))
  const out: ThreadDate[] = []
  if (convo.offeringId) {
    const rows = await db.query<{ date: string; startsAt: Date; endsAt: Date; timezone: string; sessionId: string; threadId: string | null }>(
      `SELECT (s.starts_at AT TIME ZONE o.timezone)::date::text AS date, s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone,
         s.id AS "sessionId",
         (SELECT c2.id FROM conversations c2 WHERE c2.session_id = s.id AND c2.kind = 'offering') AS "threadId"
       FROM sessions s JOIN offerings o ON o.id = s.offering_id
       WHERE s.offering_id = $1 AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz
       ORDER BY s.starts_at, s.id`, [convo.offeringId, now])
    const dateIds = [...new Set(rows.map((r) => r.threadId).filter((x): x is string => x !== null))]
    const memberOf = dateIds.length ? new Set((await db.query<{ id: string }>(
      `SELECT conversation_id AS id FROM conversation_members WHERE conversation_id = ANY($1::text[]) AND user_id = $2 AND left_at IS NULL`,
      [dateIds, userId])).map((r) => r.id)) : new Set<string>()
    const gated = (threadId: string | null) => (threadId && memberOf.has(threadId) ? threadId : null)
    const previews = await threadPreviews(db, userId, rows.map((r) => gated(r.threadId)))
    for (const r of rows) {
      if (removed.has(r.date)) continue
      const link = gated(r.threadId)
      out.push({ date: r.date, startsAt: r.startsAt.toISOString(), endsAt: r.endsAt.toISOString(), timezone: r.timezone, preview: link ? previews.get(link) ?? null : null, sessionId: r.sessionId, dayId: null, threadId: link })
    }
  } else if (convo.eventId) {
    const rows = await db.query<{ date: string; startsAt: Date; endsAt: Date; timezone: string; dayId: string }>(
      `SELECT (d.starts_at AT TIME ZONE e.timezone)::date::text AS date, d.starts_at AS "startsAt", d.ends_at AS "endsAt", e.timezone, d.id AS "dayId"
       FROM event_days d JOIN events e ON e.id = d.event_id
       WHERE d.event_id = $1 AND d.status = 'scheduled' AND d.starts_at > $2::timestamptz
       ORDER BY d.starts_at, d.id`, [convo.eventId, now])
    const previews = await threadPreviews(db, userId, [conversationId])
    for (const r of rows) if (!removed.has(r.date)) out.push({ date: r.date, startsAt: r.startsAt.toISOString(), endsAt: r.endsAt.toISOString(), timezone: r.timezone, preview: previews.get(conversationId) ?? null, sessionId: null, dayId: r.dayId, threadId: conversationId })
  }
  return out
}

export interface ThreadLocation { id: string; title: string; startsAt: string; endsAt: string; timezone: string; lat: number; lng: number }

export async function threadLocations(db: Db, actor: Actor, conversationId: string, now?: Date | null): Promise<ThreadLocation[]> {
  const seen = await loadConvo(db, conversationId)
  if (!seen) throw fail.notFound('Conversation')
  const theirs = actor.userId === seen.providerUserId
    ? (seen.directUserId ?? (await maybeOne<{ id: string }>(db,
      `SELECT user_id AS id FROM conversation_members WHERE conversation_id = $1 AND user_id <> $2 AND user_id <> $3 AND left_at IS NULL ORDER BY user_id LIMIT 1`,
      [conversationId, actor.userId, seen.providerUserId ?? '']))?.id ?? null)
    : seen.providerUserId
  if (theirs && theirs !== actor.userId && await eitherBlocked(db, actor.userId, theirs)) {
    throw fail.forbidden(MESSAGE_COPY.pairBlocked, { reason: 'blocked_pair' })
  }
  const convo = await requireMember(db, actor, conversationId)
  return locationsForThread(db, actor, convo, now ?? businessNow())
}

async function locationsForThread(db: Db, actor: Actor, convo: { id: string; kind: string; providerId: string | null; directUserId: string | null; providerUserId: string | null; sessionId: string | null; offeringId: string | null; eventId: string | null }, now: Date): Promise<ThreadLocation[]> {
  const household = (n: number) => `(b.booked_by_user_id = $${n} OR p.user_id = $${n} OR p.guardian_user_id = $${n})`
  const isCoach = !!actor.providerId && actor.providerId === convo.providerId
  const out = new Map<string, ThreadLocation>()
  const place = (id: string, title: string | null, startsAt: Date, endsAt: Date, timezone: string, lat: number | null, lng: number | null) => {
    if (!title || lat === null || lng === null || out.has(id)) return
    out.set(id, { id, title, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), timezone, lat, lng })
  }
  if (convo.kind === 'direct' && convo.providerId) {
    const family = convo.directUserId
      ?? (await maybeOne<{ id: string }>(db,
        `SELECT user_id AS id FROM conversation_members WHERE conversation_id = $1 AND user_id <> $2 AND user_id <> $3 AND left_at IS NULL ORDER BY user_id LIMIT 1`,
        [convo.id, actor.userId, convo.providerUserId ?? '']))?.id ?? null
    if (family) {
      const sess = await db.query<{ id: string; startsAt: Date; endsAt: Date; timezone: string; title: string | null; lat: number | null; lng: number | null; courtId: string | null; scLat: number | null; scLng: number | null; cLat: number | null; cLng: number | null }>(
        `SELECT s.id, s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone,
           COALESCE(sc.name, c.name, o.location_name) AS title, s.court_id AS "courtId",
           sc.latitude AS "scLat", sc.longitude AS "scLng", c.latitude AS "cLat", c.longitude AS "cLng"
         FROM sessions s JOIN offerings o ON o.id = s.offering_id
         LEFT JOIN courts sc ON sc.id = s.court_id LEFT JOIN courts c ON c.id = o.court_id
         WHERE s.provider_id = $1 AND s.status = 'scheduled' AND s.ends_at > $2::timestamptz
           AND EXISTS (SELECT 1 FROM bookings b LEFT JOIN players p ON p.id = b.player_id
             WHERE b.session_id = s.id AND b.status = 'confirmed' AND ${household(3)})
         ORDER BY s.starts_at, s.id`, [convo.providerId, now, family])
      for (const r of sess) place(r.id, r.title, r.startsAt, r.endsAt, r.timezone, r.courtId ? r.scLat : r.cLat, r.courtId ? r.scLng : r.cLng)
      const days = await db.query<{ id: string; startsAt: Date; endsAt: Date; timezone: string; title: string | null; lat: number | null; lng: number | null }>(
        `SELECT d.id, d.starts_at AS "startsAt", d.ends_at AS "endsAt", e.timezone,
           COALESCE(c.name, e.location_name) AS title, c.latitude AS lat, c.longitude AS lng
         FROM event_days d JOIN events e ON e.id = d.event_id LEFT JOIN courts c ON c.id = e.court_id
         WHERE e.creator_provider_id = $1 AND d.status = 'scheduled' AND d.ends_at > $2::timestamptz
           AND EXISTS (SELECT 1 FROM event_registrations r JOIN event_options o ON o.id = r.option_id LEFT JOIN players p ON p.id = r.player_id
             WHERE r.event_id = e.id AND r.status = 'confirmed' AND d.id = ANY(COALESCE(r.day_ids, o.day_ids))
               AND (r.booked_by_user_id = $3 OR p.user_id = $3 OR p.guardian_user_id = $3))
         ORDER BY d.starts_at, d.id`, [convo.providerId, now, family])
      for (const r of days) place(r.id, r.title, r.startsAt, r.endsAt, r.timezone, r.lat, r.lng)
    }
  }
  if (convo.sessionId || convo.offeringId) {
    const rows = await db.query<{ id: string; startsAt: Date; endsAt: Date; timezone: string; title: string | null; lat: number | null; lng: number | null; courtId: string | null; scLat: number | null; scLng: number | null; cLat: number | null; cLng: number | null }>(
      `SELECT s.id, s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone,
         COALESCE(sc.name, c.name, o.location_name) AS title, s.court_id AS "courtId",
         sc.latitude AS "scLat", sc.longitude AS "scLng", c.latitude AS "cLat", c.longitude AS "cLng"
       FROM sessions s JOIN offerings o ON o.id = s.offering_id
       LEFT JOIN courts sc ON sc.id = s.court_id LEFT JOIN courts c ON c.id = o.court_id
       WHERE (s.id = $1 OR s.offering_id = $2) AND s.status = 'scheduled' AND s.ends_at > $3::timestamptz
       ORDER BY s.starts_at, s.id`, [convo.sessionId, convo.offeringId, now])
    const enrolled = new Set(isCoach
      ? (await db.query<{ id: string }>(`SELECT DISTINCT b.session_id AS id FROM bookings b WHERE b.session_id = ANY($1::text[]) AND b.status = 'confirmed'`, [rows.map((r) => r.id)])).map((r) => r.id)
      : (await db.query<{ id: string }>(
        `SELECT DISTINCT b.session_id AS id FROM bookings b LEFT JOIN players p ON p.id = b.player_id WHERE b.session_id = ANY($1::text[]) AND b.status = 'confirmed' AND ${household(2)}`, [rows.map((r) => r.id), actor.userId])).map((r) => r.id))
    for (const r of rows) {
      if (!enrolled.has(r.id)) continue
      const lat = r.courtId ? r.scLat : r.cLat
      const lng = r.courtId ? r.scLng : r.cLng
      place(r.id, r.title, r.startsAt, r.endsAt, r.timezone, lat, lng)
    }
  }
  if (convo.eventId) {
    const rows = await db.query<{ id: string; startsAt: Date; endsAt: Date; timezone: string; title: string | null; lat: number | null; lng: number | null }>(
      `SELECT d.id, d.starts_at AS "startsAt", d.ends_at AS "endsAt", e.timezone,
         COALESCE(c.name, e.location_name) AS title, c.latitude AS lat, c.longitude AS lng
       FROM event_days d JOIN events e ON e.id = d.event_id LEFT JOIN courts c ON c.id = e.court_id
       WHERE d.event_id = $1 AND d.status = 'scheduled' AND d.ends_at > $2::timestamptz
       ORDER BY d.starts_at, d.id`, [convo.eventId, now])
    const cover = `d.id = ANY(COALESCE(r.day_ids, o.day_ids))`
    const enrolled = new Set(isCoach
      ? (await db.query<{ id: string }>(
        `SELECT DISTINCT d.id FROM event_days d JOIN events e ON e.id = d.event_id JOIN event_registrations r ON r.event_id = e.id JOIN event_options o ON o.id = r.option_id
         WHERE d.id = ANY($1::text[]) AND r.status = 'confirmed' AND ${cover}`, [rows.map((r) => r.id)])).map((r) => r.id)
      : (await db.query<{ id: string }>(
        `SELECT DISTINCT d.id FROM event_days d JOIN events e ON e.id = d.event_id JOIN event_registrations r ON r.event_id = e.id JOIN event_options o ON o.id = r.option_id LEFT JOIN players p ON p.id = r.player_id
         WHERE d.id = ANY($1::text[]) AND r.status = 'confirmed' AND ${cover} AND (r.booked_by_user_id = $2 OR p.user_id = $2 OR p.guardian_user_id = $2)`, [rows.map((r) => r.id), actor.userId])).map((r) => r.id))
    for (const r of rows) if (enrolled.has(r.id)) place(r.id, r.title, r.startsAt, r.endsAt, r.timezone, r.lat, r.lng)
  }
  const at = now.getTime()
  return [...out.values()].sort((a, b) => {
    const aa = Date.parse(a.startsAt) <= at ? 0 : 1
    const bb = Date.parse(b.startsAt) <= at ? 0 : 1
    return aa - bb || Date.parse(a.startsAt) - Date.parse(b.startsAt) || (a.id < b.id ? -1 : 1)
  })
}

async function threadPreviews(db: Db, userId: string, threadIds: (string | null)[]): Promise<Map<string, string>> {
  const ids = [...new Set(threadIds.filter((x): x is string => x !== null))]
  const out = new Map<string, string>()
  if (!ids.length) return out
  const rows = await db.query<{ threadId: string; body: string }>(
    `SELECT DISTINCT ON (m.conversation_id) m.conversation_id AS "threadId", m.body
     FROM messages m JOIN conversations c ON c.id = m.conversation_id LEFT JOIN providers pr ON pr.id = c.provider_id
     WHERE m.conversation_id = ANY($1::text[]) AND m.kind = 'text' AND ${UPDATE_VISIBLE_SQL('m', '$2::text', 'c', 'pr')}
     ORDER BY m.conversation_id, m.created_at DESC, m.id DESC`, [ids, userId])
  for (const r of rows) out.set(r.threadId, r.body.length > 160 ? `${r.body.slice(0, 157)}…` : r.body)
  return out
}

export async function hideThreadDate(db: Db, actor: Actor, conversationId: string, date: string): Promise<{ hidden: boolean }> {
  await requireMember(db, actor, conversationId)
  if (!CIVIL_DATE.test(date)) throw fail.badRequest('That date isn’t valid.', { reason: 'date_invalid' })
  await db.query(`INSERT INTO chat_thread_removed_dates (conversation_id, user_id, date) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
    [conversationId, actor.userId, date])
  return { hidden: true }
}

export async function restoreThreadDate(db: Db, actor: Actor, conversationId: string, date: string): Promise<{ restored: boolean }> {
  await requireMember(db, actor, conversationId)
  if (!CIVIL_DATE.test(date)) throw fail.badRequest('That date isn’t valid.', { reason: 'date_invalid' })
  await db.query(`DELETE FROM chat_thread_removed_dates WHERE conversation_id = $1 AND user_id = $2 AND date = $3`,
    [conversationId, actor.userId, date])
  return { restored: true }
}

export async function pinsForThread(db: Db, actor: Actor, conversationId: string): Promise<ThreadPin[]> {
  const rows = await db.query<{ id: string; messageId: string | null; originAt: Date }>(
    `SELECT p.id,
       (SELECT m.id FROM messages m JOIN conversations c ON c.id = m.conversation_id LEFT JOIN providers pr ON pr.id = c.provider_id
        WHERE m.id = COALESCE(p.message_id, (SELECT a.message_id FROM chat_group_announcements a WHERE a.id = p.announcement_id)) AND m.conversation_id = p.conversation_id AND m.kind = 'text'
          AND ${UPDATE_VISIBLE_SQL('m', '$2::text', 'c', 'pr')}) AS "messageId",
       p.origin_at AS "originAt"
     FROM chat_group_pins p WHERE p.conversation_id = $1 ORDER BY p.origin_at ASC, p.id ASC LIMIT 20`, [conversationId, actor.userId])
  return rows.map((r) => ({ id: r.id, messageId: r.messageId, originAt: r.originAt }))
}

export async function leaveThread(db: Db, actor: Actor, conversationId: string): Promise<void> {
  const convo = await requireMember(db, actor, conversationId)
  if (oneToOne(convo.kind) || await isHost(db, convo, actor.userId)) throw fail.badRequest(MESSAGE_COPY.cantLeave)
  const reason = await leaveBlocker(db, convo, actor.userId)
  if (reason) throw fail.conflict(reason)
  await db.query(`UPDATE conversation_members SET left_at = now(), left_by_sync = false WHERE conversation_id = $1 AND user_id = $2`, [conversationId, actor.userId])
}

type CoachView = Convo & { providerId: string; providerUserId: string; coachName: string }

function asCoach(convo: Convo, actor: Actor): CoachView {
  if (!convo.providerId || !convo.providerUserId || actor.userId !== convo.providerUserId) throw fail.forbidden()
  return { ...convo, providerId: convo.providerId, providerUserId: convo.providerUserId, coachName: convo.coachName ?? '' }
}

export async function requireCoachThread(db: Db, actor: Actor, conversationId: string): Promise<CoachView> {
  return asCoach(await requireMember(db, actor, conversationId), actor)
}

export async function requireCoachThreadRows(db: Db, actor: Actor, conversationId: string): Promise<CoachView> {
  return asCoach(await requireMemberRows(db, actor, conversationId), actor)
}

export async function userBlockTarget(db: Db, actor: Actor, conversationId: string): Promise<string | null> {
  const convo = await requireMember(db, actor, conversationId)
  if (convo.kind === 'pair') return otherOf(convo, actor.userId)
  if (convo.kind === 'direct' && actor.userId !== convo.providerUserId) return convo.providerUserId
  if (convo.kind === 'direct') return null
  throw fail.badRequest(MESSAGE_COPY.oneToOneOnly)
}

export async function setMode(db: Db, actor: Actor, conversationId: string, mode: ChatMode): Promise<void> {
  const convo = await requireCoachThread(db, actor, conversationId)
  if (oneToOne(convo.kind)) throw fail.badRequest(MESSAGE_COPY.onlyGroups)
  await db.query(`UPDATE conversations SET mode = $2 WHERE id = $1`, [conversationId, mode])
}
