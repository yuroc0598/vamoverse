import { z } from 'zod'
import { command } from '../../commands/define'
import { tx, type Db } from '../../db'
import { fail } from '../../errors'
import type { Actor } from '../users/accounts'
import { requireEventRow } from './events'
import { clearResult, drawView, generateDraw, publishDraw, recordResult, requireDivision, requireMatch, scheduleMatch, setSeeds } from './draws'
import { pairRegistrations, unpairRegistration } from './pairing'
import { requireRegistration } from './registrations'
import { hostAccess, permissionsFor, signupCount, type EventPermissions } from './views'

async function hostPerms(db: Db, actor: Actor | null, eventId: string) {
  const event = await requireEventRow(db, eventId)
  const access = actor ? await hostAccess(db, eventId, actor.userId) : null
  const perms = permissionsFor(access, event, (await signupCount(db, eventId)).any)
  return { event, isHost: access?.status === 'accepted', perms }
}

async function requireDrawPerm(db: Db, actor: Actor, eventId: string, can: keyof EventPermissions) {
  const p = await hostPerms(db, actor, eventId)
  if (!p.isHost) throw fail.notFound('Event')
  if (!p.perms[can]) throw fail.forbidden('That isn’t possible right now.', { reason: 'not_allowed' })
  return p
}

async function viewDraw(db: Db, actor: Actor | null, eventId: string, optionId: string) {
  const d = await requireDivision(db, optionId)
  if (d.eventId !== eventId) throw fail.notFound('Draw')
  const { isHost, perms, event } = await hostPerms(db, actor, eventId)
  if (event.status === 'draft' && !isHost) throw fail.notFound('Draw')
  const own = actor ? (await db.query<{ id: string }>(
    `SELECT r.id FROM event_registrations r LEFT JOIN players p ON p.id = r.player_id
     WHERE r.option_id = $1 AND (r.booked_by_user_id = $2 OR p.user_id = $2 OR p.guardian_user_id = $2)`, [optionId, actor.userId])).map((r) => r.id) : []
  return drawView(db, d, { isHost, ownRegistrationIds: own, canRunDraw: perms.canRunDraw, canScore: perms.canScore })
}

const optionRef = z.object({ optionId: z.string() })
const score = z.object({ a: z.number().int().min(0).max(7), b: z.number().int().min(0).max(7), tiebreak: z.number().int().min(0).max(99).nullish().transform((v) => v ?? null) })

async function divisionFor(db: Db, actor: Actor, optionId: string, can: keyof EventPermissions) {
  const d = await requireDivision(db, optionId)
  await requireDrawPerm(db, actor, d.eventId, can)
  return d
}

export const drawCommands = {
  'events.pair': command({
    summary: 'Pair two doubles entrants in the same division (hosts).',
    access: 'user', mutates: true, assistant: false,
    input: z.object({ registrationId: z.string(), partnerRegistrationId: z.string() }),
    run: async ({ actor, db }, input) => {
      const reg = await requireRegistration(db, input.registrationId)
      await requireDrawPerm(db, actor, reg.eventId, 'canRunDraw')
      await tx(async (t) => { await requireEventRow(t, reg.eventId, { forUpdate: true }); await pairRegistrations(t, input.registrationId, input.partnerRegistrationId, 'host') })
      return { paired: true as const }
    },
  }),

  'events.unpair': command({
    summary: 'Split a doubles pair before the draw (hosts).',
    access: 'user', mutates: true, assistant: false,
    input: z.object({ registrationId: z.string() }),
    run: async ({ actor, db }, { registrationId }) => {
      const reg = await requireRegistration(db, registrationId)
      await requireDrawPerm(db, actor, reg.eventId, 'canRunDraw')
      await tx(async (t) => { await requireEventRow(t, reg.eventId, { forUpdate: true }); await unpairRegistration(t, registrationId, { notify: true }) })
      return { unpaired: true as const }
    },
  }),

  'draws.generate': command({
    summary: 'Make (or remake) a division’s draft draw: single elimination or round robin, seeded by rating or at random.',
    access: 'user', mutates: true, assistant: false,
    input: optionRef.extend({ format: z.enum(['single_elimination', 'round_robin']), seeding: z.enum(['rating', 'random']) }),
    run: async ({ actor, db }, input) => {
      const d = await divisionFor(db, actor, input.optionId, 'canRunDraw')
      await tx(async (t) => { await requireEventRow(t, d.eventId, { forUpdate: true }); await generateDraw(t, d, input.format, input.seeding) })
      return viewDraw(db, actor, d.eventId, d.id)
    },
  }),

  'draws.setSeeds': command({
    summary: 'Set the seed order by hand (entry keys, best first) and rebuild the draft draw.',
    access: 'user', mutates: true, assistant: false,
    input: optionRef.extend({ order: z.array(z.string()).min(2).max(128) }),
    run: async ({ actor, db }, input) => {
      const d = await divisionFor(db, actor, input.optionId, 'canRunDraw')
      await tx(async (t) => { await requireEventRow(t, d.eventId, { forUpdate: true }); await setSeeds(t, d, input.order) })
      return viewDraw(db, actor, d.eventId, d.id)
    },
  }),

  'draws.publish': command({
    summary: 'Publish a division’s draw: entrants are told and it shows on the event page.',
    access: 'user', mutates: true, assistant: false,
    input: optionRef,
    run: async ({ actor, db }, input) => {
      const d = await divisionFor(db, actor, input.optionId, 'canRunDraw')
      await tx((t) => publishDraw(t, d))
      return viewDraw(db, actor, d.eventId, d.id)
    },
  }),

  'draws.view': command({
    summary: 'A division’s draw: rounds, matches, times, courts, scores and (round robin) standings.',
    access: 'public', mutates: false,
    input: z.object({ eventId: z.string(), optionId: z.string() }),
    run: async ({ actor, db }, input) => viewDraw(db, actor, input.eventId, input.optionId),
  }),

  'matches.schedule': command({
    summary: 'Set or clear a match’s time and court. Players are told when the draw is published.',
    access: 'user', mutates: true, assistant: false,
    input: z.object({
      matchId: z.string(),
      startsAt: z.iso.datetime({ offset: true }).nullable().transform((v) => (v ? new Date(v) : null)),
      courtLabel: z.string().trim().max(40).nullable().transform((v) => v || null),
    }),
    run: async ({ actor, db }, input) => {
      const m = await requireMatch(db, input.matchId)
      const d = await divisionFor(db, actor, m.optionId, 'canScore')
      await tx((t) => scheduleMatch(t, m, d, input.startsAt, input.courtLabel))
      const view = await viewDraw(db, actor, d.eventId, d.id)
      return view.rounds.flatMap((r) => r.matches).find((x) => x.id === m.id)!
    },
  }),

  'matches.result': command({
    summary: 'Enter or correct a result: set scores (with tiebreaks), an optional match tiebreak, the outcome and the winner. Winners move on.',
    access: 'user', mutates: true, assistant: false,
    input: z.object({
      matchId: z.string(),
      outcome: z.enum(['completed', 'retired', 'walkover', 'default']),
      winner: z.enum(['a', 'b']),
      sets: z.array(score).max(5).nullish().transform((v) => v ?? null),
      matchTiebreak: z.object({ a: z.number().int().min(0).max(99), b: z.number().int().min(0).max(99) }).nullish().transform((v) => v ?? null),
    }),
    run: async ({ actor, db }, input) => {
      const m = await requireMatch(db, input.matchId)
      const d = await divisionFor(db, actor, m.optionId, 'canScore')
      await tx(async (t) => recordResult(t, await requireMatch(t, m.id), input, actor.userId))
      return viewDraw(db, actor, d.eventId, d.id)
    },
  }),

  'matches.clearResult': command({
    summary: 'Clear a result (only until the next match has one).',
    access: 'user', mutates: true, assistant: false,
    input: z.object({ matchId: z.string() }),
    run: async ({ actor, db }, input) => {
      const m = await requireMatch(db, input.matchId)
      const d = await divisionFor(db, actor, m.optionId, 'canScore')
      await tx(async (t) => clearResult(t, await requireMatch(t, m.id)))
      return viewDraw(db, actor, d.eventId, d.id)
    },
  }),
}
