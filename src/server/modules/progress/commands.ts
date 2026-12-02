import { z } from 'zod'
import { command } from '../../commands/define'
import { tx } from '../../db'
import { fail } from '../../errors'
import { SKILLS } from '@/lib/format'
import { requireBooking } from '../bookings/engine'
import { bookingAccess } from '../bookings/queries'
import { requireRole } from '../events/commands'
import { getPlayer } from '../users/players'
import { focusView, onClientList, progressFor, refuseMatchPlan, refuseRemoved, setBookingTags, setLevel, setOfferingFocus, setSessionFocus, skillList, writeDayPlan } from './progress'

export const progressCommands = {
  'sessions.setFocus': command({
    summary: 'Set what one of your lessons works on (forehand, serve, footwork…). Overrides the series’ usual focus for that lesson. Not for paid hitting.',
    access: 'provider',
    mutates: true,
    input: z.object({ sessionId: z.string(), skills: skillList }),
    run: ({ actor }, input) => tx((t) => setSessionFocus(t, actor.providerId, actor.userId, input.sessionId, input.skills)),
  }),

  'offerings.setFocus': command({
    summary: 'Set a series’ usual focus. Upcoming and new lessons use it unless you changed that lesson’s focus; past lessons keep what they had. Not for paid hitting.',
    access: 'provider',
    mutates: true,
    input: z.object({ offeringId: z.string(), skills: skillList }),
    run: ({ actor }, input) => tx((t) => setOfferingFocus(t, actor.providerId, actor.userId, input.offeringId, input.skills)),
  }),

  'events.setDayPlan': command({
    summary: 'Set what one camp day works on. Only the camp’s creator can.',
    access: 'user',
    mutates: true,
    input: z.object({ eventId: z.string(), dayId: z.string(), skills: skillList }),
    run: ({ actor }, input) => tx(async (t) => {
      const { event } = await requireRole(t, actor, input.eventId, 'creator')
      refuseMatchPlan(event.kind, [input.dayId])
      const day = await t.query(`SELECT 1 FROM event_days WHERE id = $1 AND event_id = $2`, [input.dayId, event.id])
      if (!day.length) throw fail.notFound('Day')
      await writeDayPlan(t, input.dayId, input.skills)
      return { dayId: input.dayId, ...focusView(input.skills) }
    }),
  }),

  'bookings.tagSkills': command({
    summary: 'Say what you worked on in a lesson you booked. It counts toward that player’s progress once the lesson is over. Not for paid hitting.',
    access: 'user',
    mutates: true,
    input: z.object({ bookingId: z.string(), token: z.string().max(64).nullish(), skills: skillList }),
    run: ({ actor }, input) => tx(async (t) => {
      const booking = await requireBooking(t, input.bookingId)
      if ((await bookingAccess(t, actor, booking, input.token)) !== 'owner') throw fail.forbidden('Only the player’s side can say what they worked on.', { reason: 'player_only' })
      return setBookingTags(t, actor.userId, booking, input.skills)
    }),
  }),

  'progress.setLevel': command({
    summary: `Set a player’s level on one skill, from 1 (New) to 5 (Excellent). They must be on your client list. Levels can be changed, not cleared. Skills: ${SKILLS.join(', ')}.`,
    access: 'provider',
    mutates: true,
    input: z.object({ playerId: z.string(), skill: z.enum(SKILLS), tier: z.number().int().min(1).max(5) }),
    run: ({ actor }, input) => tx((t) => setLevel(t, actor.providerId, input.playerId, input.skill, input.tier)),
  }),

  'progress.get': command({
    summary: 'A player’s progress: the latest level on each skill (and which coach set it, when), and how many lessons and camp days worked on it.',
    access: 'user',
    mutates: false,
    input: z.object({ playerId: z.string() }),
    run: async ({ actor, db }, { playerId }) => {
      const player = await getPlayer(db, playerId)
      if (!player) throw fail.notFound('Player')
      const coach = await onClientList(db, actor.providerId, playerId)
      if (!coach && player.userId !== actor.userId && player.guardianUserId !== actor.userId) throw fail.notFound('Player')
      if (!coach) await refuseRemoved(db, playerId)
      return progressFor(db, playerId, coach)
    },
  }),
}
