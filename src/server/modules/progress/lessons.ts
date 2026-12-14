import { maybeOne, tx, type Db } from '../../db'
import { fail } from '../../errors'
import { ERROR_REASONS, paymentLabel, type Skill } from '@/lib/format'
import { formatDateTime, formatTime } from '@/lib/time'
import { lockBlockPair } from '../clients/blocks'
import { lessonNow } from './lesson-clock'
import { bookingTags, focusView, progressFor, sessionFocus, setLevel, setSessionFocus, type FocusView, type Progress } from './progress'
import { COACH_PHOTO_SQL } from '../users/players'

export const NOTE_MAX = 2000
const PARTICIPANT_SQL = `('attended','confirmed','no_show')`
const GROUP_KINDS = ['group', 'semi_private']

interface Viewer { userId: string; providerId?: string | null }

interface RosterLine { playerId: string; name: string; guardianName: string | null; attendance: string; payment: { status: string; text: string }; photoUrl: string | null }

export interface LessonView {
  role: 'coach' | 'learner'
  mayEdit: boolean
  progressAvailable: boolean
  session: { id: string; offeringId: string; kind: string; title: string; startsAt: Date; endsAt: Date; timeZone: string; dateText: string; timeText: string; court: { name: string | null; status: string } }
  participant: { playerId: string; name: string; guardianName: string | null; attendance: 'attended' | 'confirmed' | 'no_show'; payment: { status: string; text: string }; photoUrl: string | null }
  workedOn?: FocusView
  radar?: { skill: Skill; label: string; tier: number | null; tierLabel: string }[]
  note?: string | null
  noteMax?: number
  levels?: Progress
  playerTags?: Skill[]
  roster?: RosterLine[]
}

interface LessonRow {
  sessionId: string
  offeringId: string
  providerId: string
  providerUserId: string
  kind: string
  title: string
  timezone: string
  startsAt: Date
  endsAt: Date
  status: string
  courtStatus: string
  courtName: string | null
  bookingId: string
  bookingStatus: 'attended' | 'confirmed' | 'no_show'
  paymentStatus: string
  payMethod: string | null
  playerId: string
  playerName: string
  playerUserId: string | null
  guardianUserId: string | null
  guardianName: string | null
  contactUserId: string | null
  removed: boolean
}

const LESSON_SQL = (lock: string) => `
  SELECT s.id AS "sessionId", s.offering_id AS "offeringId", s.provider_id AS "providerId", pr.user_id AS "providerUserId", o.kind, o.title, o.timezone, s.starts_at AS "startsAt", s.ends_at AS "endsAt", s.status,
    s.court_status AS "courtStatus", COALESCE(c.name, o.location_name) AS "courtName",
    b.id AS "bookingId", b.status AS "bookingStatus", b.payment_status AS "paymentStatus", b.pay_method AS "payMethod", b.player_id AS "playerId", b.player_name AS "playerName",
    p.user_id AS "playerUserId", p.guardian_user_id AS "guardianUserId", g.display_name AS "guardianName", COALESCE(p.guardian_user_id, p.user_id) AS "contactUserId", p.removed_at IS NOT NULL AS removed
  FROM sessions s JOIN offerings o ON o.id = s.offering_id JOIN providers pr ON pr.id = s.provider_id LEFT JOIN courts c ON c.id = o.court_id
  JOIN bookings b ON b.session_id = s.id AND b.player_id = $2 AND b.status IN ${PARTICIPANT_SQL}
  LEFT JOIN players p ON p.id = b.player_id LEFT JOIN users g ON g.id = p.guardian_user_id
  WHERE s.id = $1
  ORDER BY CASE b.status WHEN 'attended' THEN 0 WHEN 'confirmed' THEN 1 ELSE 2 END, b.id
  LIMIT 1 ${lock}`

const notFound = () => fail.notFound('Lesson')

const whenTexts = (startsAt: Date, endsAt: Date, timezone: string) => ({
  dateText: formatDateTime(startsAt, timezone, { weekday: 'short', month: 'short', day: 'numeric', hour: undefined, minute: undefined }),
  timeText: `${formatTime(startsAt, timezone)} – ${formatTime(endsAt, timezone)}`,
})
const loadRow = (db: Db, sessionId: string, playerId: string, lock = '') => maybeOne<LessonRow>(db, LESSON_SQL(lock), [sessionId, playerId])
const completed = (row: LessonRow, now: Date) => row.status !== 'cancelled' && new Date(row.endsAt).getTime() <= now.getTime()

function roleOf(row: LessonRow, viewer: Viewer): 'coach' | 'learner' | null {
  if (viewer.providerId && viewer.providerId === row.providerId && viewer.userId === row.providerUserId) return 'coach'
  if (viewer.userId === row.playerUserId || viewer.userId === row.guardianUserId) return 'learner'
  return null
}

async function blockedByCoach(db: Db, row: LessonRow, viewer: Viewer): Promise<boolean> {
  const ids = [viewer.userId, row.playerUserId, row.guardianUserId].filter((id): id is string => Boolean(id))
  return Boolean(await maybeOne(db, `SELECT 1 FROM provider_blocks WHERE provider_id = $1 AND user_id = ANY($2::text[])`, [row.providerId, ids]))
}

const PERSON_BLOCK_SQL = (coach: string, contact: string) => `EXISTS (SELECT 1 FROM user_blocks ub
  WHERE (ub.blocker_user_id = ${coach} AND ub.blocked_user_id = ${contact}) OR (ub.blocker_user_id = ${contact} AND ub.blocked_user_id = ${coach}))`

async function personBlocked(db: Db, row: LessonRow): Promise<boolean> {
  if (!row.contactUserId) return false
  return Boolean(await maybeOne(db, `SELECT 1 WHERE ${PERSON_BLOCK_SQL('$1', '$2')}`, [row.providerUserId, row.contactUserId]))
}

export function normalizeNote(raw: string | null): string | null {
  if (raw === null) return null
  const text = raw.replace(/\r\n?/g, '\n').trim()
  if (!text) return null
  if (!text.isWellFormed() || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(text)) throw fail.badRequest(ERROR_REASONS.note_invalid, { reason: 'note_invalid', field: 'note' })
  if ([...text].length > NOTE_MAX) throw fail.badRequest(ERROR_REASONS.note_too_long, { reason: 'note_too_long', field: 'note', max: NOTE_MAX })
  return text
}

async function lessonParticipantPhoto(db: Db, row: LessonRow, viewer: Viewer, role: 'coach' | 'learner'): Promise<string | null> {
  // Build 72 (12/D): the header participant's avatar — own side sees their
  // own; the coach sees an active client's (lessons carry no photo-consent
  // column, so the existing active-client gating applies).
  if (role === 'coach') {
    return (await maybeOne<{ photo: string | null }>(db, `SELECT ${COACH_PHOTO_SQL('$2', 'p')} AS photo FROM players p WHERE p.id = $1`, [row.playerId, row.providerId]))?.photo ?? null
  }
  return (await maybeOne<{ photo: string | null }>(db,
    `SELECT COALESCE(p.avatar_url, (SELECT u2.avatar_url FROM users u2 WHERE u2.id = p.user_id)) AS photo FROM players p WHERE p.id = $1`, [row.playerId]))?.photo ?? null
}

async function rosterOf(db: Db, row: LessonRow, viewer: Viewer, role: 'coach' | 'learner'): Promise<RosterLine[]> {
  // Build 72 (12/D): coach sees active-client avatars; a learner sees only
  // their own; cross-family viewers get null (CTO ruling A).
  // $2 stays the coach USER id: PERSON_BLOCK_SQL below matches user_blocks
  // (user ids, not provider ids). The coach avatar lookup takes the provider
  // id on $3; the learner own-check takes the viewer on $4.
  const photoSql = role === 'coach'
    ? `${COACH_PHOTO_SQL('$3', 'p')} AS "photoUrl"`
    : `CASE WHEN p.user_id = $4 OR p.guardian_user_id = $4
       THEN COALESCE(p.avatar_url, (SELECT u2.avatar_url FROM users u2 WHERE u2.id = p.user_id)) END AS "photoUrl"`
  const rows = await db.query<{ playerId: string; name: string; guardianName: string | null; attendance: string; paymentStatus: string; payMethod: string | null; photoUrl: string | null }>(
    `SELECT b.player_id AS "playerId", b.player_name AS name, g.display_name AS "guardianName", b.status AS attendance, b.payment_status AS "paymentStatus", b.pay_method AS "payMethod",
     ${photoSql}
     FROM bookings b JOIN players p ON p.id = b.player_id LEFT JOIN users g ON g.id = p.guardian_user_id
     WHERE b.session_id = $1 AND b.status IN ${PARTICIPANT_SQL} AND p.removed_at IS NULL
       AND NOT ${PERSON_BLOCK_SQL('$2', 'COALESCE(p.guardian_user_id, p.user_id)')}
     ORDER BY CASE b.status WHEN 'attended' THEN 0 WHEN 'confirmed' THEN 1 ELSE 2 END, b.created_at, b.id`, role === 'coach' ? [row.sessionId, row.providerUserId, row.providerId] : [row.sessionId, row.providerUserId, row.providerId, viewer.userId])
  return rows.map((r) => ({ playerId: r.playerId, name: r.name, guardianName: r.guardianName, attendance: r.attendance, payment: { status: r.paymentStatus, text: paymentLabel(r.paymentStatus, r.payMethod) }, photoUrl: r.photoUrl }))
}

export async function lessonPast(db: Db, viewer: Viewer, sessionId: string, playerId: string, now: Date = lessonNow()): Promise<LessonView> {
  const row = await loadRow(db, sessionId, playerId)
  if (!row || row.removed || row.status === 'cancelled') throw notFound()
  const role = roleOf(row, viewer)
  if (!role) throw notFound()
  if (role === 'learner' && (await blockedByCoach(db, row, viewer))) throw notFound()
  if (await personBlocked(db, row)) throw notFound()
  const done = completed(row, now)
  const hitting = row.kind === 'hitting'
  const mayEdit = role === 'coach' && done && !hitting
  const base = {
    role,
    mayEdit,
    progressAvailable: !hitting,
    session: {
      id: row.sessionId, offeringId: row.offeringId, kind: row.kind, title: row.title, startsAt: row.startsAt, endsAt: row.endsAt, timeZone: row.timezone,
      ...whenTexts(row.startsAt, row.endsAt, row.timezone),
      court: { name: row.courtName, status: row.courtStatus },
    },
    participant: { playerId: row.playerId, name: row.playerName, guardianName: row.guardianName, attendance: row.bookingStatus, payment: { status: row.paymentStatus, text: paymentLabel(row.paymentStatus, row.payMethod) }, photoUrl: await lessonParticipantPhoto(db, row, viewer, role) },
  }
  if (hitting) return base
  const skills: Skill[] = (await sessionFocus(db, [sessionId])).get(sessionId) ?? []
  const progress = await progressFor(db, playerId, false)
  const radar = progress.axes.map((a) => ({ skill: a.skill, label: a.label, tier: a.tier, tierLabel: a.tierLabel }))
  const shared = { ...base, workedOn: focusView(skills), radar }
  const saved = await maybeOne<{ note: string }>(db, `SELECT note FROM lesson_notes WHERE session_id = $1 AND player_id = $2`, [sessionId, playerId])
  if (role === 'learner') return { ...shared, note: saved?.note ?? null }
  return {
    ...shared,
    ...(done ? { note: saved?.note ?? null, noteMax: NOTE_MAX } : {}),
    levels: await progressFor(db, playerId, mayEdit),
    playerTags: await bookingTags(db, row.bookingId),
    ...(GROUP_KINDS.includes(row.kind) ? { roster: await rosterOf(db, row, viewer, role) } : {}),
  }
}

async function authorizeEdit(t: Db, viewer: Viewer, sessionId: string, playerId: string, now: Date): Promise<LessonRow> {
  const probe = await loadRow(t, sessionId, playerId)
  if (probe?.contactUserId) await lockBlockPair(t, probe.providerUserId, probe.contactUserId)
  const row = await loadRow(t, sessionId, playerId, 'FOR SHARE OF s')
  if (!row || row.removed || row.status === 'cancelled' || roleOf(row, viewer) !== 'coach' || (await personBlocked(t, row))) throw notFound()
  if (row.kind === 'hitting') throw fail.badRequest(ERROR_REASONS.hitting_no_progress, { reason: 'hitting_no_progress' })
  if (!completed(row, now)) throw fail.conflict(ERROR_REASONS.lesson_not_completed, { reason: 'lesson_not_completed' })
  return row
}

export async function lessonSetWorkedOn(_db: Db, viewer: Viewer & { providerId: string }, sessionId: string, playerId: string, skills: Skill[], now: Date = lessonNow()) {
  return tx(async (t) => {
    await authorizeEdit(t, viewer, sessionId, playerId, now)
    await setSessionFocus(t, viewer.providerId, viewer.userId, sessionId, skills)
    return lessonPast(t, viewer, sessionId, playerId, now)
  })
}

export async function lessonSaveNote(_db: Db, viewer: Viewer & { providerId: string }, sessionId: string, playerId: string, raw: string | null, now: Date = lessonNow()) {
  const note = normalizeNote(raw)
  return tx(async (t) => {
    const row = await authorizeEdit(t, viewer, sessionId, playerId, now)
    if (note === null) await t.query(`DELETE FROM lesson_notes WHERE session_id = $1 AND player_id = $2`, [sessionId, playerId])
    else {
      await t.query(
        `INSERT INTO lesson_notes (session_id, player_id, provider_id, note, updated_at) VALUES ($1, $2, $3, $4, now())
         ON CONFLICT (session_id, player_id) DO UPDATE SET note = EXCLUDED.note, updated_at = now() WHERE lesson_notes.note IS DISTINCT FROM EXCLUDED.note`,
        [sessionId, playerId, row.providerId, note])
    }
    return lessonPast(t, viewer, sessionId, playerId, now)
  })
}

export async function lessonSetLevel(_db: Db, viewer: Viewer & { providerId: string }, sessionId: string, playerId: string, skill: Skill, tier: number, now: Date = lessonNow()) {
  return tx(async (t) => {
    await authorizeEdit(t, viewer, sessionId, playerId, now)
    await setLevel(t, viewer.providerId, playerId, skill, tier)
    return lessonPast(t, viewer, sessionId, playerId, now)
  })
}

export interface HistoryRow {
  sessionId: string; playerId: string; title: string; kind: string; dateText: string; timeText: string; paymentText: string; hasRecap: boolean
  workedOnText: string | null; recapPreview: string | null; photoUrl: string | null
}

const HISTORY_LIMIT = 50
export const RECAP_PREVIEW_MAX = 80
const RECAP_SCAN = 600

const CONTINUES = /[\u200d\ufe0e\ufe0f\u{1F3FB}-\u{1F3FF}\u{E0020}-\u{E007F}]|\p{M}/u
const REGIONAL = /\p{Regional_Indicator}/u

export function recapPreview(note: string | null): string | null {
  const line = (note ?? '').split(/\r\n?|\n/).map((l) => l.replace(/\s+/g, ' ').trim()).find((l) => l.length > 0)
  if (!line) return null
  const chars = [...line]
  if (chars.length <= RECAP_PREVIEW_MAX) return line
  let cut = RECAP_PREVIEW_MAX - 1
  const splits = (at: number) => {
    if (CONTINUES.test(chars[at]) || chars[at - 1] === '\u200d') return true
    if (!REGIONAL.test(chars[at]) || !REGIONAL.test(chars[at - 1])) return false
    let run = 0
    while (at - 1 - run >= 0 && REGIONAL.test(chars[at - 1 - run])) run++
    return run % 2 === 1
  }
  while (cut > 1 && splits(cut)) cut--
  return `${chars.slice(0, cut).join('').trimEnd()}…`
}

const HISTORY_SQL = (filter: string) => `
  SELECT s.id AS "sessionId", b.player_id AS "playerId", o.title, o.kind, s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone,
    b.payment_status AS "paymentStatus", b.pay_method AS "payMethod",
    EXISTS (SELECT 1 FROM lesson_notes n WHERE n.session_id = s.id AND n.player_id = b.player_id) AS "hasRecap",
    (SELECT left(n.note, ${RECAP_SCAN}) FROM lesson_notes n WHERE n.session_id = s.id AND n.player_id = b.player_id) AS "recapNote",
    ${COACH_PHOTO_SQL('s.provider_id', 'p')} AS "photoUrl"  FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id JOIN players p ON p.id = b.player_id JOIN providers pr ON pr.id = s.provider_id
  WHERE b.player_id = $1 AND b.status IN ${PARTICIPANT_SQL} AND s.status <> 'cancelled' AND s.ends_at <= $2 AND p.removed_at IS NULL
    AND NOT ${PERSON_BLOCK_SQL('pr.user_id', 'COALESCE(p.guardian_user_id, p.user_id)')} AND ${filter}
  ORDER BY s.starts_at DESC, s.id LIMIT ${HISTORY_LIMIT}`

type HistoryQueryRow = { sessionId: string; playerId: string; title: string; kind: string; startsAt: Date; endsAt: Date; timezone: string; paymentStatus: string; payMethod: string | null; hasRecap: boolean; recapNote: string | null; photoUrl: string | null }

async function historyRows(db: Db, rows: HistoryQueryRow[]): Promise<HistoryRow[]> {
  const focus = await sessionFocus(db, rows.filter((r) => r.kind !== 'hitting').map((r) => r.sessionId))
  return rows.map((r) => {
    const teaches = r.kind !== 'hitting'
    return {
      sessionId: r.sessionId, playerId: r.playerId, title: r.title, kind: r.kind, ...whenTexts(r.startsAt, r.endsAt, r.timezone),
      paymentText: paymentLabel(r.paymentStatus, r.payMethod), hasRecap: teaches && r.hasRecap,
      workedOnText: teaches ? focusView(focus.get(r.sessionId) ?? []).text : null,
      recapPreview: teaches ? recapPreview(r.recapNote) : null, photoUrl: r.photoUrl,
    }
  })
}

export async function coachLessonHistory(db: Db, providerId: string, playerId: string, now: Date = lessonNow()): Promise<HistoryRow[]> {
  return historyRows(db, await db.query<HistoryQueryRow>(HISTORY_SQL('s.provider_id = $3'), [playerId, now, providerId]))
}

export async function learnerLessonHistory(db: Db, viewer: Viewer, playerId: string, now: Date = lessonNow()): Promise<HistoryRow[]> {
  const player = await maybeOne<{ userId: string | null; guardianUserId: string | null; removed: boolean }>(db,
    `SELECT user_id AS "userId", guardian_user_id AS "guardianUserId", removed_at IS NOT NULL AS removed FROM players WHERE id = $1`, [playerId])
  if (!player || player.removed || (viewer.userId !== player.userId && viewer.userId !== player.guardianUserId)) throw notFound()
  const ids = [viewer.userId, player.userId, player.guardianUserId].filter((id): id is string => Boolean(id))
  return historyRows(db, await db.query<HistoryQueryRow>(
    HISTORY_SQL('NOT EXISTS (SELECT 1 FROM provider_blocks pb WHERE pb.provider_id = s.provider_id AND pb.user_id = ANY($3::text[]))'), [playerId, now, ids]))
}
