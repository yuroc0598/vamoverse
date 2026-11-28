import { z } from 'zod'
import { PAY_METHODS, SENT_METHODS } from '@/lib/pay-methods'
import { getPayHow } from '../payments/payhow'
import { command } from '../../commands/define'
import { appUrl } from '../../config'
import { maybeOne, tx, type Db } from '../../db'
import { fail } from '../../errors'
import { newId } from '../../ids'
import { isoDate, optionalText, personName, wallTime } from '../../schemas'
import type { Effects } from '../bookings/engine'
import { runEffects } from '../payments/settlement'
import { formatSessionRange, zonedToUtc } from '@/lib/time'
import { enqueue } from '../notifications/outbox'
import { listCourts } from '../providers/courts'
import { requireProvider } from '../providers/profile'
import type { Actor } from '../users/accounts'
import { listFamily } from '../users/players'
import {
  addDay, audienceBlocker, createBlocker, createEvent, eventInput, eventUpdateInput, MAX_DIVISION_CAPACITY, MAX_EVENT_CAPACITY, MAX_OPTIONS,
  getEventRow, requireEventRow, REG_OPEN_SQL, updateEvent, type EventRow,
} from './events'
import { registrationBalanceUrl, registrationCheckoutUrl } from './checkout'
import { registrationPath } from './links'
import {
  cancelEventDay, cancelRegistration, cancelWholeEvent, getRegistration, moveRegistration, moveTargets, register, registrationView, removeRegistration,
  requireRegistration, settleOutside, withdrawRegistration, type DirectRefund,
} from './registrations'
import { attendanceFor, listRegistrations, markAttendance, myRegistrations, registrationAccess, registrationDetail, registrationsCsv } from './signups'
import { markRegistrationSent, registrationNotReceived, registrationRefundSent } from './sent'
import { inviteHost, leaveEvent, removeHost, respondHost } from './hosts'
import { eventSchedule, findEvents, hostingEvents, range } from './lists'
import { nextMatchFor, publicName, requireDivision } from './draws'
import { eventDetail, eventPublic, hostAccess, listDays, permissionsFor, signupCount, toEventCard, type EventPermissions, type HostAccess } from './views'

type Need = 'creator' | 'host' | 'invitee'

async function requireRole(db: Db, actor: Actor, eventId: string, need: Need, can?: keyof EventPermissions): Promise<{ event: EventRow; access: HostAccess }> {
  const event = await requireEventRow(db, eventId)
  const access = await hostAccess(db, eventId, actor.userId)
  if (!access || (need !== 'invitee' && access.status !== 'accepted')) throw fail.notFound('Event')
  if (need === 'creator' && access.role !== 'creator') throw fail.forbidden('Only the event’s creator can do that.', { reason: 'creator_only' })
  if (can) {
    const perms = permissionsFor(access, event, (await signupCount(db, eventId)).any)
    if (!perms[can]) throw fail.forbidden('That isn’t possible for this event right now.', { reason: 'not_allowed' })
  }
  return { event, access }
}

const detail = (db: Db, eventId: string, access: HostAccess) => eventDetail(db, eventId, access, appUrl())

async function requirePerms(db: Db, actor: Actor, id: string, can: keyof EventPermissions): Promise<{ event: EventRow; access: HostAccess; perms: EventPermissions }> {
  const event = await requireEventRow(db, id)
  const access = await hostAccess(db, id, actor.userId)
  if (!access || access.status !== 'accepted') throw fail.notFound('Event')
  const perms = permissionsFor(access, event, (await signupCount(db, id)).any)
  if (!perms[can]) {
    const creatorOnly = ['canEditEvent', 'canEditWaiver', 'canPublish', 'canCancel', 'canDelete', 'canManageHosts', 'canManageMoney'].includes(can)
    throw fail.forbidden(creatorOnly && access.role !== 'creator' ? 'Only the event’s organizer can do that.' : 'That isn’t possible for this event right now.', { reason: creatorOnly && access.role !== 'creator' ? 'creator_only' : 'not_allowed' })
  }
  return { event, access, perms }
}

async function withEffects<T>(db: Db, fn: (t: Db) => Promise<{ result: T; effects: Effects }>): Promise<T> {
  const { result, effects } = await tx(fn)
  await runEffects(db, effects)
  return result
}
const eventId = z.object({ eventId: z.string() })

async function partnerInvite(db: Db, eventId: string, code: string | null | undefined) {
  if (!code) return null
  const row = await maybeOne<{ optionId: string; optionLabel: string; name: string; partnerId: string | null; status: string }>(db,
    `SELECT r.option_id AS "optionId", o.label AS "optionLabel", r.player_name AS name, r.partner_registration_id AS "partnerId", r.status
     FROM event_registrations r JOIN event_options o ON o.id = r.option_id WHERE r.partner_invite_code = $1 AND r.event_id = $2`, [code, eventId])
  if (!row) return null
  const valid = !row.partnerId && ['held', 'confirmed'].includes(row.status)
  return { optionId: row.optionId, optionLabel: row.optionLabel, partnerName: publicName(row.name), valid }
}

interface CancelOutcome { notified: number; refundedCents: number; directRefunds: DirectRefund[]; refundsLine: string }

class PreviewRollback extends Error {
  constructor(readonly outcome: CancelOutcome) { super('preview') }
}

async function previewCancel(run: (t: Db, event: EventRow) => Promise<CancelOutcome>, eventId: string) {
  try {
    await tx(async (t) => { throw new PreviewRollback(await run(t, await requireEventRow(t, eventId, { forUpdate: true }))) })
  } catch (e) {
    if (!(e instanceof PreviewRollback)) throw e
    return { notified: e.outcome.notified, refundedCents: e.outcome.refundedCents, directRefunds: e.outcome.directRefunds, summary: e.outcome.refundsLine }
  }
  throw fail.conflict('Could not preview.')
}

export const eventCommands = {
  'events.newDefaults': command({
    summary: 'What the New Event form needs: whether you can create one, which audiences and payment rules you can pick (with reasons), your courts, and your last waiver text.',
    access: 'user',
    mutates: false,
    input: z.object({}),
    run: async ({ actor, db }) => {
      const provider = actor.providerId ? await requireProvider(db, actor.providerId) : null
      const blocked = createBlocker(provider)
      const lastWaiver = provider ? await maybeOne<{ body: string }>(db,
        `SELECT w.body FROM event_waivers w JOIN events e ON e.id = w.event_id WHERE e.creator_provider_id = $1 ORDER BY w.created_at DESC LIMIT 1`, [provider.id]) : null
      return {
        canCreate: !blocked, reason: blocked?.reason ?? null, message: blocked?.message ?? null,
        audiences: (['adults', 'juniors', 'all'] as const).map((value) => {
          const b = provider && audienceBlocker(provider, value)
          return { value, allowed: Boolean(provider) && !b, reason: b?.reason ?? null, message: b?.message ?? null }
        }),
        methodChoices: provider ? (await getPayHow(db, provider.id)).methodChoices : [],
        lastWaiverBody: lastWaiver?.body ?? null,
        timezone: provider?.timezone ?? 'America/Los_Angeles',
        courts: provider ? (await listCourts(db, provider.id)).map((c) => ({ id: c.id, name: c.name, address: c.address })) : [],
        limits: { maxCapacity: MAX_EVENT_CAPACITY, maxOptions: MAX_OPTIONS, maxDivisionCapacity: MAX_DIVISION_CAPACITY },
      }
    },
  }),

  'events.create': command({
    summary: 'Create a camp or a match (a draft until you publish it): days and times, price options (whole camp, per week, early bird) or match divisions (singles/doubles, gender, ages, level), capacity, deadline, refund rule, waiver.',
    access: 'provider',
    mutates: true,
    input: eventInput,
    run: async ({ actor, db }, input) => {
      const id = await tx((t) => createEvent(t, actor.providerId, actor.userId, input))
      return detail(db, id, { role: 'creator', status: 'accepted' })
    },
  }),

  'events.update': command({
    summary: 'Change an event (creator only): details, location, capacity, ages, level, deadline, refund rule, price options.',
    access: 'user',
    mutates: true,
    assistant: false,
    input: eventUpdateInput,
    run: async ({ actor, db }, input) => {
      const { access } = await requireRole(db, actor, input.eventId, 'creator', 'canEditEvent')
      const notified = await tx(async (t) => updateEvent(t, await requireEventRow(t, input.eventId, { forUpdate: true }), input))
      return { ...(await detail(db, input.eventId, access)), notified }
    },
  }),

  'events.publish': command({
    summary: 'Publish a draft event so people can find it and sign up (creator only).',
    access: 'user',
    mutates: true,
    assistant: false,
    input: eventId,
    run: async ({ actor, db }, { eventId: id }) => {
      const { access } = await requireRole(db, actor, id, 'creator', 'canPublish')
      const future = await maybeOne(db, `SELECT 1 FROM event_days WHERE event_id = $1 AND status = 'scheduled' AND starts_at > now()`, [id])
      if (!future) throw fail.badRequest('Add a day in the future before publishing.', { reason: 'schedule_empty' })
      await db.query(`UPDATE events SET status = 'published', published_at = now(), updated_at = now() WHERE id = $1 AND status = 'draft'`, [id])
      return detail(db, id, access)
    },
  }),

  'events.addDay': command({
    summary: 'Add a day to an event (creator only).',
    access: 'user',
    mutates: true,
    assistant: false,
    input: z.object({ eventId: z.string(), date: isoDate, startTime: wallTime, endTime: wallTime }),
    run: async ({ actor, db }, input) => {
      const { event, access } = await requireRole(db, actor, input.eventId, 'creator', 'canEditEvent')
      await addDay(db, event, input.date, input.startTime, input.endTime)
      return detail(db, input.eventId, access)
    },
  }),

  'events.updateDay': command({
    summary: 'Move one event day or change its times (creator only); everyone signed up for that day is told.',
    access: 'user',
    mutates: true,
    assistant: false,
    input: z.object({ eventId: z.string(), dayId: z.string(), date: isoDate.optional(), startTime: wallTime.optional(), endTime: wallTime.optional() }),
    run: async ({ actor, db }, input) => {
      const { event } = await requireRole(db, actor, input.eventId, 'creator', 'canEditEvent')
      return tx(async (t) => {
        const day = await maybeOne<{ date: string; start: string; end: string; status: string }>(t,
          `SELECT date::text AS date, to_char(starts_at AT TIME ZONE $3, 'HH24:MI') AS start, to_char(ends_at AT TIME ZONE $3, 'HH24:MI') AS "end", status
           FROM event_days WHERE id = $1 AND event_id = $2 FOR UPDATE`, [input.dayId, input.eventId, event.timezone])
        if (!day) throw fail.notFound('Day')
        if (day.status !== 'scheduled') throw fail.conflict('That day was cancelled.', { reason: 'day_cancelled' })
        const date = input.date ?? day.date
        const start = input.startTime ?? day.start
        const end = input.endTime ?? day.end
        if (end <= start) throw fail.badRequest('The end time must be after the start time.', { reason: 'schedule_invalid' })
        const startsAt = zonedToUtc(date, start, event.timezone)
        if (startsAt.getTime() <= Date.now()) throw fail.badRequest('Pick a time in the future.', { reason: 'schedule_invalid' })
        await t.query(`UPDATE event_days SET date = $2, starts_at = $3, ends_at = $4 WHERE id = $1`, [input.dayId, date, startsAt, zonedToUtc(date, end, event.timezone)])
        const people = await t.query<{ id: string; userId: string }>(
          `SELECT DISTINCT r.id, r.booked_by_user_id AS "userId" FROM event_registrations r JOIN event_options o ON o.id = r.option_id
           WHERE r.event_id = $1 AND $2 = ANY(o.day_ids) AND r.status IN ${REG_OPEN_SQL}`, [input.eventId, input.dayId])
        const { registrationPath } = await import('./links')
        for (const p of people) {
          await enqueue(t, { userId: p.userId, kind: 'event.day_moved', title: `${event.title}: a day moved`,
            body: `Now ${formatSessionRange(startsAt, zonedToUtc(date, end, event.timezone), event.timezone)}.`,
            link: registrationPath(p.id), dedupeKey: `day_moved:${input.dayId}:${p.id}:${date}${start}` })
        }
        return { day: { id: input.dayId, date, startsAt, endsAt: zonedToUtc(date, end, event.timezone) }, notified: people.length }
      })
    },
  }),

  'events.delete': command({
    summary: 'Delete an event that’s still a draft or has no sign-ups (creator only).',
    access: 'user',
    mutates: true,
    assistant: false,
    input: eventId,
    run: async ({ actor, db }, { eventId: id }) => {
      await requireRole(db, actor, id, 'creator', 'canDelete')
      await db.query(`DELETE FROM events WHERE id = $1`, [id])
      return { deleted: true as const }
    },
  }),

  'events.inviteHost': command({
    summary: 'Invite a co-host by email or mobile number (creator only). If they have no account yet, the invite waits for them.',
    access: 'user',
    mutates: true,
    assistant: false,
    input: z.object({ eventId: z.string(), email: z.email().nullish(), phone: z.string().trim().max(32).nullish() })
      .refine((v) => Boolean(v.email) !== Boolean(v.phone), 'Enter an email or a mobile number'),
    run: async ({ actor, db }, input) => {
      const { event } = await requireRole(db, actor, input.eventId, 'creator', 'canManageHosts')
      return tx((t) => inviteHost(t, event, actor.userId, input))
    },
  }),

  'events.respondHost': command({
    summary: 'Accept or decline an invitation to co-host an event.',
    access: 'user',
    mutates: true,
    assistant: false,
    input: z.object({ eventId: z.string(), accept: z.boolean() }),
    run: async ({ actor, db }, { eventId: id, accept }) => {
      const { event } = await requireRole(db, actor, id, 'invitee')
      await respondHost(db, event, actor.userId, accept)
      return accept ? detail(db, id, { role: 'cohost', status: 'accepted' }) : { declined: true as const }
    },
  }),

  'events.removeHost': command({
    summary: 'Remove a co-host or cancel their invite (creator only).',
    access: 'user',
    mutates: true,
    assistant: false,
    input: z.object({ eventId: z.string(), hostId: z.string() }),
    run: async ({ actor, db }, { eventId: id, hostId }) => {
      const { event } = await requireRole(db, actor, id, 'creator', 'canManageHosts')
      await removeHost(db, event, hostId)
      return { removed: true as const }
    },
  }),

  'events.leave': command({
    summary: 'Stop co-hosting an event.',
    access: 'user',
    mutates: true,
    assistant: false,
    input: eventId,
    run: async ({ actor, db }, { eventId: id }) => {
      const { event, access } = await requireRole(db, actor, id, 'host')
      if (access.role === 'creator') throw fail.forbidden('The creator can’t leave their own event.', { reason: 'creator_only' })
      await leaveEvent(db, event, actor.userId)
      return { left: true as const }
    },
  }),

  'events.setWaiver': command({
    summary: 'Set the event’s waiver text (creator only). Each edit is a new version; earlier sign-ups keep the version they agreed to.',
    access: 'user',
    mutates: true,
    assistant: false,
    input: z.object({ eventId: z.string(), body: z.string().trim().min(1).max(20000) }),
    run: async ({ actor, db }, { eventId: id, body }) => {
      await requireRole(db, actor, id, 'creator', 'canEditWaiver')
      return tx(async (t) => {
        await t.query(`SELECT 1 FROM events WHERE id = $1 FOR UPDATE`, [id])
        const [row] = await t.query<{ id: string; version: number; body: string; createdAt: Date }>(
          `INSERT INTO event_waivers (id, event_id, version, body, created_by_user_id)
           SELECT $1, $2, COALESCE(max(version), 0) + 1, $3, $4 FROM event_waivers WHERE event_id = $2
           RETURNING id, version, body, created_at AS "createdAt"`, [newId('ewv'), id, body, actor.userId])
        return { waiver: row }
      })
    },
  }),

  'events.get': command({
    summary: 'An event you host (or are invited to co-host): details, days, options with seats, hosts, waiver, sign-up counts, and what you can do.',
    access: 'user',
    mutates: false,
    input: eventId,
    run: async ({ actor, db }, { eventId: id }) => detail(db, id, (await requireRole(db, actor, id, 'invitee')).access),
  }),

  'events.hosting': command({
    summary: 'Camps and matches you host (upcoming, past or drafts), and invitations to co-host.',
    access: 'user',
    mutates: false,
    input: z.object({ scope: z.enum(['upcoming', 'past', 'drafts']).default('upcoming') }),
    run: ({ actor, db }, { scope }) => hostingEvents(db, actor, scope),
  }),

  'events.schedule': command({
    summary: 'Event days in a date range that you host or are signed up for (yourself or your juniors), to show next to your sessions.',
    access: 'user',
    mutates: false,
    input: range,
    run: ({ actor, db }, { from, to }) => eventSchedule(db, actor, from, to),
  }),

  'events.view': command({
    summary: 'An event’s public page: details, days, price options (or match divisions) with spots left, hosts, waiver, refund rule, and (signed in) who in your family can sign up. A partner code (from a doubles partner link) says who invited you.',
    access: 'public',
    mutates: false,
    input: eventId.extend({ partner: z.string().max(32).nullish() }),
    run: async ({ actor, db }, { eventId: id, partner }) => ({ ...(await eventPublic(db, id, actor, listFamily)), partnerInvite: await partnerInvite(db, id, partner) }),
  }),

  'find.events': command({
    summary: 'Find camps and matches open for sign-up (spots or a waitlist), soonest first, optionally by kind, area or keyword.',
    access: 'public',
    mutates: false,
    input: z.object({ kind: z.enum(['camp', 'match']).optional(), area: z.string().trim().max(80).optional(), query: z.string().trim().max(80).optional() }),
    run: ({ db }, input) => findEvents(db, input),
  }),

  'events.register': command({
    summary: 'Sign up yourself or a junior you manage for an event option or match division: photo consent and the waiver (if any); for doubles, a partner’s invite code or “looking for a partner”; `method` is one of the option’s payOptions (needed when there are several). Card returns a checkout link; Venmo, Zelle and cash sign up right away and are paid to the organizer; full options join the waitlist.',
    access: 'user',
    mutates: true,
    input: z.object({
      eventId: z.string(), optionId: z.string(), playerId: z.string(), photoConsent: z.boolean(),
      waiver: z.object({ waiverId: z.string(), signatureName: personName, agree: z.literal(true, { error: 'Agree to the waiver to sign up' }) }).nullish(),
      partner: z.union([z.object({ inviteCode: z.string().min(1).max(32) }), z.object({ lookingForPartner: z.literal(true) })]).nullish(),
      method: z.enum(PAY_METHODS).nullish(),
    }),
    run: async ({ actor, db, ip }, input) => {
      const placed = await tx((t) => register(t, actor, input, ip))
      const registration = await registrationView(db, placed.registrationId)
      const checkoutUrl = placed.paymentId ? await registrationCheckoutUrl(db, placed.registrationId) : null
      return { registration, message: placed.message, checkoutUrl, manageUrl: registrationPath(placed.registrationId) }
    },
  }),

  'events.mine': command({
    summary: 'Your sign-ups for camps and matches (and your juniors’), upcoming or past, with the next match once a draw is published.',
    access: 'user',
    mutates: false,
    input: z.object({ scope: z.enum(['upcoming', 'past']).default('upcoming') }),
    run: async ({ actor, db }, { scope }) => {
      const rows = await myRegistrations(db, actor, scope)
      const out = []
      for (const r of rows) {
        const event = (await getEventRow(db, r.eventId))!
        const reg = (await getRegistration(db, r.id))!
        const nextMatch = event.kind === 'match' && r.status === 'confirmed' ? await nextMatchFor(db, r.id, await requireDivision(db, r.optionId).catch(() => null)) : null
        out.push({ ...r, event: await toEventCard(db, event), days: (await listDays(db, r.eventId)).filter((d) => reg.dayIds.includes(d.id)), nextMatch })
      }
      return out
    },
  }),

  'events.registration': command({
    summary: 'One sign-up: the event, the days it covers, payment, what cancelling would cost.',
    access: 'user',
    mutates: false,
    input: z.object({ registrationId: z.string(), token: z.string().max(64).nullish() }),
    run: async ({ actor, db }, { registrationId, token }) => {
      const reg = await requireRegistration(db, registrationId)
      return registrationDetail(db, actor, registrationId, token, (await getEventRow(db, reg.eventId))!)
    },
  }),

  'events.checkout': command({
    summary: 'Get the payment link that confirms a held or offered sign-up.',
    access: 'user',
    mutates: true,
    assistant: false,
    input: z.object({ registrationId: z.string(), token: z.string().max(64).nullish() }),
    run: async ({ actor, db }, { registrationId, token }) => {
      if (await registrationAccess(db, actor, registrationId, token) !== 'owner') throw fail.forbidden('Only the family can pay.', { reason: 'not_allowed' })
      return { checkoutUrl: await registrationCheckoutUrl(db, registrationId) }
    },
  }),

  'events.payBalance': command({
    summary: 'Get the card payment link for money still owed on a sign-up.',
    access: 'user',
    mutates: true,
    assistant: false,
    input: z.object({ registrationId: z.string(), token: z.string().max(64).nullish() }),
    run: async ({ actor, db }, { registrationId, token }) => {
      if (await registrationAccess(db, actor, registrationId, token) !== 'owner') throw fail.forbidden('Only the family can pay.', { reason: 'not_allowed' })
      return { checkoutUrl: await registrationBalanceUrl(db, registrationId) }
    },
  }),

  'events.cancelRegistration': command({
    summary: 'Cancel a sign-up (or leave the waitlist). Refunds follow the event’s refund rule.',
    access: 'user',
    mutates: true,
    input: z.object({ registrationId: z.string(), token: z.string().max(64).nullish() }),
    run: async ({ actor, db }, { registrationId, token }) => {
      if (await registrationAccess(db, actor, registrationId, token) !== 'owner') throw fail.forbidden('Only the family can cancel; the organizer removes sign-ups.', { reason: 'not_allowed' })
      return withEffects(db, async (t) => {
        const done = await cancelRegistration(t, registrationId)
        return { result: { registration: await registrationView(t, registrationId), summary: done.summary }, effects: done.effects }
      })
    },
  }),

  'events.registrations': command({
    summary: 'Who signed up (hosts): player, age, rating or level, option, status, payment, no-photos, waiver, attendance. No phone numbers or emails.',
    access: 'user',
    mutates: false,
    input: z.object({ eventId: z.string(), optionId: z.string().optional() }),
    run: async ({ actor, db }, { eventId: id, optionId }) => {
      const { event, perms } = await requirePerms(db, actor, id, 'canViewSignups')
      return listRegistrations(db, event, { optionId, canManageMoney: perms.canManageMoney, canMove: perms.canMove, canWithdraw: perms.canWithdraw, canAttendance: perms.canAttendance, canRunDraw: perms.canRunDraw })
    },
  }),

  'events.registrationsCsv': command({
    summary: 'The sign-up list as a CSV file (no contact details).',
    access: 'user',
    mutates: false,
    assistant: false,
    input: eventId,
    run: async ({ actor, db }, { eventId: id }) => registrationsCsv(db, (await requirePerms(db, actor, id, 'canExport')).event),
  }),

  'events.attendance': command({
    summary: 'Attendance for one event day (hosts).',
    access: 'user',
    mutates: false,
    input: z.object({ eventId: z.string(), dayId: z.string() }),
    run: async ({ actor, db }, { eventId: id, dayId }) => attendanceFor(db, (await requirePerms(db, actor, id, 'canAttendance')).event, dayId),
  }),

  'events.markAttendance': command({
    summary: 'Mark a player present or absent on an event day (or clear it).',
    access: 'user',
    mutates: true,
    input: z.object({ registrationId: z.string(), dayId: z.string(), status: z.enum(['present', 'absent']).nullable() }),
    run: async ({ actor, db }, { registrationId, dayId, status }) => {
      const reg = await requireRegistration(db, registrationId)
      const { event } = await requirePerms(db, actor, reg.eventId, 'canAttendance')
      return markAttendance(db, event, registrationId, dayId, status, actor.userId)
    },
  }),

  'events.moveTargets': command({
    summary: 'Where a confirmed sign-up can switch (another week, day or division): spots left, why a switch isn’t allowed, the refund choices and the confirm text.',
    access: 'user',
    mutates: false,
    input: z.object({ registrationId: z.string() }),
    run: async ({ actor, db }, { registrationId }) => {
      const reg = await requireRegistration(db, registrationId)
      const { event, perms } = await requirePerms(db, actor, reg.eventId, 'canMove')
      return { targets: await moveTargets(db, event, reg, perms.canManageMoney) }
    },
  }),

  'events.moveRegistration': command({
    summary: 'Switch a confirmed sign-up to another option: cancels it with the chosen refund and signs the player up again at the full price, all or nothing. Repeating it returns the same result.',
    access: 'user',
    mutates: true,
    assistant: false,
    input: z.object({ registrationId: z.string(), toOptionId: z.string(), refund: z.enum(['full', 'policy', 'none']).optional() }),
    run: async ({ actor, db }, { registrationId, toOptionId, refund }) => {
      const reg = await requireRegistration(db, registrationId)
      const { event, perms } = await requirePerms(db, actor, reg.eventId, 'canMove')
      return withEffects(db, async (t) => {
        const moved = await moveRegistration(t, registrationId, toOptionId, perms.canManageMoney, actor.userId, refund)
        const rows = await listRegistrations(t, event, { canManageMoney: perms.canManageMoney, canMove: perms.canMove, canWithdraw: perms.canWithdraw, canAttendance: perms.canAttendance, canRunDraw: perms.canRunDraw })
        return { result: { registration: rows.find((r) => r.registrationId === moved.registrationId)!, refundedCents: moved.refundedCents, summary: moved.summary }, effects: moved.effects }
      })
    },
  }),

  'events.withdraw': command({
    summary: 'Withdraw a match entry without a refund (hosts). The family is told; refunds stay with the organizer.',
    access: 'user',
    mutates: true,
    assistant: false,
    input: z.object({ registrationId: z.string(), reason: optionalText(300) }),
    run: async ({ actor, db }, { registrationId, reason }) => {
      const reg = await requireRegistration(db, registrationId)
      const { event, perms } = await requirePerms(db, actor, reg.eventId, 'canWithdraw')
      await tx((t) => withdrawRegistration(t, registrationId, actor.userId, reason))
      return (await listRegistrations(db, event, { canManageMoney: perms.canManageMoney, canMove: perms.canMove, canWithdraw: perms.canWithdraw, canAttendance: perms.canAttendance, canRunDraw: perms.canRunDraw })).find((r) => r.registrationId === registrationId)!
    },
  }),

  'events.removeRegistration': command({
    summary: 'Remove a sign-up (organizer only), refunding in full, by the refund rule, or not at all.',
    access: 'user',
    mutates: true,
    assistant: false,
    input: z.object({ registrationId: z.string(), refund: z.enum(['full', 'policy', 'none']) }),
    run: async ({ actor, db }, { registrationId, refund }) => {
      const reg = await requireRegistration(db, registrationId)
      await requirePerms(db, actor, reg.eventId, 'canManageMoney')
      return withEffects(db, async (t) => {
        const done = await removeRegistration(t, registrationId, refund, actor.userId)
        return { result: { registration: await registrationView(t, registrationId), refundedCents: done.refundedCents }, effects: done.effects }
      })
    },
  }),

  'events.markPaid': command({
    summary: 'Record that a sign-up was paid outside the app (organizer only).',
    access: 'user',
    mutates: true,
    input: z.object({ registrationId: z.string() }),
    run: async ({ actor, db }, { registrationId }) => {
      const reg = await requireRegistration(db, registrationId)
      await requirePerms(db, actor, reg.eventId, 'canManageMoney')
      await tx((t) => settleOutside(t, registrationId, 'paid'))
      return registrationView(db, registrationId)
    },
  }),

  'events.markSent': command({
    summary: 'Tell the organizer you sent what you owe by Venmo or Zelle. Pauses automatic payment reminders until they mark it paid or say it hasn’t arrived.',
    access: 'user',
    mutates: true,
    input: z.object({ registrationId: z.string(), token: z.string().max(64).nullish(), method: z.enum(SENT_METHODS) }),
    run: async ({ actor, db }, { registrationId, token, method }) => {
      if (await registrationAccess(db, actor, registrationId, token) !== 'owner') throw fail.forbidden('Only the family can say it was paid.', { reason: 'not_allowed' })
      await tx((t) => markRegistrationSent(t, registrationId, method))
      const reg = await requireRegistration(db, registrationId)
      return registrationDetail(db, actor, registrationId, token, (await getEventRow(db, reg.eventId))!)
    },
  }),

  'events.notReceived': command({
    summary: 'Tell a family their Venmo or Zelle payment hasn’t arrived yet (organizers who handle money). Payment reminders start again.',
    access: 'user',
    mutates: true,
    input: z.object({ registrationId: z.string() }),
    run: async ({ actor, db }, { registrationId }) => {
      const reg = await requireRegistration(db, registrationId)
      await requirePerms(db, actor, reg.eventId, 'canManageMoney')
      await tx((t) => registrationNotReceived(t, registrationId))
      return registrationView(db, registrationId)
    },
  }),

  'events.refundSent': command({
    summary: 'Mark the money you were told to give back directly (Venmo, Zelle or cash) as sent (organizers who handle money). The family is told; repeating it does nothing.',
    access: 'user',
    mutates: true,
    input: z.object({ registrationId: z.string() }),
    run: async ({ actor, db }, { registrationId }) => {
      const reg = await requireRegistration(db, registrationId)
      await requirePerms(db, actor, reg.eventId, 'canManageMoney')
      const sent = await tx((t) => registrationRefundSent(t, registrationId, actor.userId))
      return { sent }
    },
  }),

  'events.waive': command({
    summary: 'Waive what a sign-up still owes (organizer only).',
    access: 'user',
    mutates: true,
    input: z.object({ registrationId: z.string() }),
    run: async ({ actor, db }, { registrationId }) => {
      const reg = await requireRegistration(db, registrationId)
      await requirePerms(db, actor, reg.eventId, 'canManageMoney')
      await tx((t) => settleOutside(t, registrationId, 'waived'))
      return registrationView(db, registrationId)
    },
  }),

  'events.cancelDay': command({
    summary: 'Cancel one event day (organizer only): everyone signed up is told; card payers get that day’s share back, and pay-outside sign-ups owe that much less.',
    access: 'user',
    mutates: true,
    assistant: false,
    input: z.object({ eventId: z.string(), dayId: z.string(), reason: optionalText(300) }),
    run: async ({ actor, db }, { eventId: id, dayId, reason }) => {
      const { event } = await requirePerms(db, actor, id, 'canCancel')
      return withEffects(db, async (t) => {
        const done = await cancelEventDay(t, await requireEventRow(t, event.id, { forUpdate: true }), dayId, reason)
        const summary = `Day cancelled; ${done.notified} told. ${done.refundsLine}`
        return { result: { notified: done.notified, refundedCents: done.refundedCents, owedReducedCents: done.owedReducedCents, directRefunds: done.directRefunds, summary }, effects: done.effects }
      })
    },
  }),

  'events.cancelDayPreview': command({
    summary: 'What cancelling one event day would do, before confirming: who is told, the card refund total and who to refund directly.',
    access: 'user',
    mutates: false,
    input: z.object({ eventId: z.string(), dayId: z.string() }),
    run: async ({ actor, db }, { eventId: id, dayId }) => {
      const { event } = await requirePerms(db, actor, id, 'canCancel')
      return previewCancel((t, row) => cancelEventDay(t, row, dayId, null), event.id)
    },
  }),

  'events.cancel': command({
    summary: 'Cancel the whole event (organizer only): everyone is told and card payments are refunded in full.',
    access: 'user',
    mutates: true,
    assistant: false,
    input: z.object({ eventId: z.string(), reason: optionalText(300) }),
    run: async ({ actor, db }, { eventId: id, reason }) => {
      await requirePerms(db, actor, id, 'canCancel')
      return withEffects(db, async (t) => {
        const done = await cancelWholeEvent(t, await requireEventRow(t, id, { forUpdate: true }), reason)
        const summary = `Event cancelled; ${done.notified} told. ${done.refundsLine}`
        return { result: { notified: done.notified, refundedCents: done.refundedCents, directRefunds: done.directRefunds, summary }, effects: done.effects }
      })
    },
  }),

  'events.cancelPreview': command({
    summary: 'What cancelling the whole event would do, before confirming: who is told, the card refund total and who to refund directly.',
    access: 'user',
    mutates: false,
    input: z.object({ eventId: z.string() }),
    run: async ({ actor, db }, { eventId: id }) => {
      const { event } = await requirePerms(db, actor, id, 'canCancel')
      return previewCancel((t, row) => cancelWholeEvent(t, row, null), event.id)
    },
  }),

}

