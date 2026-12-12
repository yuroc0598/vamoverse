import { eventDateRange } from '@/lib/events-format'
import { MESSAGE_COPY } from '@/lib/format'
import { formatDateTime } from '@/lib/time'
import { fail } from '../../errors'
import { maybeOne, type Db } from '../../db'
import type { Actor } from '../users/accounts'
import { HOST_SQL, isHost, memberLabel, memberPhoto, memberTaps, oneToOne, PAST_SQL, requireMember, shownAsOf, type Member, type ShownAs } from './messages'
import { mentionSpansFor, type MentionSpan } from './mention-labels'
import { UPDATE_VISIBLE_SQL } from './visibility'
import { weeklyText } from './subtitles'

export const GROUP_RECORDS_PAGE = 20
export const GROUP_RECORDS_MAX = 50

export interface JumpTarget { messageId: string }

export interface RecordAuthor { label: string; photoUrl: string | null; coach: boolean; shownAs: ShownAs }

export interface PinRecord { id: string; kind: 'announcement' | 'message'; label: 'Announcement' | 'Pinned message'; text: string; mentionSpans?: MentionSpan[]; sentAt: Date; author: RecordAuthor; jump: JumpTarget | null }

export interface AnnouncementRecord { id: string; label: 'Announcement'; text: string; mentionSpans?: MentionSpan[]; sentAt: Date; author: RecordAuthor; pinned: boolean; jump: JumpTarget | null }

export interface Page<T> { items: T[]; next: string | null }

export interface GroupDetails {
  threadId: string
  kind: 'offering' | 'event' | 'group'
  title: string
  ended: boolean
  time: string | null
  place: { name: string; note: string | null } | null
  description: string | null
  plan: string | null
  pins: Page<PinRecord>
  announcements: Page<AnnouncementRecord>
  members: DetailsMember[]
  memberCount: number
  membersTruncated: boolean
  can: { edit: boolean; announce: boolean; pin: boolean }
  unavailable: ['photos']
}

export const GROUP_DETAILS_MEMBER_LIMIT = 100

export type DetailsMember = Pick<Member, 'label' | 'photoUrl' | 'me' | 'coach' | 'shownAs' | 'profile' | 'tap'>

export interface Facts { time: string | null; place: { name: string; note: string | null } | null; description: string | null }

export interface OwnDetails { plan: string | null; description: string | null; timeText: string | null; placeName: string | null; placeNote: string | null }

export async function ownDetails(db: Db, conversationId: string, lock = false): Promise<OwnDetails | null> {
  return maybeOne<OwnDetails>(db,
    `SELECT plan, description, time_text AS "timeText", place_name AS "placeName", place_note AS "placeNote" FROM chat_group_details WHERE conversation_id = $1${lock ? ' FOR UPDATE' : ''}`, [conversationId])
}

export const shownTime = (own: OwnDetails | null, facts: Facts): string | null => own?.timeText ?? facts.time

export const shownPlace = (own: OwnDetails | null, facts: Facts): Facts['place'] => (own?.placeName ? { name: own.placeName, note: own.placeNote } : facts.place)

export const shownDescription = (own: OwnDetails | null, facts: Facts): string | null => (own?.description === '' ? null : own?.description ?? facts.description)

export async function factsFor(db: Db, kind: 'offering' | 'event' | 'group', conversationId: string, at?: Date | null): Promise<Facts> {
  if (kind === 'offering') {
    const row = await maybeOne<{ weekdays: number[] | null; every: number | null; startTime: string | null; timezone: string; firstAt: Date | null; placeName: string | null; placeNote: string | null; description: string | null }>(db,
      `SELECT o.repeat_weekdays AS weekdays, o.repeat_every_weeks AS every, to_char(o.start_time, 'HH24:MI') AS "startTime", o.timezone,
         (SELECT min(s.starts_at) FROM sessions s WHERE s.offering_id = o.id AND s.status = 'scheduled' AND s.starts_at > ${at === undefined ? 'now()' : `COALESCE($2::timestamptz, now())`}) AS "firstAt",
         COALESCE(ct.name, o.location_name) AS "placeName", o.location_note AS "placeNote", o.description
       FROM conversations c JOIN offerings o ON o.id = c.offering_id LEFT JOIN courts ct ON ct.id = o.court_id WHERE c.id = $1`, [conversationId, ...(at === undefined ? [] : [at])])
    if (!row) return { time: null, place: null, description: null }
    const weekly = row.weekdays?.length && row.startTime && row.every === 1 ? weeklyText(row.weekdays, row.startTime) : null
    const time = weekly ?? (row.firstAt ? formatDateTime(row.firstAt, row.timezone) : null)
    return { time, place: row.placeName ? { name: row.placeName, note: row.placeNote } : null, description: row.description }
  }
  if (kind === 'event') {
    const row = await maybeOne<{ startDate: string | null; endDate: string | null; placeName: string | null; placeNote: string | null; description: string | null }>(db,
      `SELECT (SELECT min(d.date)::text FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled') AS "startDate",
         (SELECT max(d.date)::text FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled') AS "endDate",
         COALESCE(ct.name, e.location_name) AS "placeName", e.location_note AS "placeNote", e.description
       FROM conversations c JOIN events e ON e.id = c.event_id LEFT JOIN courts ct ON ct.id = e.court_id WHERE c.id = $1`, [conversationId])
    if (!row) return { time: null, place: null, description: null }
    return {
      time: row.startDate && row.endDate ? eventDateRange(row.startDate, row.endDate) : null,
      place: row.placeName ? { name: row.placeName, note: row.placeNote } : null,
      description: row.description,
    }
  }
  return { time: null, place: null, description: null }
}

const CURSOR = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)~([A-Za-z0-9_]{1,80})$/
const stamp = (column: string) => `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`

interface Viewer { actor: Actor; viewerHost: boolean; owner: boolean }

const READER_SQL = (conversation: string, viewer: string) => `(EXISTS (SELECT 1 FROM conversation_members cm WHERE cm.conversation_id = ${conversation} AND cm.user_id = ${viewer} AND cm.left_at IS NULL)
  AND (${viewer} = (SELECT rp.user_id FROM conversations rc JOIN providers rp ON rp.id = rc.provider_id WHERE rc.id = ${conversation})
    OR NOT EXISTS (SELECT 1 FROM provider_blocks vb JOIN conversations rc ON rc.provider_id = vb.provider_id WHERE rc.id = ${conversation} AND vb.user_id = ${viewer})))`

async function presentAuthors(db: Db, conversationId: string, viewer: Viewer, authorIds: (string | null)[]): Promise<Map<string, RecordAuthor>> {
  const ids = [...new Set(authorIds.filter((x): x is string => x !== null))]
  const out = new Map<string, RecordAuthor>()
  if (!ids.length) return out
  const rows = await db.query<{ userId: string; name: string; photoUrl: string | null; host: boolean; showName: boolean | null; alias: string | null; active: boolean; deleted: boolean }>(
    `SELECT u.id AS "userId", u.display_name AS name, u.avatar_url AS "photoUrl", COALESCE(${HOST_SQL('u.id')}, false) AS host,
       sm.show_name AS "showName", sm.alias, (sm.left_at IS NULL AND sm.user_id IS NOT NULL) AS active, (u.deleted_at IS NOT NULL) AS deleted
     FROM users u JOIN conversations c ON c.id = $1 LEFT JOIN providers pr ON pr.id = c.provider_id
       LEFT JOIN conversation_members sm ON sm.conversation_id = c.id AND sm.user_id = u.id
     WHERE u.id = ANY($2::text[])`, [conversationId, ids])
  for (const r of rows) {
    if (r.deleted) {
      out.set(r.userId, { label: MESSAGE_COPY.deletedAccount, photoUrl: null, coach: false, shownAs: 'alias' })
      continue
    }
    const shown = { host: r.host, showName: r.active ? Boolean(r.showName) : false, alias: r.alias, name: r.name, photoUrl: r.photoUrl, mine: r.userId === viewer.actor.userId }
    const lens = r.active ? viewer.viewerHost : viewer.owner
    out.set(r.userId, { label: memberLabel(lens, shown), photoUrl: memberPhoto(lens, shown), coach: r.host, shownAs: shownAsOf(lens, shown) })
  }
  return out
}

function parseCursor(after: string | null | undefined): { at: string; id: string } | null {
  if (!after) return null
  const m = CURSOR.exec(after)
  if (!m) throw fail.badRequest('That page link is not valid.')
  return { at: m[1], id: m[2] }
}

export async function pinsPage(db: Db, conversationId: string, viewer: Viewer, after: string | null | undefined, limit: number): Promise<Page<PinRecord>> {
  const cursor = parseCursor(after)
  const rows = await db.query<{ id: string; kind: 'announcement' | 'message'; body: string; sentAt: Date; authorId: string | null; cursor: string; jumpId: string | null }>(
    `SELECT p.id, p.kind, p.body, p.origin_at AS "sentAt", p.author_user_id AS "authorId", ${stamp('p.pinned_at')} AS cursor,
       (SELECT m.id FROM messages m JOIN conversations c ON c.id = m.conversation_id LEFT JOIN providers pr ON pr.id = c.provider_id
        WHERE m.id = COALESCE(p.message_id, (SELECT a.message_id FROM chat_group_announcements a WHERE a.id = p.announcement_id)) AND m.conversation_id = p.conversation_id AND m.kind = 'text'
          AND ${UPDATE_VISIBLE_SQL('m', '$5::text', 'c', 'pr')}) AS "jumpId"
     FROM chat_group_pins p
     WHERE p.conversation_id = $1 AND ${READER_SQL('p.conversation_id', '$5::text')} ${cursor ? 'AND (p.pinned_at, p.id) < ($3::timestamptz, $4)' : 'AND $3::text IS NULL AND $4::text IS NULL'}
     ORDER BY p.pinned_at DESC, p.id DESC LIMIT $2`, [conversationId, limit + 1, cursor?.at ?? null, cursor?.id ?? null, viewer.actor.userId])
  const page = rows.slice(0, limit)
  const authors = await presentAuthors(db, conversationId, viewer, page.map((r) => r.authorId))
  const spans = await mentionSpansFor(db, conversationId, viewer.actor.userId, viewer.viewerHost, page.flatMap((r) => r.jumpId ? [{ key: r.id, messageId: r.jumpId, body: r.body }] : []))
  const items = page.flatMap((r): PinRecord[] => {
    const author = r.authorId ? authors.get(r.authorId) : undefined
    return author ? [{ id: r.id, kind: r.kind, label: r.kind === 'announcement' ? 'Announcement' : 'Pinned message', text: r.body, ...(spans.has(r.id) ? { mentionSpans: spans.get(r.id) } : {}), sentAt: r.sentAt, author, jump: r.jumpId ? { messageId: r.jumpId } : null }] : []
  })
  return { items, next: rows.length > limit ? `${page[page.length - 1].cursor}~${page[page.length - 1].id}` : null }
}

export async function announcementsPage(db: Db, conversationId: string, viewer: Viewer, after: string | null | undefined, limit: number): Promise<Page<AnnouncementRecord>> {
  const cursor = parseCursor(after)
  const rows = await db.query<{ id: string; body: string; sentAt: Date; authorId: string | null; pinned: boolean; cursor: string; jumpId: string | null }>(
    `SELECT a.id, a.body, a.created_at AS "sentAt", a.author_user_id AS "authorId", ${stamp('a.created_at')} AS cursor,
       (SELECT m.id FROM messages m JOIN conversations c ON c.id = m.conversation_id LEFT JOIN providers pr ON pr.id = c.provider_id
        WHERE m.id = a.message_id AND m.conversation_id = a.conversation_id AND m.kind = 'text' AND ${UPDATE_VISIBLE_SQL('m', '$5::text', 'c', 'pr')}) AS "jumpId",
       EXISTS (SELECT 1 FROM chat_group_pins p WHERE p.announcement_id = a.id) AS pinned
     FROM chat_group_announcements a
     WHERE a.conversation_id = $1 AND ${READER_SQL('a.conversation_id', '$5::text')} ${cursor ? 'AND (a.created_at, a.id) < ($3::timestamptz, $4)' : 'AND $3::text IS NULL AND $4::text IS NULL'}
     ORDER BY a.created_at DESC, a.id DESC LIMIT $2`, [conversationId, limit + 1, cursor?.at ?? null, cursor?.id ?? null, viewer.actor.userId])
  const page = rows.slice(0, limit)
  const authors = await presentAuthors(db, conversationId, viewer, page.map((r) => r.authorId))
  const spans = await mentionSpansFor(db, conversationId, viewer.actor.userId, viewer.viewerHost, page.flatMap((r) => r.jumpId ? [{ key: r.id, messageId: r.jumpId, body: r.body }] : []))
  const items = page.flatMap((r): AnnouncementRecord[] => {
    const author = r.authorId ? authors.get(r.authorId) : undefined
    return author ? [{ id: r.id, label: 'Announcement', text: r.body, ...(spans.has(r.id) ? { mentionSpans: spans.get(r.id) } : {}), sentAt: r.sentAt, pinned: r.pinned, author, jump: r.jumpId ? { messageId: r.jumpId } : null }] : []
  })
  return { items, next: rows.length > limit ? `${page[page.length - 1].cursor}~${page[page.length - 1].id}` : null }
}

export async function requireStillReader(db: Db, conversationId: string, userId: string): Promise<void> {
  const row = await maybeOne<{ ok: boolean }>(db, `SELECT ${READER_SQL('$1::text', '$2::text')} AS ok`, [conversationId, userId])
  if (!row?.ok) throw fail.notFound('Conversation')
}

export async function groupRecords(db: Db, actor: Actor, conversationId: string, which: 'pins' | 'announcements', after: string | null | undefined, limit = GROUP_RECORDS_PAGE): Promise<Page<PinRecord> | Page<AnnouncementRecord>> {
  const convo = await requireMember(db, actor, conversationId)
  if (oneToOne(convo.kind)) throw fail.badRequest(MESSAGE_COPY.onlyGroups)
  const viewer = { actor, viewerHost: await isHost(db, convo, actor.userId), owner: actor.userId === convo.providerUserId }
  const bounded = Math.min(Math.max(Math.trunc(limit), 1), GROUP_RECORDS_MAX)
  const page = which === 'pins' ? await pinsPage(db, conversationId, viewer, after, bounded) : await announcementsPage(db, conversationId, viewer, after, bounded)
  await requireStillReader(db, conversationId, actor.userId)
  return page
}

export async function groupDetails(db: Db, actor: Actor, conversationId: string, at?: Date | null): Promise<GroupDetails> {
  const convo = await requireMember(db, actor, conversationId)
  if (oneToOne(convo.kind)) throw fail.badRequest(MESSAGE_COPY.onlyGroups)
  if (convo.kind === 'adult_group') throw fail.notFound('Group')
  const kind = convo.kind as 'offering' | 'event' | 'group'
  const ended = Boolean((await maybeOne<{ past: boolean }>(db, `SELECT ${at === undefined ? PAST_SQL() : PAST_SQL(`COALESCE($2::timestamptz, now())`)} AS past FROM conversations c WHERE c.id = $1`, [conversationId, ...(at === undefined ? [] : [at])]))?.past)
  const facts = await factsFor(db, kind, conversationId, at)
  const own = await ownDetails(db, conversationId)
  const viewerHost = await isHost(db, convo, actor.userId)
  const viewerCoach = actor.userId === convo.providerUserId
  const pins = await pinsPage(db, conversationId, { actor, viewerHost, owner: actor.userId === convo.providerUserId }, null, GROUP_RECORDS_PAGE)
  const announcements = await announcementsPage(db, conversationId, { actor, viewerHost, owner: actor.userId === convo.providerUserId }, null, GROUP_RECORDS_PAGE)
  const roster = await db.query<{ userId: string; name: string; host: boolean; showName: boolean; alias: string | null; photoUrl: string | null }>(
    `SELECT u.id AS "userId", u.display_name AS name, ${HOST_SQL('u.id')} AS host, m.show_name AS "showName", m.alias, u.avatar_url AS "photoUrl"
     FROM conversation_members m JOIN users u ON u.id = m.user_id JOIN conversations c ON c.id = m.conversation_id LEFT JOIN providers pr ON pr.id = c.provider_id
     WHERE m.conversation_id = $1 AND m.left_at IS NULL ORDER BY ${HOST_SQL('u.id')} DESC, m.joined_at, u.id LIMIT $2`, [conversationId, GROUP_DETAILS_MEMBER_LIMIT])
  const totals = (await maybeOne<{ total: number; others: number }>(db,
    `SELECT count(*)::int AS total, count(*) FILTER (WHERE NOT ${HOST_SQL('m.user_id')})::int AS others
     FROM conversation_members m JOIN conversations c ON c.id = m.conversation_id LEFT JOIN providers pr ON pr.id = c.provider_id
     WHERE m.conversation_id = $1 AND m.left_at IS NULL`, [conversationId]))!
  const shownFor = (r: (typeof roster)[number]) => ({ ...r, mine: r.userId === actor.userId })
  const taps = await memberTaps(db, actor, roster.map((r) => ({ userId: r.userId, shownAs: shownAsOf(viewerHost, shownFor(r)) })))
  const members = roster.map((r): DetailsMember => {
    const shown = shownFor(r)
    const shownAs = shownAsOf(viewerHost, shown)
    const entry = taps.get(r.userId)
    return { label: memberLabel(viewerHost, shown), photoUrl: memberPhoto(viewerHost, shown), me: shown.mine, coach: r.host, shownAs, profile: shownAs === 'real' ? entry?.profile ?? null : null, tap: entry?.tap ?? null }
  })
  const response: GroupDetails = {
    threadId: conversationId, kind, title: convo.title, ended,
    time: shownTime(own, facts), place: shownPlace(own, facts),
    description: shownDescription(own, facts), plan: own?.plan ?? null,
    pins, announcements, members, memberCount: totals.others, membersTruncated: totals.total > GROUP_DETAILS_MEMBER_LIMIT,
    can: { edit: viewerCoach && !ended, announce: viewerCoach && !ended, pin: viewerCoach && !ended },
    unavailable: ['photos'],
  }
  await requireStillReader(db, conversationId, actor.userId)
  return response
}
