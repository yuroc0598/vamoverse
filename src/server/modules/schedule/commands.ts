import { z } from 'zod'
import { businessNow } from '../../business-clock'
import { setupFlow } from '../providers/setup'
import { eitherBlocked, isBlocked, pairBlockState, providerUserId, requireCanReach } from '../clients/blocks'
import { isClientUser } from '../clients/clients'
import { isConnected, requireConnectedPlayer } from '../connections/connections'
import { command } from '../../commands/define'
import { isoDate, optionalText, personName, profileSlug } from '../../schemas'
import { BOOKING_COPY, OFFERING_COPY, OFFERING_NOUNS, PHONE_INVITE_COPY, SERIES_GAP_COPY, SERIES_STATUS_COPY, TOLD_COPY, toldWho } from '@/lib/format'
import { formatDateTime, zonedToUtc } from '@/lib/time'
import { dryRun, maybeOne, tx, type Db } from '../../db'
import { movingIn } from '../bookings/waitlist-preview'
import { checkHolidays, checkOverlaps } from './overlap'
import { runEffects } from '../payments/settlement'
import { namesOf } from './series-notice'

const fill = (text: string, values: Record<string, string | number>) => Object.entries(values).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), text)
import { fail } from '../../errors'
import { lockSession, notifyCourtChanged, notifySessionMoved, promoteWaitlist, refreshOfferDeadlines } from '../bookings/engine'
import { postBookingMovedUpdate } from '../bookings/booking-updates'
import { OPEN_STATUSES } from '../bookings/status'
import { postGroupCourtChanged, postGroupLessonMoved } from '../messaging/group-events'
import { getCourt } from '../providers/courts'
import { createThreadRowsInTx, settleAliases } from '../messaging/messages'
import { getPlayer } from '../users/players'
import { requirePublicProvider } from '../providers/profile'
import { listCourts } from '../providers/courts'
import { myPagePublicFilter } from '../providers/mypage'
import { eventCards, myEventStates } from '../events/lists'
import { archiveOffering, stopPreview } from './stop'
import { bookedIn, changeText, movePreview } from './move-preview'
import { cancelDay, dayCancelDoneText } from './day-cancel'
import { addDateBack, applyOfferingUpdate, createOffering, listOfferings, type Offering, offeringInput, offeringUpdateInput, requireOwnOffering, seriesGaps, updateOffering } from './offerings'
import { inviteText, seriesStatuses, emptyInviteDates, sessionWho } from './series-status'
import { listOfferingSessions, listProviderSessions, listPublicSessions, managedSession, mineChildNames, mySessionStates, offeredSessions, removeSeries, sessionUpdateInput, updateSession } from './sessions'
import { focusView, offeringFocus } from '../progress/progress'
import { holdForPhone, inviteToLessons, playerWithPhone, textInvite } from './phone-invites'
import { normalizePhone } from '../users/accounts'
import { formatPhone } from '@/lib/phone'

const DAY_MS = 86_400_000

const range = z.object({
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  days: z.number().int().min(1).max(62).default(14),
  offsetDays: z.number().int().min(-62).max(365).default(0),
}).transform(({ from, to, days, offsetDays }) => {
  if (from && to) return { from: new Date(from), to: new Date(to) }
  const start = new Date(businessNow().getTime() - 2 * 3_600_000 + offsetDays * DAY_MS)
  return { from: start, to: new Date(start.getTime() + days * DAY_MS) }
}).refine((r) => r.to > r.from && r.to.getTime() - r.from.getTime() <= 62 * DAY_MS, 'Range must be 1–62 days')

async function applySessionUpdate(t: Db, providerId: string, input: z.output<typeof sessionUpdateInput>, opts: { allowMove?: boolean } = {}) {
  const before = await lockSession(t, input.sessionId)
  const result = await updateSession(t, providerId, input, opts)
  if (result.moved) await checkOverlaps(t, providerId, [result.session.id], { ...input, allowBookedOverlap: input.allowOverlap })
  if (result.moved) await refreshOfferDeadlines(t, result.session)
  // Combined time+court revision: the prompt must name BOTH changes, so the
  // push ask carries the court and the marker records that the latest
  // revision touched the court.
  const combinedCourt = result.moved && result.courtChanged && input.courtId
    ? (await getCourt(t, providerId, input.courtId))?.name ?? result.session.locationName ?? null
    : null
  const notified = result.moved ? await notifySessionMoved(t, result.session, before.startsAt, combinedCourt) : 0
  if (result.moved && result.courtChanged) {
    await t.query(`UPDATE bookings SET move_court_at = moved_at WHERE session_id = $1 AND status = ANY($2)`, [result.session.id, OPEN_STATUSES])
  }
  if (result.moved) await postGroupLessonMoved(t, result.session, before.startsAt)
  // Build 83 C14: court-only change on a booked occurrence — per-date court,
  // fresh pending per booking (no stale accepts), one notify round with
  // court copy, group line via court_changed. 1:1 threads get no line (the
  // booking_moved template is time-shaped); push + todo + detail carry it.
  let courtNotified = 0
  if (result.courtChanged && !result.moved && input.courtId) {
    const court = (await getCourt(t, providerId, input.courtId))?.name ?? result.session.locationName ?? 'a new court'
    courtNotified = await notifyCourtChanged(t, result.session, court)
    const place = [result.session.locationName || court, result.session.locationNote].filter(Boolean).join(' · ') || court
    await postGroupCourtChanged(t,
      { id: result.session.id, offeringId: result.session.offeringId, title: result.session.title, providerName: result.session.providerName, timezone: result.session.timezone, startsAt: result.session.startsAt }, court, place)
  }
  if (result.moved && result.session.capacity === 1) {
    const moved = await t.query<{ id: string; providerId: string; playerId: string | null; playerName: string; bookedByUserId: string }>(
      `SELECT id, provider_id AS "providerId", player_id AS "playerId", player_name AS "playerName", booked_by_user_id AS "bookedByUserId"
       FROM bookings WHERE session_id = $1 AND status = ANY($2)`, [result.session.id, OPEN_STATUSES])
    for (const b of moved) await postBookingMovedUpdate(t, b, result.session, before.startsAt)
  }
  if (input.capacity !== undefined) await promoteWaitlist(t, await lockSession(t, input.sessionId))
  return { ...result, notified: notified + courtNotified }
}

async function requireOwnSession(db: Db, providerId: string, sessionId: string) {
  if (!(await db.query(`SELECT 1 FROM sessions WHERE id = $1 AND provider_id = $2`, [sessionId, providerId])).length) throw fail.notFound('Session')
}

const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function seriesLabel(o: { title: string; startDate: string; startTime: string; repeatWeekdays: number[] | null; timezone: string }, names: string | null): string {
  const [h, m] = o.startTime.split(':').map(Number)
  const time = `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`
  const when = o.repeatWeekdays?.length ? o.repeatWeekdays.map((d) => SHORT_DAYS[d]).join(', ') : formatDateTime(zonedToUtc(o.startDate, o.startTime.slice(0, 5), o.timezone), o.timezone, { weekday: undefined, hour: undefined, minute: undefined })
  const people = names ? names.split(', ').slice(0, 2).join(', ') + (names.split(', ').length > 2 ? ' +' + (names.split(', ').length - 2) : '') : null
  return [o.title, `${when} ${time}`, people].filter(Boolean).join(' · ')
}

const fillCount = (text: string, n: number) => text.replace('{n}', String(n)).replace('{dates}', n === 1 ? 'date' : 'dates')

const sessionMoveInput = sessionUpdateInput

const offeringMoveInput = offeringUpdateInput.extend({ allowOverlap: z.boolean().default(false), removeEmpty: z.boolean().default(false), skipEventDays: z.boolean().default(false), holidays: z.enum(['skip', 'keep']).nullish(), fromSessionId: z.string().optional() })

// Build 78 (2): "this and future dates" starts the move at one session;
// earlier future sessions keep their time. Clamped at now.
const fromStartOf = async (t: Db, offeringId: string, fromSessionId?: string): Promise<Date | undefined> => {
  if (!fromSessionId) return undefined
  const row = await maybeOne<{ startsAt: Date }>(t,
    `SELECT starts_at AS "startsAt" FROM sessions WHERE id = $1 AND offering_id = $2 AND status = 'scheduled'`, [fromSessionId, offeringId])
  if (!row) throw fail.notFound('Session')
  return new Date(Math.max(new Date(row.startsAt).getTime(), businessNow().getTime()))
}

const startOf = (t: Db, sessionId: string) => maybeOne<{ startsAt: Date; timezone: string }>(t,
  `SELECT s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1`, [sessionId])

const firstStartOf = (t: Db, offeringId: string) => maybeOne<{ id: string; startsAt: Date; timezone: string }>(t,
  `SELECT s.id, s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.offering_id = $1 AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz ORDER BY s.starts_at LIMIT 1`, [offeringId, businessNow()])

export const scheduleCommands = {
  'day.cancelPreview': command({
    summary: 'Before cancelling a whole day (rain): how many lessons and camp days, who will be told, who gets a card refund, and who you refund yourself by Venmo, Zelle or cash.',
    access: 'provider',
    mutates: false,
    input: z.object({ date: isoDate }),
    run: async ({ actor }, { date }) => {
      const { effects: _effects, ...preview } = await dryRun((t) => cancelDay(t, actor.providerId, actor.userId, date, null))
      return preview
    },
  }),

  'day.cancel': command({
    summary: 'Cancel everything you have on a day (rain): every lesson and every camp day you organize, all at once. Everyone is told, card payers are refunded, and the rest of a camp goes on.',
    access: 'provider',
    mutates: true,
    input: z.object({ date: isoDate, reason: optionalText(300) }),
    run: async ({ actor, db }, { date, reason }) => {
      const done = await tx((t) => cancelDay(t, actor.providerId, actor.userId, date, reason))
      await runEffects(db, done.effects)
      return { lessons: done.lessons, campDays: done.campDays, notified: done.told, message: dayCancelDoneText(done) }
    },
  }),

  'offerings.create': command({
    summary: 'Create a group lesson, private lesson, or paid hitting — one-time or weekly (choose weekdays), or open slots players book themselves. For a private or hitting lesson, say who it’s for. forPlayerId must be someone you’re connected with (a kid counts through their parent): they get an invite to accept and pay for every session, and only they can see it. For anyone else, give forPhone and forName: the reply is the same whatever is behind the number. If it belongs to someone you’re connected with, the invite goes to them straight away; otherwise the lesson waits for that number, they get one message with your join link (a text, or an app notice if they already have an account), and joining with that number connects you and puts the invite in their To do. They show under Not joined yet until they accept or join, and join your client list only when they accept. Leave both out for an open time anyone can book. Returns sessionId for a one-time lesson.',
    access: 'provider',
    mutates: true,
    input: offeringInput.and(z.object({ forPlayerId: z.string().nullish(), playerId: z.string().nullish(), forPhone: z.string().trim().max(32).nullish(), forName: personName.nullish(), allowOverlap: z.boolean().default(false), removeEmpty: z.boolean().default(false), skipEventDays: z.boolean().default(false), holidays: z.enum(['skip', 'keep']).nullish() })),
    run: async ({ actor, db }, { forPlayerId, playerId: legacyPlayerId, forPhone, forName, allowOverlap, removeEmpty, skipEventDays, holidays, ...raw }) => {
      const playerId = forPlayerId ?? legacyPlayerId
      if (playerId && forPhone) throw fail.badRequest('Pick one person: a player or a phone number.', { reason: 'for_one_person' })
      const phone = forPhone ? normalizePhone(forPhone) : null
      if (phone && !forName) throw fail.badRequest('Add their name for the text.', { reason: 'name_required', field: 'forName' })
      const oneTime = !raw.repeatWeekdays && raw.slotsPerDay === 1
      const player = playerId ? await getPlayer(db, playerId) : null
      if (playerId && !player) throw fail.notFound('Student')
      if (player) {
        await requireConnectedPlayer(db, actor.providerId, player.id)
        await requireCanReach(db, actor.providerId, player.userId ?? player.guardianUserId!)
      }
      const account = phone ? await playerWithPhone(db, phone) : null
      const blocked = account ? (await isBlocked(db, actor.providerId, account.userId!)) || (await eitherBlocked(db, actor.userId, account.userId!)) : false
      const connected = account && !blocked ? await isConnected(db, actor.userId, account.userId!) : false
      const forSomeone = Boolean(player || phone)
      if (forSomeone && (raw.slotsPerDay > 1 || raw.kind === 'group')) throw fail.badRequest('Pick a student only for a private lesson or paid hitting.', { reason: 'student_kind' })
      const input = forSomeone ? { ...raw, visibility: 'invite' as const, audience: player?.guardianUserId ? 'juniors' as const : 'adults' as const, levelSystem: null, levelMin: null, levelMax: null, levelTiers: null } : raw
      const inCreate = async (t: Db, offering: Offering) => {
        const generated = (await t.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at`, [offering.id])).map((r) => r.id)
        const holidaySkipped = raw.repeatWeekdays?.length ? await checkHolidays(t, generated, { holidays }) : []
        const all = generated.filter((id) => !holidaySkipped.includes(id))
        const skipped = await checkOverlaps(t, actor.providerId, all, { allowOverlap, removeEmpty, skipEventDays, events: true })
        const ids = all.filter((id) => !skipped.includes(id))
        const sessionId = oneTime ? ids[0] ?? null : null
        if (phone) {
          const { inviteId, fresh } = await holdForPhone(t, actor.providerId, offering.id, phone, forName!, connected)
          if (fresh && connected) await inviteToLessons(t, offering, { ...account!, displayName: forName! }, ids, oneTime)
          return { sessionId, booking: null, booked: 0, textInviteId: connected || blocked ? null : inviteId }
        }
        if (!player) return { sessionId, booking: null, booked: 0, textInviteId: null }
        return { sessionId, booking: await inviteToLessons(t, offering, player, ids, oneTime), booked: ids.length, textInviteId: null }
      }
      const { extra, ...created } = await createOffering(db, actor.providerId, input, async (t, offering) => {
        const done = await inCreate(t, offering)
        const threadId = offering.kind === 'group' || offering.kind === 'semi_private'
          ? offering.repeatWeekdays?.length
            ? null
            : await createThreadRowsInTx(t, { kind: 'offering', providerId: actor.providerId, title: offering.title, audience: offering.audience, column: 'offering_id', value: offering.id })
          : null
        return { ...done, threadId }
      })
      if (extra?.threadId) await settleAliases(extra.threadId)
      if (extra?.textInviteId) await textInvite(db, extra.textInviteId, account?.userId ?? null)
      const base = { ...created, sessionId: extra?.sessionId ?? null, booking: extra?.booking ?? null, booked: extra?.booked ?? 0 }
      if (phone) {
        const phoneText = formatPhone(phone)!
        return { ...base, onlyFor: { playerId: null, name: forName!, text: PHONE_INVITE_COPY.onlyFor.replace('{name}', forName!).replace('{phone}', phoneText), phoneText, bookerName: null },
          message: PHONE_INVITE_COPY.published.replace('{name}', forName!).replace('{phone}', phoneText) }
      }
      const booked = base.booked
      const booker = player ? (await namesOf(db, [player.userId ?? player.guardianUserId!]))[0] ?? player.displayName : null
      const onlyFor = player ? { playerId: player.id, name: player.displayName, text: OFFERING_COPY.onlyForStudent.replace('{name}', player.displayName), phoneText: null, bookerName: booker } : null
      const noun = OFFERING_NOUNS[created.offering.kind]
      const message = !booker || !booked ? TOLD_COPY.published
        : booked === 1 ? fill(TOLD_COPY.publishedInvitedOne, { who: booker })
        : fill(TOLD_COPY.publishedInvitedAll, { who: booker, n: booked, lessons: `${noun}s` })
      return { ...base, onlyFor, message }
    },
  }),

  'offerings.update': command({
    summary: 'Change a session series (title, price, capacity, level, court, days or time). Applies to future sessions.',
    access: 'provider',
    mutates: true,
    input: offeringUpdateInput.and(z.object({ allowOverlap: z.boolean().default(false), removeEmpty: z.boolean().default(false), skipEventDays: z.boolean().default(false), holidays: z.enum(['skip', 'keep']).nullish() })),
    run: async ({ actor, db }, { allowOverlap, removeEmpty, skipEventDays, holidays, ...input }) => {
      const { effects, told, timeChanged, ...result } = await updateOffering(db, actor.providerId, input, { allowOverlap, removeEmpty, skipEventDays, holidays })
      await runEffects(db, effects)
      const message = told.length ? fill(timeChanged ? TOLD_COPY.savedToldTime : TOLD_COPY.savedTold, toldWho(told)) : TOLD_COPY.saved
      if (input.capacity !== undefined) {
        const waiting = await db.query<{ id: string }>(
          `SELECT DISTINCT s.id FROM sessions s JOIN bookings b ON b.session_id = s.id AND b.status = 'waitlisted'
           WHERE s.offering_id = $1 AND s.starts_at > $2::timestamptz AND s.status = 'scheduled'`, [input.offeringId, businessNow()])
        for (const { id } of waiting) await tx(async (t) => promoteWaitlist(t, await lockSession(t, id)))
      }
      return { ...result, message }
    },
  }),

  'offerings.stopPreview': command({
    summary: 'Before stopping a series, see how many booked lessons it has and who would be told (for a three-way confirm: cancel them all and stop, stop and keep them, or back).',
    access: 'provider',
    mutates: false,
    input: z.object({ offeringId: z.string() }),
    run: ({ actor, db }, { offeringId }) => stopPreview(db, actor.providerId, offeringId),
  }),

  'offerings.archive': command({
    summary: 'Stop a session series. Future sessions without bookings are removed. With cancelBooked, booked lessons are cancelled too (full refunds, one message per family). Returns a message to show.',
    access: 'provider',
    mutates: true,
    input: z.object({ offeringId: z.string(), cancelBooked: z.boolean().default(false) }),
    run: async ({ actor, db }, { offeringId, cancelBooked }) => {
      const { effects, ...result } = await archiveOffering(db, actor.providerId, offeringId, cancelBooked)
      await runEffects(db, effects)
      return { ...result, goTo: 'lessons' as const }
    },
  }),

  'offerings.list': command({
    summary: 'List your active weekly series (for messaging everyone in one). One-time lessons are not included.',
    access: 'provider',
    mutates: false,
    input: z.object({}),
    run: async ({ actor, db }) => {
      const offerings = await listOfferings(db, actor.providerId)
      const names = await db.query<{ offeringId: string; names: string | null }>(
        `SELECT b.offering_id AS "offeringId", string_agg(DISTINCT b.player_name, ', ') AS names FROM bookings b JOIN sessions s ON s.id = b.session_id
         WHERE b.provider_id = $1 AND s.starts_at > $2::timestamptz AND b.status IN ('held','invited','confirmed','offered') GROUP BY b.offering_id`, [actor.providerId, businessNow()])
      const byOffering = new Map(names.map((n) => [n.offeringId, n.names]))
      return offerings.filter((o) => o.repeatWeekdays?.length).map((o) => ({ ...o, label: seriesLabel(o, byOffering.get(o.id) ?? null) }))
    },
  }),

  'offerings.addDate': command({
    summary: 'Put a skipped, removed or cancelled date of your series back on the schedule (the people in an invite series are invited to it).',
    access: 'provider',
    mutates: true,
    input: z.object({ offeringId: z.string(), date: isoDate, allowOverlap: z.boolean().default(false), removeEmpty: z.boolean().default(false) }),
    run: async ({ actor, db }, { offeringId, date, allowOverlap, removeEmpty }) => {
      const { sessionId } = await addDateBack(db, actor.providerId, offeringId, date, { allowOverlap, removeEmpty })
      return { sessionId, message: SERIES_GAP_COPY.added.replace('{date}', formatDateTime(zonedToUtc(date, '12:00', 'UTC'), 'UTC', { hour: undefined, minute: undefined })) }
    },
  }),

  'offerings.removeEmptyDates': command({
    summary: 'For a series only for invited people: take the future dates no one is booked for off your schedule (for example after they cancelled them).',
    access: 'provider',
    mutates: true,
    input: z.object({ offeringId: z.string() }),
    run: async ({ actor, db }, { offeringId }) => {
      await requireOwnOffering(db, actor.providerId, offeringId)
      const ids = await emptyInviteDates(db, offeringId)
      if (ids.length) await db.query(`UPDATE sessions SET status = 'cancelled', series_cancel = true, updated_at = now() WHERE id = ANY($1) AND status = 'scheduled'`, [ids])
      return { removed: ids.length, message: fillCount(SERIES_STATUS_COPY.removedEmpty, ids.length) }
    },
  }),

  'offerings.get': command({
    summary: 'Get one of your session series.',
    access: 'provider',
    mutates: false,
    input: z.object({ offeringId: z.string() }),
    run: async ({ actor, db }, { offeringId }) => {
      const offering = await requireOwnOffering(db, actor.providerId, offeringId)
      const upcoming = await listOfferingSessions(db, offeringId)
      const noun = OFFERING_NOUNS[offering.kind]
      const gaps = await seriesGaps(db, offering, upcoming.length ? new Date(upcoming.at(-1)!.startsAt) : null)
      const empty = await emptyInviteDates(db, offeringId)
      const cancelledBy = empty.length ? (await sessionWho(db, empty)).size : 0
      return {
        ...offering, upcoming, gaps,
        emptyDates: cancelledBy ? { count: empty.length, label: empty.length === 1 ? SERIES_STATUS_COPY.removeEmptyOne : fillCount(SERIES_STATUS_COPY.removeEmpty, empty.length), confirm: empty.length === 1 ? SERIES_STATUS_COPY.removeEmptyOneConfirm : fillCount(SERIES_STATUS_COPY.removeEmptyConfirm, empty.length) } : null,
        upcomingTitle: SERIES_STATUS_COPY.upcoming.replace('{total}', String(upcoming.length)).replace('{lessons}', upcoming.length === 1 ? noun : `${noun}s`),
        statusText: (await seriesStatuses(db, [offeringId])).get(offeringId) ?? null,
        inviteText: await inviteText(db, { offeringId }),
        usualFocus: offering.kind === 'hitting' ? null : { ...focusView(await offeringFocus(db, offeringId)), canEdit: true },
      }
    },
  }),

  'series.view': command({
    summary: 'A series’ public details: title, schedule and coach, plus its upcoming sessions with your booking state when signed in. Same visibility as one session: anyone sees public, clients see clients, invite stays hidden.',
    access: 'public',
    mutates: false,
    input: z.object({ offeringId: z.string() }),
    run: async ({ actor, db }, { offeringId }) => {
      const [series] = await db.query<{ id: string; title: string; kind: string; description: string | null; visibility: 'public' | 'clients' | 'invite'; timezone: string; startTime: string; repeatWeekdays: number[] | null; priceCents: number; capacity: number; audience: string; status: string; providerId: string; providerName: string; providerSlug: string }>(
        `SELECT o.id, o.title, o.kind, o.description, o.visibility, o.timezone, o.start_time::text AS "startTime", o.repeat_weekdays AS "repeatWeekdays",
           o.price_cents AS "priceCents", o.capacity, o.audience, o.status, o.provider_id AS "providerId",
           u.display_name AS "providerName", p.slug AS "providerSlug"
         FROM offerings o JOIN providers p ON p.id = o.provider_id JOIN users u ON u.id = p.user_id WHERE o.id = $1`, [offeringId])
      if (!series) throw fail.notFound('Series')
      if (series.visibility !== 'public' && actor?.providerId !== series.providerId) {
        if (series.visibility === 'clients' && actor && await isClientUser(db, series.providerId, actor.userId)) {
          // A client of the coach sees client-only series, like one session.
        } else throw fail.forbidden(series.visibility === 'invite' ? 'This series is by invitation from the coach.' : 'This series is for people the coach already coaches.')
      }
      const sessions = await listOfferingSessions(db, offeringId)
      const states = actor ? await mySessionStates(db, actor.userId, sessions.map((s) => s.id)) : null
      return {
        series,
        sessions: sessions.map((s) => ({ ...s, mine: states?.get(s.id) ?? null })),
        signedOutNote: actor ? null : BOOKING_COPY.signedOutNote,
      }
    },
  }),

  'sessions.list': command({
    summary: 'List your sessions (default: the next 14 days; or give days/offsetDays, or ISO from/to) with seats taken, waitlist, and requests.',
    access: 'provider',
    mutates: false,
    input: range,
    run: ({ actor, db }, { from, to }) => listProviderSessions(db, actor.providerId, from, to),
  }),

  'sessions.offered': command({
    summary: 'Me → Sessions, I offer: one row per session you provide (title + date), upcoming or past, plus one row per camp/tournament (per-event totals, never split by day). Each group row carries its session total from the ledger (card takings, outside receipts, sent-back refunds and open receivables; never roster or sticker sums); 1:1 rows (private, paid hitting) carry the counterpart and that booking’s amount instead. Rows carry status (scheduled/cancelled/completed; published/cancelled/completed for events) for Cancelled badging; cancelled sessions stay in their time scope. unsettled is true while anyone still owes on the row (dashed income signal).',
    access: 'provider',
    mutates: false,
    input: z.object({ scope: z.enum(['upcoming', 'past']).default('upcoming') }),
    run: ({ actor, db }, { scope }) => offeredSessions(db, actor.providerId, scope),
  }),

  'sessions.get': command({
    summary: 'Get one of your sessions, with what you can still do: change (until it starts), cancel (until it ends), rain out the day (until it starts, or while later sessions remain that day).',
    access: 'provider',
    mutates: false,
    input: z.object({ sessionId: z.string() }),
    run: ({ actor, db }, { sessionId }) => managedSession(db, actor.providerId, sessionId),
  }),

  'sessions.update': command({
    summary: 'Edit one session: change duration/capacity/price, add a note, record the court booking, or — for an open block with no bookings — move it, change its court or switch it between Once and Every week. Time changes with bookings go through sessions.move, where each booked learner accepts.',
    access: 'provider',
    mutates: true,
    input: sessionUpdateInput,
    run: ({ actor }, input) => tx((t) => applySessionUpdate(t, actor.providerId, input)),
  }),

  'sessions.removeSeries': command({
    summary: 'Remove every future week of an open repeating block (open sessions only; refuses when any future week has bookings).',
    access: 'provider',
    mutates: true,
    input: z.object({ sessionId: z.string() }),
    run: ({ actor }, input) => tx((t) => removeSeries(t, actor.providerId, input.sessionId)),
  }),

  'sessions.updatePreview': command({
    summary: 'Before saving a session change, see who on the waitlist would get a spot (for a confirm step).',
    access: 'provider',
    mutates: false,
    input: sessionUpdateInput,
    run: async ({ actor, db }, input) => {
      await requireOwnSession(db, actor.providerId, input.sessionId)
      return dryRun(async (t) => {
        const before = await t.query<{ id: string; name: string }>(`SELECT id, player_name AS name FROM bookings WHERE session_id = $1 AND status = 'waitlisted' ORDER BY waitlisted_at, created_at, id`, [input.sessionId])
        await applySessionUpdate(t, actor.providerId, input, { allowMove: true })
        return movingIn(t, 'bookings', before)
      })
    },
  }),

  'sessions.movePreview': command({
    summary: 'Before moving one lesson to a new date, time or length: who is booked and will be told, and who paid by card (they get a full refund only if they cancel).',
    access: 'provider',
    mutates: false,
    input: sessionMoveInput,
    run: async ({ actor, db }, input) => {
      await requireOwnSession(db, actor.providerId, input.sessionId)
      return dryRun(async (t) => {
        const booked = await bookedIn(t, [input.sessionId])
        const before = await startOf(t, input.sessionId)
        await applySessionUpdate(t, actor.providerId, input, { allowMove: true })
        const after = await startOf(t, input.sessionId)
        return movePreview(booked, [], before && after && before.startsAt.getTime() !== after.startsAt.getTime() ? changeText(before.startsAt, after.startsAt, after.timezone) : null)
      })
    },
  }),

  'sessions.move': command({
    summary: 'Move one lesson to a new date, time, length or court. Every booked learner goes pending on the change until they accept; no reply stays pending (never auto-accepted). Declining cancels only that learner’s occurrence, free. A newer change re-opens acceptance. Court changes apply to that date only.',
    access: 'provider',
    mutates: true,
    input: sessionMoveInput,
    run: async ({ actor }, input) => tx((t) => applySessionUpdate(t, actor.providerId, input, { allowMove: true })),
  }),

  'offerings.movePreview': command({
    summary: 'Before changing the days or time of a lesson series that has bookings (e.g. Tue/Thu → Wed/Fri): who will be told, who paid by card, and any date that can’t move.',
    access: 'provider',
    mutates: false,
    input: offeringMoveInput,
    run: async ({ actor, db }, { allowOverlap, removeEmpty, skipEventDays, holidays, fromSessionId, ...input }) => {
      await requireOwnOffering(db, actor.providerId, input.offeringId)
      return dryRun(async (t) => {
        const fromStart = await fromStartOf(t, input.offeringId, fromSessionId)
        const sessionIds = (await t.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND starts_at > $2::timestamptz${fromStart ? ` AND starts_at >= $3::timestamptz` : ''}`, fromStart ? [input.offeringId, businessNow(), fromStart] : [input.offeringId, businessNow()])).map((r) => r.id)
        const booked = await bookedIn(t, sessionIds)
        const before = await firstStartOf(t, input.offeringId)
        await applyOfferingUpdate(t, actor.providerId, input, { allowOverlap, allowBookedOverlap: allowOverlap, removeEmpty, skipEventDays, holidays }, { allowMove: true, ...(fromStart ? { fromStart } : {}) })
        const same = before ? await maybeOne<{ startsAt: Date; timezone: string }>(t, `SELECT s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1 AND s.status = 'scheduled'`, [before.id]) : null
        const after = same ?? await firstStartOf(t, input.offeringId)
        const cancelled = (await t.query<{ id: string }>(`SELECT id FROM sessions WHERE id = ANY($1) AND status = 'cancelled'`, [sessionIds])).map((r) => r.id)
        return movePreview(booked, cancelled, before && after && before.startsAt.getTime() !== after.startsAt.getTime() ? changeText(before.startsAt, after.startsAt, after.timezone) : null)
      })
    },
  }),

  'offerings.move': command({
    summary: 'Change the days or time of a lesson series that has bookings. Booked lessons move to the new days; everyone booked is told and can cancel free until each lesson starts. No answer means they’re coming. Pass fromSessionId to move only that date and the dates after it.',
    access: 'provider',
    mutates: true,
    input: offeringMoveInput,
    run: async ({ actor, db }, { allowOverlap, removeEmpty, skipEventDays, holidays, fromSessionId, ...input }) => {
      const fromStart = await fromStartOf(db, input.offeringId, fromSessionId)
      const { effects, told, ...result } = await updateOffering(db, actor.providerId, input, { allowOverlap, allowBookedOverlap: allowOverlap, removeEmpty, skipEventDays, holidays }, { allowMove: true, ...(fromStart ? { fromStart } : {}) })
      await runEffects(db, effects)
      return { ...result, message: told.length ? fill(result.timeChanged ? TOLD_COPY.savedToldTime : TOLD_COPY.savedTold, toldWho(told)) : TOLD_COPY.saved }
    },
  }),

  'schedule.public': command({
    summary: 'Get a coach or hitter’s public page with upcoming bookable sessions. Signed in, each session also says mine: booked, invited, waitlisted or requested when you or one of your kids is on it (null otherwise), so the page can say You’re booked instead of Full. canTakeBookings is false (with no sessions or camps) until the coach has set up how they get paid; openTimes says whether open times can be offered. Each camp or tournament likewise says mine: signedUp, waitlisted (or a spot offered) or invited (the coach sent you an invite to it). Guests get no mine.',
    access: 'public',
    mutates: false,
    input: z.object({ slug: profileSlug }),
    run: async ({ actor, db }, { slug }) => {
      const provider = await requirePublicProvider(db, slug)
      const { openTimes, canTakeBookings } = await setupFlow(db, provider.id)
      const pagePrefs = await myPagePublicFilter(db, provider.id)
      if (!pagePrefs.showCredentials) provider.certifications = []
      const listed = pagePrefs.showUpcoming
        ? (await listPublicSessions(db, provider.id)).filter((s) => (canTakeBookings || s.priceCents === 0) && !pagePrefs.hidden.has(s.id))
        : []
      const states = actor ? await mySessionStates(db, actor.userId, listed.map((s) => s.id)) : null
      const children = actor ? await mineChildNames(db, actor.userId, listed.map((s) => s.id)) : null
      const sessions = states ? listed.map((s) => ({ ...s, mine: states.get(s.id) ?? null, mineChild: children?.get(s.id) ?? null })) : listed
      const cards = canTakeBookings ? (await eventCards(db, provider.id)).filter((e) => !pagePrefs.hiddenEvents.has(e.id)) : []
      const eventStates = actor ? await myEventStates(db, actor.userId, cards.map((e) => e.id)) : null
      const events = eventStates ? cards.map((e) => ({ ...e, mine: eventStates.get(e.id) ?? null })) : cards
      const courts = (await listCourts(db, provider.id, { activeOnly: true })).map((c) => ({ id: c.id, name: c.name }))
      return { provider, openTimes, canTakeBookings, sessions, events, courts, signedOutNote: actor ? null : BOOKING_COPY.signedOutNote,
        blocked: actor ? await pairBlockState(db, actor.userId, await providerUserId(db, provider.id)) : 'none' as const }
    },
  }),
}
