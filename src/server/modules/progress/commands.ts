import { z } from 'zod'
import { command } from '../../commands/define'
import { tx } from '../../db'
import { fail } from '../../errors'
import { SKILLS } from '@/lib/format'
import { requireBooking } from '../bookings/engine'
import { bookingAccess } from '../bookings/queries'
import { requireRole } from '../events/commands'
import { getPlayer } from '../users/players'
import { learnerLessonHistory, lessonPast, lessonSaveNote, lessonSetLevel, lessonSetWorkedOn } from './lessons'
import { focusView, onClientList, progressFor, refuseMatchPlan, refuseRemoved, setBookingTags, setLevel, setOfferingFocus, setSessionFocus, skillList, writeDayPlan } from './progress'

const lessonRef = { sessionId: z.string().min(1).max(80), playerId: z.string().min(1).max(80) }

export const progressCommands = {
  'lessons.past': command({
    summary: 'One lesson for one participant, as the teaching coach or as that participant’s own side (the adult player or the current guardian): date, time, court, that participant’s attendance and payment status, what the lesson worked on, the level radar and the shared lesson note. The coach also gets the editable levels, what the player tagged, a PLAYERS roster for group lessons, and mayEdit (true only once the lesson is over). Paid hitting returns facts only (progressAvailable false). Anyone else, an unknown lesson, a cancelled lesson or a removed player is not found.',
    access: 'user',
    mutates: false,
    input: z.object(lessonRef),
    run: ({ actor, db }, { sessionId, playerId }) => lessonPast(db, actor, sessionId, playerId),
  }),

  'lessons.history': command({
    summary: 'The completed lessons of one player, newest first, for that adult player or their current guardian: title, kind, date, time, that player’s own payment wording and whether the coach left a lesson note. Each row opens lessons.past. Only their own lessons: nothing about other players. Coaches who blocked you are left out. A coach reads a client’s history from clients.get.',
    access: 'user',
    mutates: false,
    input: z.object({ playerId: z.string().min(1).max(80) }),
    run: async ({ actor, db }, { playerId }) => ({ history: await learnerLessonHistory(db, actor, playerId) }),
  }),

  'lessons.setWorkedOn': command({
    summary: 'The teaching coach sets what a completed lesson worked on. Refused until the lesson is over (lesson_not_completed) and for paid hitting (hitting_no_progress). Returns the refreshed lesson.',
    access: 'provider',
    mutates: true,
    input: z.object({ ...lessonRef, skills: skillList }),
    run: ({ actor, db }, { sessionId, playerId, skills }) => lessonSetWorkedOn(db, actor, sessionId, playerId, skills),
  }),

  'lessons.saveNote': command({
    summary: 'The teaching coach saves the shared lesson note for one participant of a completed lesson: the whole text each time (up to 2,000 characters; empty or null removes it). The participant’s own side can read it. It is separate from your private notes about a client. Returns the refreshed lesson.',
    access: 'provider',
    mutates: true,
    input: z.object({ ...lessonRef, note: z.string().max(20_000).nullable() }),
    run: ({ actor, db }, { sessionId, playerId, note }) => lessonSaveNote(db, actor, sessionId, playerId, note),
  }),

  'lessons.setLevel': command({
    summary: 'The teaching coach sets one participant’s level on one skill, from 1 (New) to 5 (Excellent), from a completed lesson. The player must be on your client list. Returns the refreshed lesson, so the radar updates at once.',
    access: 'provider',
    mutates: true,
    input: z.object({ ...lessonRef, skill: z.enum(SKILLS), tier: z.number().int().min(1).max(5) }),
    run: ({ actor, db }, { sessionId, playerId, skill, tier }) => lessonSetLevel(db, actor, sessionId, playerId, skill, tier),
  }),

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
