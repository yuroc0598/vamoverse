import { optionDaysText, REGISTRATION_STATUS_LABELS } from '@/lib/events-format'
import { requireCanTakeBookings } from '../providers/setup'
import { requireNotBlocked, providerUserId, requirePairBookable, providerDisplayName } from '../clients/blocks'
import { phoneInviteAllowed } from '../discovery/players'
import { reportV3Enabled } from '../app/commands'
import { cancelOpenCheckouts, closeCheckouts, expireCheckouts } from '../payments/core'
import { z } from 'zod'
import { PAY_METHODS, SENT_METHODS } from '@/lib/pay-methods'
import { getPayHow } from '../payments/payhow'
import { payerStatuses } from '../payments/order-status'
import { command } from '../../commands/define'
import { appUrl } from '../../config'
import { dryRun, maybeOne, tx, type Db } from '../../db'
import { movingIn } from '../bookings/waitlist-preview'
import { postCampDayPlan } from './day-plan'
import { fail } from '../../errors'
import { newId } from '../../ids'
import { optionalText, personName } from '../../schemas'
import type { Effects } from '../bookings/engine'
import { runEffects } from '../payments/settlement'
import { defaultCampWeek, timeZoneText, todayIn } from '@/lib/time'
import { BOOKING_COPY, ERROR_REASONS, MARK_PAID_COPY, MINE_COPY, PAID_FIX_COPY, PAY_METHOD_LABELS   } from '@/lib/format'
import { UNDO_MINUTES } from '../payments/receipts'
import { listCourts } from '../providers/courts'
import { requireProvider } from '../providers/profile'
import { createThreadRowsInTx, settleAliases } from '../messaging/messages'
import type { Actor } from '../users/accounts'
import { normalizePhone } from '../users/accounts'
import { textInvite } from '../schedule/phone-invites'
import { listFamily } from '../users/players'
import {
  audienceBlocker, createBlocker, createEvent, eventInput, eventUpdateInput, MAX_DIVISION_CAPACITY, MAX_EVENT_CAPACITY, MAX_OPTIONS,
  getEventRow, refuseUnfinishedPricing, requireEventRow, updateEvent, type EventRow,
} from './events'
import { registrationBalanceUrl, registrationCheckoutUrl, registrationOrderBalanceUrl, registrationOrderCheckoutUrl } from './checkout'
import { campQuote, campQuoteInput } from './quote'
import { MAX_ORDER_PLAYERS, orderSummary } from '../payments/orders'
import { registrationPath } from './links'
import {
  admitRegistration, cancelEventDay, cancelInvite, cancelRegistration, cancelSignupDay, cancelWholeEvent, getRegistration, holdEventPhoneInvite, inviteToOption, moveRegistration, playerForVerifiedPhone, promoteEventWaitlist, moveTargets, register, registerOrder, registrationView, removeRegistration, remindInvite,
  requireRegistration, settleOutside, unsettleOutside, changeRegistrationPaidMethod, markRegistrationNotPaid, withdrawRegistration, type DirectRefund, type SignupDayCancelOutcome, deliverWaitingEvents,
} from './registrations'
import { attendanceFor, listRegistrations, markAttendance, myRegistrations, registrationAccess, registrationDetail, registrationsCsv, remindRegistration, rosterSpots } from './signups'
import { markRegistrationSent, registrationRefundSent } from './sent'
import { allowHost, denyHost, inviteHost, leaveEvent, removeHost, respondHost } from './hosts'
import { eventSchedule, findEvents, hostingEvents, range } from './lists'
import { businessNow, fixtureBusinessNow } from '../../business-clock'
import { nextMatchFor, publicName, requireDivision } from './draws'
import { eventDetail, eventPublic, hostAccess, listDays, listOptions, permissionsFor, signupCount, toEventCard, type EventPermissions, type HostAccess } from './views'

type Need = 'creator' | 'host' | 'invitee'

export async function requireRole(db: Db, actor: Actor, eventId: string, need: Need, can?: keyof EventPermissions): Promise<{ event: EventRow; access: HostAccess }> {
  const event = await requireEventRow(db, eventId)
  const access = await hostAccess(db, eventId, actor.userId)
  if (!access || (need !== 'invitee' && access.status !== 'accepted')) throw fail.notFound('Event')
  if (need === 'creator' && access.role !== 'creator') throw fail.forbidden(ERROR_REASONS.creatorNamed.replace('{name}', event.creatorName), { reason: 'creator_only' })
  if (can) {
    const perms = permissionsFor(access, event, (await signupCount(db, eventId)).any)
    if (!perms[can]) throw fail.forbidden('That isn’t possible right now.', { reason: 'not_allowed' })
  }
  return { event, access }
}

const detail = (db: Db, eventId: string, access: HostAccess) => eventDetail(db, eventId, access, appUrl())

export async function requirePerms(db: Db, actor: Actor, id: string, can: keyof EventPermissions): Promise<{ event: EventRow; access: HostAccess; perms: EventPermissions }> {
  const event = await requireEventRow(db, id)
  const access = await hostAccess(db, id, actor.userId)
  if (!access || access.status !== 'accepted') throw fail.notFound('Event')
  const perms = permissionsFor(access, event, (await signupCount(db, id)).any)
  if (!perms[can]) {
    const creatorOnly = ['canEditEvent', 'canEditWaiver', 'canPublish', 'canCancel', 'canDelete', 'canManageHosts', 'canManageMoney'].includes(can)
    throw fail.forbidden(creatorOnly && access.role !== 'creator' ? ERROR_REASONS.creatorNamed.replace('{name}', event.creatorName) : 'That isn’t possible right now.', { reason: creatorOnly && access.role !== 'creator' ? 'creator_only' : 'not_allowed' })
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

class PreviewRollback<T = CancelOutcome> extends Error {
  constructor(readonly outcome: T) { super('preview') }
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

async function applyEventUpdate(t: Db, input: z.output<typeof eventUpdateInput>): Promise<number> {
  const count = await updateEvent(t, await requireEventRow(t, input.eventId, { forUpdate: true }), input)
  await promoteEventWaitlist(t, await requireEventRow(t, input.eventId))
  return count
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
        timezoneText: timeZoneText(provider?.timezone ?? 'America/Los_Angeles'),
        camp: { ...defaultCampWeek(todayIn(provider?.timezone ?? 'America/Los_Angeles')), weekdays: [1, 2, 3, 4, 5], startTime: '09:00', endTime: '12:00' },
        courts: provider ? (await listCourts(db, provider.id, { activeOnly: true })).map((c) => ({ id: c.id, name: c.name, address: c.address })) : [],
        defaultCourtId: provider ? (await maybeOne<{ id: string }>(db,
          `SELECT c.id FROM courts c LEFT JOIN offerings o ON o.court_id = c.id AND o.status = 'active'
           WHERE c.provider_id = $1 GROUP BY c.id, c.created_at ORDER BY count(o.id) DESC, c.created_at LIMIT 1`, [provider.id]))?.id ?? null : null,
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
      const notified = await tx((t) => applyEventUpdate(t, input))
      return { ...(await detail(db, input.eventId, access)), notified }
    },
  }),

  'events.updatePreview': command({
    summary: 'Before saving an event change, see who on the waitlist would get a spot (for a confirm step).',
    access: 'user',
    mutates: false,
    assistant: false,
    input: eventUpdateInput,
    run: async ({ actor, db }, input) => {
      await requireRole(db, actor, input.eventId, 'creator', 'canEditEvent')
      return dryRun(async (t) => {
        const before = await t.query<{ id: string; name: string }>(`SELECT id, player_name AS name FROM event_registrations WHERE event_id = $1 AND status = 'waitlisted' ORDER BY waitlisted_at, created_at, id`, [input.eventId])
        await applyEventUpdate(t, input)
        return movingIn(t, 'event_registrations', before)
      })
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
      refuseUnfinishedPricing((await requireEventRow(db, id)))
      const future = await maybeOne(db, `SELECT 1 FROM event_days WHERE event_id = $1 AND status = 'scheduled' AND starts_at > $2::timestamptz`, [id, businessNow()])
      if (!future) throw fail.badRequest('Add a day in the future before publishing.', { reason: 'schedule_empty' })
      const threadId = await tx(async (t) => {
        const flipped = await t.query<{ title: string; audience: string; providerId: string }>(
          `UPDATE events SET status = 'published', published_at = now(), updated_at = now() WHERE id = $1 AND status = 'draft' RETURNING title, audience, creator_provider_id AS "providerId"`, [id])
        if (!flipped.length) return null
        // Attach-on-publish flush: phone invites held while the camp was a
        // draft never delivered at join time. Deliver now through the same
        // neutral claim logic (blocked pairs/providers get 0 rows, silently;
        // re-publish is a no-op since the flip only fires once).
        const waiting = await t.query<{ inviteId: string; userId: string }>(
          `SELECT DISTINCT w.invite_id AS "inviteId", u.id AS "userId" FROM event_phone_invites w
           JOIN client_invites i ON i.id = w.invite_id
           JOIN users u ON u.phone = i.phone AND u.phone_verified_at IS NOT NULL
           WHERE w.event_id = $1 AND w.delivered_at IS NULL`, [id])
        for (const wrow of waiting) {
          await deliverWaitingEvents(t, flipped[0].providerId, wrow.userId, [wrow.inviteId])
        }
        return createThreadRowsInTx(t, { kind: 'event', providerId: flipped[0].providerId, title: flipped[0].title, audience: flipped[0].audience, column: 'event_id', value: id })
      })
      if (threadId) await settleAliases(threadId)
      return detail(db, id, access)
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
    summary: 'Invite a co-host by name, @username, or mobile number (creator only). If they have no account yet, the invite waits for them.',
    access: 'user',
    mutates: true,
    assistant: false,
    input: z.object({ eventId: z.string(), email: z.email().nullish(), phone: z.string().trim().max(32).nullish(), userId: z.string().nullish() })
      .refine((v) => [v.email, v.phone, v.userId].filter(Boolean).length === 1, 'Choose a co-host by name, @username, or phone'),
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
      const status = await respondHost(db, event, actor.userId, accept)
      if (status === 'declined') return { declined: true as const }
      return detail(db, id, { role: 'cohost', status })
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

  'events.allowHost': command({
    summary: 'Allow a waiting co-host: grants access after they accepted your invite (creator only).',
    access: 'user',
    mutates: true,
    assistant: false,
    input: z.object({ eventId: z.string(), hostId: z.string() }),
    run: async ({ actor, db }, { eventId: id, hostId }) => {
      const { event } = await requireRole(db, actor, id, 'creator', 'canManageHosts')
      await allowHost(db, event, hostId)
      return detail(db, id, { role: 'cohost', status: 'accepted' })
    },
  }),

  'events.denyHost': command({
    summary: 'Deny a waiting co-host: revokes their invite without granting anything (creator only).',
    access: 'user',
    mutates: true,
    assistant: false,
    input: z.object({ eventId: z.string(), hostId: z.string() }),
    run: async ({ actor, db }, { eventId: id, hostId }) => {
      const { event } = await requireRole(db, actor, id, 'creator', 'canManageHosts')
      await denyHost(db, event, hostId)
      return { declined: true as const }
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
    summary: 'Camps and tournaments you host (upcoming, past or drafts), and invitations to co-host. Give kind (camp or match) to list only one kind.',
    access: 'user',
    mutates: false,
    input: z.object({ scope: z.enum(['upcoming', 'past', 'drafts']).default('upcoming'), kind: z.enum(['camp', 'match']).nullish() }),
    run: ({ actor, db }, { scope, kind }) => hostingEvents(db, actor, scope, kind ?? null, fixtureBusinessNow()),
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
    run: async ({ actor, db }, { eventId: id, partner }) => ({
      ...(await eventPublic(db, id, actor, listFamily)), partnerInvite: await partnerInvite(db, id, partner), signedOutNote: actor ? null : BOOKING_COPY.signedOutNote,
    }),
  }),

  'find.events': command({
    summary: 'Find camps and matches open for sign-up (spots or a waitlist), soonest first, optionally by kind, area or keyword.',
    access: 'public',
    mutates: false,
    input: z.object({ kind: z.enum(['camp', 'match']).optional(), area: z.string().trim().max(80).optional(), query: z.string().trim().max(80).optional() }),
    run: ({ db }, input) => findEvents(db, input),
  }),

  'events.quote': command({
    summary: 'A camp option with its pay options, the suggested method and the organizer’s pay details, for the shared Pay sheet: same shape as packages.quote.',
    access: 'user',
    mutates: false,
    assistant: false,
    input: campQuoteInput,
    run: ({ actor, db }, input) => campQuote(db, actor, input),
  }),

  'events.register': command({
    summary: 'Sign up yourself and/or juniors you manage for an event: photo consent and the waiver (if any) once for everyone; `entries` lists each player and their option (or division). Several players sign up together: one sign-up, one payment for the total (one card fee), one “I’ve sent it”; if any of them can’t, nobody is signed up. For doubles, sign up one player at a time with a partner’s invite code or “looking for a partner”. `method` is one of the option’s payOptions. `requestId` makes retries safe. Card returns a checkout link; Venmo, Zelle and cash sign up right away and are paid to the organizer; a single full option joins the waitlist.',
    access: 'user',
    mutates: true,
    input: z.object({
      eventId: z.string(),
      entries: z.array(z.object({
        playerId: z.string(), optionId: z.string(), partnerCode: z.string().min(1).max(32).nullish(), lookingForPartner: z.boolean().nullish(),
      })).min(1).max(MAX_ORDER_PLAYERS).optional(),
      optionId: z.string().optional(), playerId: z.string().optional(), photoConsent: z.boolean(),
      waiver: z.object({ waiverId: z.string(), signatureName: personName, agree: z.literal(true, { error: 'Agree to the waiver to sign up' }) }).nullish(),
      partner: z.union([z.object({ inviteCode: z.string().min(1).max(32) }), z.object({ lookingForPartner: z.literal(true) })]).nullish(),
      method: z.enum(PAY_METHODS).nullish(),
      requestId: z.string().min(8).max(64).optional(),
    }),
    run: async ({ actor, db, ip }, input) => {
      const entries = input.entries ?? (input.optionId && input.playerId ? [{ playerId: input.playerId, optionId: input.optionId, partnerCode: null, lookingForPartner: null }] : [])
      if (!entries.length) throw fail.badRequest('Pick who’s playing.', { reason: 'players_required', field: 'entries' })
      const creatorProviderId = (await requireEventRow(db, input.eventId)).creatorProviderId
      // Build 74 (2): pair refusal runs ungated so blocked families get the
      // identical 403 + "You can't book {coach}." on both flag states (the
      // kill switch must fail closed, never open registration to blocked pairs).
      await requirePairBookable(db, actor.userId, await providerUserId(db, creatorProviderId), await providerDisplayName(db, creatorProviderId))
      await requireNotBlocked(db, creatorProviderId, actor.userId)
      await requireCanTakeBookings(db, creatorProviderId)
      if (new Set(entries.map((e) => e.playerId)).size !== entries.length) throw fail.badRequest('Each player can only be picked once.', { reason: 'players_repeated', field: 'entries' })
      if (entries.length > 1) {
        if (entries.some((e) => e.partnerCode || e.lookingForPartner) || input.partner) throw fail.badRequest('Sign up doubles players one at a time.', { reason: 'partner_invalid' })
        const placed = await tx((t) => registerOrder(t, actor, { ...input, entries, requestId: input.requestId ?? newId('ord') }, ip))
        const registrations = await Promise.all(placed.registrationIds.map((id) => registrationView(db, id)))
        const checkoutUrl = placed.paymentIds.length ? await registrationOrderCheckoutUrl(db, placed.orderId) : null
        const order = await orderSummary(db, placed.orderId)
        return {
          order, registration: registrations[0], registrations, checkoutUrl, manageUrl: registrationPath(placed.registrationIds[0]),
          message: checkoutUrl ? 'Complete payment to confirm the spots.' : `${order?.playersText ?? ''} are signed up.`,
        }
      }
      const [entry] = entries
      const partner = input.partner ?? (entry.partnerCode ? { inviteCode: entry.partnerCode } : entry.lookingForPartner ? { lookingForPartner: true as const } : null)
      const placed = await tx((t) => register(t, actor, { ...input, optionId: entry.optionId, playerId: entry.playerId, partner }, ip))
      const registration = await registrationView(db, placed.registrationId)
      const checkoutUrl = placed.paymentId ? await registrationCheckoutUrl(db, placed.registrationId) : null
      return { order: null, registration, registrations: [registration], message: placed.message, checkoutUrl, manageUrl: registrationPath(placed.registrationId) }
    },
  }),

  'events.mine': command({
    summary: 'Your sign-ups for camps and matches (and your juniors’), upcoming or past, with the next match once a draw is published. Each row carries orderStatus: your own payer-side status, the same value events.registration returns for that sign-up (null does not mean nothing is owed; see events.registration).',
    access: 'user',
    mutates: false,
    input: z.object({ scope: z.enum(['upcoming', 'past']).default('upcoming') }),
    run: async ({ actor, db }, { scope }) => {
      const rows = await myRegistrations(db, actor, scope)
      const payerStatus = await payerStatuses(db, actor.userId, { registrationIds: rows.map((r) => r.id) })
      const out = []
      for (const r of rows) {
        const event = (await getEventRow(db, r.eventId))!
        const reg = (await getRegistration(db, r.id))!
        const nextMatch = event.kind === 'match' && r.status === 'confirmed' ? await nextMatchFor(db, r.id, await requireDivision(db, r.optionId).catch(() => null)) : null
        const days = (await listDays(db, r.eventId)).filter((d) => reg.dayIds.includes(d.id))
        const live = days.filter((d) => d.status === 'scheduled').map((d) => d.date)
        const statusText = r.status === 'confirmed' ? MINE_COPY.signedUp : REGISTRATION_STATUS_LABELS[r.status] ?? r.status
        out.push({ ...r, event: await toEventCard(db, event), days, nextMatch, groupLine: [r.optionLabel, live.length ? optionDaysText(live, r.optionLabel) : null].filter(Boolean).join(' · '), statusText, orderStatus: payerStatus({ kind: 'registration', id: r.id }) })
      }
      return out
    },
  }),

  'events.registration': command({
    summary: 'One sign-up: the event, the days it covers, payment, what cancelling would cost. orderStatus is the status of a pending payment for the eligible payer (the booker or the player’s guardian) or the provider, or null. It carries ref (the order id when scope is order, otherwise the booking or registration id), scope (order, booking or registration), side (pay for the payer, receive for the provider), state (due, sent or failed), held (true while a card checkout is still held; the state is then due), method, amountCents, person and label. For scope order the amount is the whole order; for scope booking or registration it is that one booking or registration, which is also how a fully pay-later order (card after the lesson) is reported, one status per booking. null does not mean nothing is owed: it is also null when the order is paid, mixed or partly settled or partly claimed, for the provider of a booking before its pay window opens (a registration’s provider has no such wait), and for anyone who is not that booker, guardian or provider, such as a co-host. Use the existing payment fields for those. It never decides what can be done: Pay, I paid, held and every other action are still gated by the existing payment fields.',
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
      const orderId = (await maybeOne<{ orderId: string | null }>(db, `SELECT order_id AS "orderId" FROM event_registrations WHERE id = $1`, [registrationId]))?.orderId
      return { checkoutUrl: orderId ? await registrationOrderCheckoutUrl(db, orderId) : await registrationCheckoutUrl(db, registrationId) }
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
      const orderId = (await maybeOne<{ orderId: string | null }>(db, `SELECT order_id AS "orderId" FROM event_registrations WHERE id = $1 AND sent_at IS NULL`, [registrationId]))?.orderId
      if (orderId) {
        const owing = await db.query(`SELECT 1 FROM event_registrations WHERE order_id = $1 AND status = 'confirmed' AND payment_status IN ('due','failed') AND sent_at IS NULL`, [orderId])
        if (owing.length > 1) return { checkoutUrl: await registrationOrderBalanceUrl(db, orderId) }
      }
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

  'events.cancelSignupDayPreview': command({
    summary: 'What cancelling one camp day of a sign-up would do, before confirming: the day’s share, the rule and the refund line.',
    access: 'user',
    mutates: false,
    input: z.object({ registrationId: z.string(), dayId: z.string(), token: z.string().max(64).nullish() }),
    run: async ({ actor, db }, { registrationId, dayId, token }) => {
      if (await registrationAccess(db, actor, registrationId, token) !== 'owner') throw fail.forbidden('Only the family can cancel; the organizer removes sign-ups.', { reason: 'not_allowed' })
      try {
        await tx(async (t) => { throw new PreviewRollback(await cancelSignupDay(t, registrationId, dayId)) })
      } catch (e) {
        if (!(e instanceof PreviewRollback)) throw e
        const o: SignupDayCancelOutcome = e.outcome as unknown as SignupDayCancelOutcome
        return { dayId: o.dayId, dayLabel: o.dayLabel, shareCents: o.shareCents, feeKeptCents: o.feeKeptCents, refundedCents: o.refundedCents, priceAfterCents: o.priceAfterCents, remainingDays: o.remainingDays, wholeCancelled: o.wholeCancelled, rule: o.rule, refundLine: o.refundLine, summary: o.summary }
      }
      throw fail.conflict('Could not preview.')
    },
  }),

  'events.cancelSignupDay': command({
    summary: 'Cancel one camp day of a sign-up: that day’s share back per the refund rule, the rest of the days stay; cancelling the last remaining day cancels the whole sign-up.',
    access: 'user',
    mutates: true,
    input: z.object({ registrationId: z.string(), dayId: z.string(), token: z.string().max(64).nullish() }),
    run: async ({ actor, db }, { registrationId, dayId, token }) => {
      if (await registrationAccess(db, actor, registrationId, token) !== 'owner') throw fail.forbidden('Only the family can cancel; the organizer removes sign-ups.', { reason: 'not_allowed' })
      return withEffects(db, async (t) => {
        const done = await cancelSignupDay(t, registrationId, dayId)
        return { result: { registration: await registrationView(t, registrationId), dayId: done.dayId, dayLabel: done.dayLabel, shareCents: done.shareCents, feeKeptCents: done.feeKeptCents, refundedCents: done.refundedCents, priceAfterCents: done.priceAfterCents, remainingDays: done.remainingDays, wholeCancelled: done.wholeCancelled, rule: done.rule, refundLine: done.refundLine, summary: done.summary }, effects: done.effects }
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

  'events.rosterSummary': command({
    summary: 'Spots summary for the roster header (hosts): taken includes invites, waitlist is separate.',
    access: 'user',
    mutates: false,
    input: z.object({ eventId: z.string(), optionId: z.string().optional() }),
    run: async ({ actor, db }, { eventId: id, optionId }) => {
      await requirePerms(db, actor, id, 'canViewSignups')
      return rosterSpots(db, id, optionId)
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
        return { result: { registration: rows.find((r) => r.registrationId === moved.registrationId)!, refundedCents: moved.refundedCents, summary: moved.summary, message: moved.summary }, effects: moved.effects }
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
      const pages = await tx(async (t) => {
        const pages = await cancelOpenCheckouts(t, { registrationId })
        await withdrawRegistration(t, registrationId, actor.userId, reason)
        return pages
      })
      await expireCheckouts(pages)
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
        return { result: { registration: await registrationView(t, registrationId), refundedCents: done.refundedCents, message: done.message }, effects: done.effects }
      })
    },
  }),

  'events.admit': command({
    summary: 'Admit a player from the waitlist into a full camp group or division (organizer only): adds one place and gives it to them, the same way as when a spot opens.',
    access: 'user',
    mutates: true,
    input: z.object({ registrationId: z.string() }),
    run: async ({ actor, db }, { registrationId }) => {
      const reg = await requireRegistration(db, registrationId)
      await requirePerms(db, actor, reg.eventId, 'canEditEvent')
      if (reportV3Enabled()) await requirePairBookable(db, actor.userId, reg.bookedByUserId, reg.playerName)
      return tx((t) => admitRegistration(t, registrationId))
    },
  }),

  'events.markPaid': command({
    summary: 'Record that a sign-up was paid outside the app (organizer only).',
    access: 'user',
    mutates: true,
    input: z.object({ registrationId: z.string(), method: z.enum(['cash', 'venmo', 'zelle']).nullish() }),
    run: async ({ actor, db }, { registrationId, method }) => {
      const reg = await requireRegistration(db, registrationId)
      await requirePerms(db, actor, reg.eventId, 'canManageMoney')
      const pages = await tx(async (t) => {
        const pages = await cancelOpenCheckouts(t, { registrationId })
        await settleOutside(t, registrationId, 'paid', method ?? null)
        return pages
      })
      await expireCheckouts(pages)
      await closeCheckouts(db, { registrationId })
      return { ...(await registrationView(db, registrationId)), message: MARK_PAID_COPY.done, undoLabel: MARK_PAID_COPY.undo, undoUntil: new Date(Date.now() + UNDO_MINUTES * 60_000) }
    },
  }),

  'events.unmarkPaid': command({
    summary: 'Undo Mark paid on a sign-up within 10 minutes, if nothing else happened to that money since (organizer only).',
    access: 'user',
    mutates: true,
    input: z.object({ registrationId: z.string() }),
    run: async ({ actor, db }, { registrationId }) => {
      const reg = await requireRegistration(db, registrationId)
      await requirePerms(db, actor, reg.eventId, 'canManageMoney')
      await tx((t) => unsettleOutside(t, registrationId))
      return { ...(await registrationView(db, registrationId)), message: MARK_PAID_COPY.undone }
    },
  }),

  'events.changePaid': command({
    summary: 'Fix how a sign-up was paid outside the app (any time after Mark paid; organizer only). Refused once money was sent back.',
    access: 'user',
    mutates: true,
    input: z.object({ registrationId: z.string(), method: z.enum(['cash', 'venmo', 'zelle']) }),
    run: async ({ actor, db }, { registrationId, method }) => {
      const reg = await requireRegistration(db, registrationId)
      await requirePerms(db, actor, reg.eventId, 'canManageMoney')
      await tx((t) => changeRegistrationPaidMethod(t, registrationId, method))
      return { ...(await registrationView(db, registrationId)), message: PAID_FIX_COPY.changed.replace('{method}', PAY_METHOD_LABELS[method]) }
    },
  }),

  'events.markNotPaid': command({
    summary: 'Put a sign-up you marked paid back to not paid (any time; organizer only). Refused once money was sent back.',
    access: 'user',
    mutates: true,
    input: z.object({ registrationId: z.string() }),
    run: async ({ actor, db }, { registrationId }) => {
      const reg = await requireRegistration(db, registrationId)
      await requirePerms(db, actor, reg.eventId, 'canManageMoney')
      await tx((t) => markRegistrationNotPaid(t, registrationId))
      return { ...(await registrationView(db, registrationId)), message: PAID_FIX_COPY.markedNotPaid }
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
      await closeCheckouts(db, { registrationId })
      const reg = await requireRegistration(db, registrationId)
      return registrationDetail(db, actor, registrationId, token, (await getEventRow(db, reg.eventId))!)
    },
  }),

  'events.refundSent': command({
    summary: 'Mark a direct refund on a sign-up as sent (organizers who handle money). Optional refundId limits the action to that refund; without it, marks all unsent refunds on the sign-up. The payer is told; repeating it does nothing.',
    access: 'user',
    mutates: true,
    input: z.object({ registrationId: z.string(), refundId: z.string().min(1).max(100).optional() }),
    run: async ({ actor, db }, { registrationId, refundId }) => {
      const reg = await requireRegistration(db, registrationId)
      await requirePerms(db, actor, reg.eventId, 'canManageMoney')
      const sent = await tx((t) => registrationRefundSent(t, registrationId, actor.userId, refundId))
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

  'events.remindRegistration': command({
    summary: 'Remind an unpaid signer to pay (organizer only): records a manual payment reminder and notifies the payer.',
    access: 'user',
    mutates: true,
    input: z.object({ registrationId: z.string() }),
    run: async ({ actor, db }, { registrationId }) => {
      const reg = await requireRegistration(db, registrationId)
      await requirePerms(db, actor, reg.eventId, 'canManageMoney')
      const event = await getEventRow(db, reg.eventId)
      const providerId = actor.providerId
      if (!event || !providerId || event.creatorProviderId !== providerId) throw fail.forbidden('Only the camp organizer can remind.', { reason: 'not_organizer' })
      return tx((t) => remindRegistration(t, providerId, registrationId, actor.userId))
    },
  }),

  'events.remindInvite': command({
    summary: 'Remind a pending camp invite (organizer only): re-notifies the family. Rate-limited like payment reminders.',
    access: 'provider',
    mutates: true,
    assistant: false,
    input: z.object({ registrationId: z.string() }),
    run: async ({ actor, db }, input) => tx((t) => remindInvite(t, actor, input.registrationId)),
  }),

  'events.cancelInvite': command({
    summary: 'Cancel a pending camp invite (organizer only): withdraws it and tells the family the invite is off.',
    access: 'provider',
    mutates: true,
    assistant: false,
    input: z.object({ registrationId: z.string().optional(), inviteId: z.string().optional() })
      .refine((v) => Boolean(v.registrationId) !== Boolean(v.inviteId), 'Send registrationId or inviteId.'),
    run: async ({ actor, db }, input) => tx((t) => cancelInvite(t, actor, input)),
  }),

  'events.inviteByPhone': command({
    summary: 'Text a camp-option invite to a phone number (organizer only): a verified player on that number joins as an invited registration, otherwise they get a join text and convert on join. No seat is held until they join.',
    access: 'provider',
    mutates: true,
    assistant: false,
    input: z.object({ eventId: z.string(), optionId: z.string(), phone: z.string().min(7).max(20), name: optionalText(80) }),
    run: async ({ actor, db }, input) => {
      const phone = normalizePhone(input.phone)
      if (!phone) throw fail.badRequest('Enter a valid phone number.', { reason: 'invalid_phone' })
      const event = await requireEventRow(db, input.eventId)
      if (event.kind !== 'camp') throw fail.forbidden('Invites are for camps.', { reason: 'event_not_camp' })
      if (event.creatorProviderId !== actor.providerId) throw fail.forbidden('Only the camp organizer can invite.', { reason: 'not_organizer' })
      const option = (await listOptions(db, event)).find((o) => o.id === input.optionId)
      if (!option) throw fail.notFound('Option')
      const player = await playerForVerifiedPhone(db, phone, event.audience === 'juniors')
      if (player) {
        try {
          const [target] = await db.query<{ id: string }>(
            `SELECT id FROM users WHERE phone = $1 AND phone_verified_at IS NOT NULL`, [phone])
          // Privacy: hidden numbers get the uniform shape with nothing sent (no oracle).
          if (target && !(await phoneInviteAllowed(db, actor.userId, actor.providerId, target.id))) {
            return { ok: true as const, registrationId: null as string | null, inviteId: null as string | null }
          }
          const direct = await tx((t) => inviteToOption(t, actor, { eventId: event.id, optionId: option.id, playerId: player.id }))
          return { ok: true as const, registrationId: direct.registrationId, inviteId: null as string | null }
        } catch (e) {
          if ((e as { details?: { reason?: string } })?.details?.reason !== 'not_connected') throw e
        }
      }
      const name = input.name?.trim() || phone
      const held = await tx((t) => holdEventPhoneInvite(t, actor.providerId, event.id, option.id, phone, name))
      await textInvite(db, held.inviteId, null, 'event')
      return { ok: true as const, registrationId: null as string | null, inviteId: held.inviteId }
    },
  }),

  'events.inviteToOption': command({
    summary: 'Invite a player to a camp option: holds a spot as an invited registration that the family signs up through the camp page.',
    access: 'provider',
    mutates: true,
    assistant: false,
    input: z.object({ eventId: z.string(), optionId: z.string(), playerId: z.string() }),
    run: async ({ actor, db }, input) => tx((t) => inviteToOption(t, actor, input)),
  }),

  'events.postDayPlan': command({
    summary: 'Post a camp day’s plan (skills plus an optional note): one update per day, the latest text wins and re-posts edit it in place.',
    access: 'user',
    mutates: true,
    assistant: false,
    input: z.object({ eventId: z.string(), dayId: z.string(), skills: z.array(z.string()).min(1).max(8), note: z.string().trim().max(120).nullish() }),
    run: async ({ actor, db }, { eventId: id, dayId, skills, note }) => {
      const { event } = await requirePerms(db, actor, id, 'canEditEvent')
      return tx((t) => postCampDayPlan(t, event, { eventId: id, dayId, skills, note: note ?? null }))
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

