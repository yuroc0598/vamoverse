import { coachTodo } from './todo'
import { coachSetup, dismissCoachSetup, setupFlow } from './setup'
import { addTimeOff, getHours, hoursInput, listTimeOff, removeTimeOff, setHours, timeOffInput } from './hours'
import { INVITE_COPY, windowText } from '@/lib/format'
import { z } from 'zod'
import { command } from '../../commands/define'
import { tx } from '../../db'
import { certificationInput, deleteCertification, listCertifications, saveCertification } from './certifications'
import { courtInput, deleteCourt, listCourts, saveCourt } from './courts'
import { listPendingSafety, reviewSafetyCheck, safetySubmission, submitSafetyCheck } from './safety'
import { createProvider, providerSetupInput, providerUpdateInput, requireProvider, updateProvider } from './profile'
import { getPayHow } from '../payments/payhow'
import { busyBetween, defaultStart, usualStart } from '../schedule/offerings'

export const providerCommands = {
  'provider.setup': command({
    summary: 'Start (or change) offering coaching and/or paid hitting.',
    access: 'user',
    mutates: true,
    assistant: false,
    input: providerSetupInput,
    run: async ({ actor, db }, input) => requireProvider(db, await createProvider(db, actor, input)),
  }),

  'coach.todo': command({
    summary: 'What is waiting on you: payments to check, players waiting for a spot, who hasn’t paid, and money to send back. Null when there is nothing.',
    access: 'provider',
    mutates: false,
    input: z.object({}),
    run: ({ actor, db }) => coachTodo(db, actor.providerId),
  }),

  'coach.setup': command({
    summary: 'The new-coach checklist: how you get paid (card, Venmo, Zelle, cash), your first lesson time, and sharing your link. Null once you have a booking or closed it.',
    access: 'provider',
    mutates: false,
    input: z.object({}),
    run: ({ actor, db }) => coachSetup(db, actor.providerId),
  }),

  'coach.setupSteps': command({
    summary: 'The coach and hitter setup flow: five steps in order (offer: lesson length and price; hours: bookable weekly hours and courts; pay: at least one way to get paid; cancel: the cancel rule, 24 hours by default; page: photo, bio, certifications), each with done, required and the page to open. openTimes is true once offer, hours and pay are done (players can pick open times on your page); canTakeBookings is true once pay is done (invites, one-off lessons and camps can be booked). missing lists the required steps still open. share is your page link.',
    access: 'provider',
    mutates: false,
    input: z.object({}),
    run: ({ actor, db }) => setupFlow(db, actor.providerId),
  }),

  'hours.get': command({
    summary: 'Your bookable weekly hours (in your time zone, with the court for each block) and the time you keep between lessons (0, 15 or 30 minutes).',
    access: 'provider',
    mutates: false,
    input: z.object({}),
    run: ({ actor, db }) => getHours(db, actor.providerId),
  }),

  'hours.set': command({
    summary: 'Save your bookable weekly hours, replacing the whole week: blocks of weekday (0 = Sunday), start and end time (HH:MM, your time zone) and an optional court; blocks on one day can’t overlap. Optionally the time between lessons (0, 15 or 30). Open times on your page come from these hours minus anything on your calendar.',
    access: 'provider',
    mutates: true,
    input: hoursInput,
    run: ({ actor, db }, input) => setHours(db, actor.providerId, input),
  }),

  'timeOff.list': command({
    summary: 'Times you blocked off (once or weekly), with the note only you see.',
    access: 'provider',
    mutates: false,
    input: z.object({}),
    run: ({ actor, db }) => listTimeOff(db, actor.providerId),
  }),

  'timeOff.add': command({
    summary: 'Block this time: a date with start and end (your time zone), once or weekly (optionally until a date), with an optional note only you see. Blocked time shows on your own calendar and is never offered as an open time.',
    access: 'provider',
    mutates: true,
    input: timeOffInput,
    run: ({ actor, db }, input) => addTimeOff(db, actor.providerId, input),
  }),

  'timeOff.remove': command({
    summary: 'Remove a block (all of its weeks when it repeats).',
    access: 'provider',
    mutates: true,
    input: z.object({ id: z.string() }),
    run: async ({ actor, db }, { id }) => {
      await removeTimeOff(db, actor.providerId, id)
      return { removed: true }
    },
  }),

  'coach.dismissSetup': command({
    summary: 'Close the new-coach checklist for good.',
    access: 'provider',
    mutates: true,
    input: z.object({}),
    run: async ({ actor, db }) => {
      await dismissCoachSetup(db, actor.providerId)
      return { ok: true }
    },
  }),

  'provider.settings': command({
    summary: 'Get your coaching and paid hitting business settings: rates, policies, payouts, plan, and how players pay you (payHow: Venmo, Zelle, and which methods you can offer).',
    access: 'provider',
    mutates: false,
    input: z.object({}),
    run: async ({ actor, db }) => {
      const settings = await requireProvider(db, actor.providerId)
      const now = new Date()
      const busy = await busyBetween(db, actor.providerId, now, new Date(now.getTime() + 2 * 86_400_000))
      return { ...settings, payHow: await getPayHow(db, actor.providerId), defaultStart: defaultStart(settings.timezone, now, busy, await usualStart(db, actor.providerId)), weeklyCardText: INVITE_COPY.formDayBefore.replace('{window}', windowText(settings.cancelWindowHours)) }
    },
  }),

  'provider.update': command({
    summary: 'Update your business settings: rates, cancellation window, late-cancel and no-show fees, bio, profile link.',
    access: 'provider',
    mutates: true,
    input: providerUpdateInput,
    run: ({ actor, db }, input) => updateProvider(db, actor.providerId, input),
  }),

  'courts.list': command({
    summary: 'List your regular courts.',
    access: 'provider',
    mutates: false,
    input: z.object({ activeOnly: z.boolean().optional() }),
    run: ({ actor, db }, { activeOnly }) => listCourts(db, actor.providerId, { activeOnly: activeOnly ?? false }),
  }),

  'courts.save': command({
    summary: 'Add or edit one of your courts (name, address, notes, booking link, booking window note).',
    access: 'provider',
    mutates: true,
    input: courtInput,
    run: ({ actor, db }, input) => saveCourt(db, actor.providerId, input),
  }),

  'courts.delete': command({
    summary: 'Remove one of your courts.',
    access: 'provider',
    mutates: true,
    input: z.object({ courtId: z.string() }),
    run: async ({ actor, db }, { courtId }) => {
      await deleteCourt(db, actor.providerId, courtId)
      return { deleted: true }
    },
  }),

  'certifications.list': command({
    summary: 'Your certifications (USPTA, PTR, …), including expired ones.',
    access: 'provider',
    mutates: false,
    input: z.object({}),
    run: ({ actor, db }) => listCertifications(db, actor.providerId),
  }),

  'certifications.save': command({
    summary: 'Add or edit a certification on your public page: name, level, year earned, optional expiry date and proof link. Shown as self-reported.',
    access: 'provider',
    mutates: true,
    input: certificationInput,
    run: ({ actor }, input) => tx((t) => saveCertification(t, actor.providerId, input)),
  }),

  'certifications.delete': command({
    summary: 'Remove one of your certifications.',
    access: 'provider',
    mutates: true,
    input: z.object({ id: z.string() }),
    run: async ({ actor, db }, { id }) => {
      await deleteCertification(db, actor.providerId, id)
      return { deleted: true as const }
    },
  }),

  'safety.submit': command({
    summary: 'Submit your USTA Safe Play ID or background-check reference to unlock sessions for juniors.',
    access: 'provider',
    mutates: true,
    assistant: false,
    input: safetySubmission,
    run: async ({ actor, db }, input) => {
      await submitSafetyCheck(db, actor.providerId, input)
      return { status: 'pending' as const }
    },
  }),

  'admin.safetyQueue': command({
    summary: 'Safety checks waiting for review.',
    access: 'admin',
    mutates: false,
    input: z.object({}),
    run: ({ db }) => listPendingSafety(db),
  }),

  'admin.reviewSafety': command({
    summary: 'Approve or reject a provider’s safety check.',
    access: 'admin',
    mutates: true,
    input: z.object({ providerId: z.string(), approve: z.boolean() }),
    run: async ({ actor, db }, { providerId, approve }) => {
      await reviewSafetyCheck(db, actor.userId, providerId, approve)
      return { reviewed: true }
    },
  }),
}
