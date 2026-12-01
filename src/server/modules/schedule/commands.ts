import { z } from 'zod'
import { requireCanReach } from '../clients/blocks'
import { requireConnectedPlayer } from '../connections/connections'
import { command } from '../../commands/define'
import { isoDate, optionalText, profileSlug } from '../../schemas'
import { BOOKING_COPY, formatMoney, OFFERING_COPY, OFFERING_NOUNS, SERIES_GAP_COPY, SERIES_STATUS_COPY, TOLD_COPY, toldWho } from '@/lib/format'
import { formatDateTime, zonedToUtc } from '@/lib/time'
import { dryRun, maybeOne, tx, type Db } from '../../db'
import { movingIn } from '../bookings/waitlist-preview'
import { checkHolidays, checkOverlaps } from './overlap'
import { runEffects } from '../payments/settlement'
import { clockText, daysText, lessonsNoun, namesOf, notifySeries, seriesFrom } from './series-notice'

const fill = (text: string, values: Record<string, string | number>) => Object.entries(values).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), text)
import { fail } from '../../errors'
import { lockSession, notifySessionMoved, placeBooking, promoteWaitlist, refreshOfferDeadlines } from '../bookings/engine'
import { addClient } from '../clients/clients'
import { getPlayer } from '../users/players'
import { requirePublicProvider } from '../providers/profile'
import { eventCards } from '../events/lists'
import { archiveOffering, stopPreview } from './stop'
import { bookedIn, changeText, movePreview } from './move-preview'
import { cancelDay, dayCancelDoneText } from './day-cancel'
import { addDateBack, applyOfferingUpdate, createOffering, listOfferings, offeringInput, offeringUpdateInput, requireOwnOffering, seriesGaps, updateOffering } from './offerings'
import { inviteText, seriesStatuses, emptyInviteDates, sessionWho } from './series-status'
import { listOfferingSessions, listProviderSessions, listPublicSessions, managedSession, sessionUpdateInput, updateSession } from './sessions'
import { focusView, offeringFocus } from '../progress/progress'

const DAY_MS = 86_400_000

const range = z.object({
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  days: z.number().int().min(1).max(62).default(14),
  offsetDays: z.number().int().min(-62).max(365).default(0),
}).transform(({ from, to, days, offsetDays }) => {
  if (from && to) return { from: new Date(from), to: new Date(to) }
  const start = new Date(Date.now() - 2 * 3_600_000 + offsetDays * DAY_MS)
  return { from: start, to: new Date(start.getTime() + days * DAY_MS) }
}).refine((r) => r.to > r.from && r.to.getTime() - r.from.getTime() <= 62 * DAY_MS, 'Range must be 1–62 days')

async function applySessionUpdate(t: Db, providerId: string, input: z.output<typeof sessionUpdateInput>, opts: { allowMove?: boolean } = {}) {
  const before = await lockSession(t, input.sessionId)
  const result = await updateSession(t, providerId, input, opts)
  if (result.moved) await checkOverlaps(t, providerId, [result.session.id], input)
  if (result.moved) await refreshOfferDeadlines(t, result.session)
  const notified = result.moved ? await notifySessionMoved(t, result.session, before.startsAt) : 0
  if (input.capacity !== undefined) await promoteWaitlist(t, await lockSession(t, input.sessionId))
  return { ...result, notified }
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

const offeringMoveInput = offeringUpdateInput.extend({ allowOverlap: z.boolean().default(false), removeEmpty: z.boolean().default(false), skipEventDays: z.boolean().default(false), holidays: z.enum(['skip', 'keep']).nullish() })

const startOf = (t: Db, sessionId: string) => maybeOne<{ startsAt: Date; timezone: string }>(t,
  `SELECT s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1`, [sessionId])

const firstStartOf = (t: Db, offeringId: string) => maybeOne<{ id: string; startsAt: Date; timezone: string }>(t,
  `SELECT s.id, s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.offering_id = $1 AND s.status = 'scheduled' AND s.starts_at > now() ORDER BY s.starts_at LIMIT 1`, [offeringId])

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
    summary: 'Create a group lesson, private lesson, semi-private lesson, or paid hitting — one-time or weekly (choose weekdays), or open slots players book themselves. For a private, semi-private or hitting lesson, give forPlayerId (someone on your client list, or a family’s player) and they get an invite to accept and pay for every session; only they can see it. Leave it out for an open time anyone can book. Returns sessionId for a one-time lesson.',
    access: 'provider',
    mutates: true,
    input: offeringInput.and(z.object({ forPlayerId: z.string().nullish(), playerId: z.string().nullish(), allowOverlap: z.boolean().default(false), removeEmpty: z.boolean().default(false), skipEventDays: z.boolean().default(false), holidays: z.enum(['skip', 'keep']).nullish() })),
    run: async ({ actor, db }, { forPlayerId, playerId: legacyPlayerId, allowOverlap, removeEmpty, skipEventDays, holidays, ...raw }) => {
      const playerId = forPlayerId ?? legacyPlayerId
      const oneTime = !raw.repeatWeekdays && raw.slotsPerDay === 1
      const player = playerId ? await getPlayer(db, playerId) : null
      if (playerId) {
        if (!player) throw fail.notFound('Student')
        await requireConnectedPlayer(db, actor.providerId, playerId)
        await requireCanReach(db, actor.providerId, player.userId ?? player.guardianUserId!)
        if (raw.slotsPerDay > 1 || raw.kind === 'group') throw fail.badRequest('Pick a student only for a private, semi-private or paid hitting lesson.', { reason: 'student_kind' })
      }
      const input = player ? { ...raw, visibility: 'invite' as const, audience: player.guardianUserId ? 'juniors' as const : 'adults' as const, levelSystem: null, levelMin: null, levelMax: null, levelTiers: null } : raw
      const { extra, ...created } = await createOffering(db, actor.providerId, input, async (t, offering) => {
        const generated = (await t.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at`, [offering.id])).map((r) => r.id)
        const holidaySkipped = raw.repeatWeekdays?.length ? await checkHolidays(t, generated, { holidays }) : []
        const all = generated.filter((id) => !holidaySkipped.includes(id))
        const skipped = await checkOverlaps(t, actor.providerId, all, { allowOverlap, removeEmpty, skipEventDays, events: true })
        const ids = all.filter((id) => !skipped.includes(id))
        const sessionId = oneTime ? ids[0] ?? null : null
        if (!player) return { sessionId, booking: null, booked: 0 }
        await addClient(t, actor.providerId, player.id, 'booking')
        let first: { id: string; status: string } | null = null
        for (const id of ids) {
          const placed = await placeBooking(t, { session: await lockSession(t, id), player, bookedByUserId: player.userId ?? player.guardianUserId!, useCredit: true, byProvider: true, quiet: !oneTime })
          first ??= { id: placed.booking.id, status: placed.booking.status }
        }
        if (!oneTime && ids.length) {
          const session = await lockSession(t, ids[0])
          const from = await seriesFrom(t, ids, offering.timezone)
          const often = offering.repeatEveryWeeks > 1 ? `every-${offering.repeatEveryWeeks}-weeks` : 'weekly'
          const days = offering.repeatWeekdays?.length ? ` on ${daysText(offering.repeatWeekdays, true)}` : ''
          await notifySeries(t, ids, 'booking.invited', ({ you, name }) => `${session.providerName} added ${you ? 'you' : name} to ${often} ${lessonsNoun(offering.kind)}${days} at ${clockText(offering.startTime)}${from ? `, from ${from}` : ''}.`,
            `${offering.priceCents > 0 ? `${formatMoney(offering.priceCents)} each. ` : ''}${BOOKING_COPY.confirmAll.replace('{n}', String(ids.length))}.`, `${offering.id}:created`)
        }
        return { sessionId, booking: first, booked: ids.length }
      })
      const onlyFor = player ? { playerId: player.id, name: player.displayName, text: OFFERING_COPY.onlyForStudent.replace('{name}', player.displayName) } : null
      const booked = extra?.booked ?? 0
      const booker = player ? (await namesOf(db, [player.userId ?? player.guardianUserId!]))[0] ?? player.displayName : null
      const noun = OFFERING_NOUNS[created.offering.kind]
      const message = !booker || !booked ? TOLD_COPY.published
        : booked === 1 ? fill(TOLD_COPY.publishedInvitedOne, { who: booker })
        : fill(TOLD_COPY.publishedInvitedAll, { who: booker, n: booked, lessons: `${noun}s` })
      return { ...created, sessionId: extra?.sessionId ?? null, booking: extra?.booking ?? null, booked, onlyFor, message }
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
           WHERE s.offering_id = $1 AND s.starts_at > now() AND s.status = 'scheduled'`, [input.offeringId])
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
         WHERE b.provider_id = $1 AND s.starts_at > now() AND b.status IN ('held','invited','confirmed','offered') GROUP BY b.offering_id`, [actor.providerId])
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

  'sessions.list': command({
    summary: 'List your sessions (default: the next 14 days; or give days/offsetDays, or ISO from/to) with seats taken, waitlist, and requests.',
    access: 'provider',
    mutates: false,
    input: range,
    run: ({ actor, db }, { from, to }) => listProviderSessions(db, actor.providerId, from, to),
  }),

  'sessions.get': command({
    summary: 'Get one of your sessions, with what you can still do: change (until it starts), cancel (until it ends), rain out the day (until it starts, or while later sessions remain that day).',
    access: 'provider',
    mutates: false,
    input: z.object({ sessionId: z.string() }),
    run: ({ actor, db }, { sessionId }) => managedSession(db, actor.providerId, sessionId),
  }),

  'sessions.update': command({
    summary: 'Edit one session: move it (booked players are told), change duration/capacity/price, add a note, or record the court booking.',
    access: 'provider',
    mutates: true,
    input: sessionUpdateInput,
    run: ({ actor }, input) => tx((t) => applySessionUpdate(t, actor.providerId, input)),
  }),

  'sessions.updatePreview': command({
    summary: 'Before saving a session change, see who on the waitlist would get a spot (for a confirm step).',
    access: 'provider',
    mutates: false,
    input: sessionUpdateInput,
    run: async ({ actor, db }, input) => {
      await requireOwnSession(db, actor.providerId, input.sessionId)
      return dryRun(async (t) => {
        const before = await t.query<{ id: string; name: string }>(`SELECT id, player_name AS name FROM bookings WHERE session_id = $1 AND status = 'waitlisted' ORDER BY waitlisted_at, created_at`, [input.sessionId])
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
    summary: 'Move one lesson to a new date, time or length. Everyone booked is told and can cancel free until it starts; no answer means they’re coming.',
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
    run: async ({ actor, db }, { allowOverlap, removeEmpty, skipEventDays, holidays, ...input }) => {
      await requireOwnOffering(db, actor.providerId, input.offeringId)
      return dryRun(async (t) => {
        const sessionIds = (await t.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND starts_at > now()`, [input.offeringId])).map((r) => r.id)
        const booked = await bookedIn(t, sessionIds)
        const before = await firstStartOf(t, input.offeringId)
        await applyOfferingUpdate(t, actor.providerId, input, { allowOverlap, removeEmpty, skipEventDays, holidays }, { allowMove: true })
        const same = before ? await maybeOne<{ startsAt: Date; timezone: string }>(t, `SELECT s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1 AND s.status = 'scheduled'`, [before.id]) : null
        const after = same ?? await firstStartOf(t, input.offeringId)
        const cancelled = (await t.query<{ id: string }>(`SELECT id FROM sessions WHERE id = ANY($1) AND status = 'cancelled'`, [sessionIds])).map((r) => r.id)
        return movePreview(booked, cancelled, before && after && before.startsAt.getTime() !== after.startsAt.getTime() ? changeText(before.startsAt, after.startsAt, after.timezone) : null)
      })
    },
  }),

  'offerings.move': command({
    summary: 'Change the days or time of a lesson series that has bookings. Booked lessons move to the new days; everyone booked is told and can cancel free until each lesson starts. No answer means they’re coming.',
    access: 'provider',
    mutates: true,
    input: offeringMoveInput,
    run: async ({ actor, db }, { allowOverlap, removeEmpty, skipEventDays, holidays, ...input }) => {
      const { effects, told, ...result } = await updateOffering(db, actor.providerId, input, { allowOverlap, removeEmpty, skipEventDays, holidays }, { allowMove: true })
      await runEffects(db, effects)
      return { ...result, message: told.length ? fill(result.timeChanged ? TOLD_COPY.savedToldTime : TOLD_COPY.savedTold, toldWho(told)) : TOLD_COPY.saved }
    },
  }),

  'schedule.public': command({
    summary: 'Get a coach or hitter’s public page with upcoming bookable sessions.',
    access: 'public',
    mutates: false,
    input: z.object({ slug: profileSlug }),
    run: async ({ actor, db }, { slug }) => {
      const provider = await requirePublicProvider(db, slug)
      return { provider, sessions: await listPublicSessions(db, provider.id), events: await eventCards(db, provider.id), signedOutNote: actor ? null : BOOKING_COPY.signedOutNote }
    },
  }),
}
