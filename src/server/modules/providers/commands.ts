import { coachTodo } from './todo'
import { coachSetup, dismissCoachSetup, setupFlow } from './setup'
import { addTimeOff, getHours, hoursInput, listTimeOff, removeTimeOff, setHours, timeOffInput } from './hours'
import { INVITE_COPY, windowText } from '@/lib/format'
import { z } from 'zod'
import { command } from '../../commands/define'
import { tx } from '../../db'
import { certificationInput, deleteCertification, listCertifications, saveCertification } from './certifications'
import { courtInput, courtsReorderInput, deleteCourt, listCourts, reorderCourts, saveCourt } from './courts'
import { listPendingSafety, reviewSafetyCheck, safetySubmission, submitSafetyCheck } from './safety'
import { createProvider, providerSetupInput, providerUpdateInput, requireProvider, updateProvider } from './profile'
import { getMyPageVisibility, hideMyPageEvent, hideMyPageOffering, hideMyPageSession, listMyPageUpcoming, unhideMyPageEvent, unhideMyPageOffering, unhideMyPageSession, updateMyPageVisibility } from './mypage'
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
    summary: 'List your home courts in your manual order.',
    access: 'provider',
    mutates: false,
    input: z.object({ activeOnly: z.boolean().optional() }),
    run: ({ actor, db }, { activeOnly }) => listCourts(db, actor.providerId, { activeOnly: activeOnly ?? false, order: 'manual' }),
  }),

  'courts.save': command({
    summary: 'Add or edit one of your courts (name, address, notes, booking link, booking window note, map location).',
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

  'courts.reorder': command({
    summary: 'Reorder your home courts: send every court id once, in the new order. The order is used for your home courts in Settings and wherever courts are picked.',
    access: 'provider',
    mutates: true,
    input: courtsReorderInput,
    run: ({ actor, db }, { courtIds }) => reorderCourts(db, actor.providerId, courtIds),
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

  'mypage.get': command({
    summary: 'Your My page state for Edit my page: whether the Credentials and Upcoming sections show, the ids of upcoming sessions hidden from the page (they stay on the calendar), and your upcoming public sessions, newest last, each marked hidden or not. Past sessions are never listed.',
    access: 'provider',
    mutates: false,
    input: z.object({}),
    run: async ({ actor, db }) => {
      const prefs = await getMyPageVisibility(db, actor.providerId)
      return { ...prefs, upcoming: await listMyPageUpcoming(db, actor.providerId) }
    },
  }),

  'mypage.update': command({
    summary: 'Edit your My page: show or hide the Credentials section (showCredentials), show or hide the Upcoming section (showUpcoming), or hide one upcoming session, camp, or lesson series from the page or show it again (hideSessionId, unhideSessionId, hideEventId, unhideEventId, hideOfferingId, unhideOfferingId; hidden rows stay bookable on the calendar). Stopping a series lives in Lessons management (offerings.archive), not here. Only the fields you send change.',
    access: 'provider',
    mutates: true,
    input: z.object({
      showCredentials: z.boolean().optional(),
      showUpcoming: z.boolean().optional(),
      hideSessionId: z.string().optional(),
      unhideSessionId: z.string().optional(),
      hideEventId: z.string().optional(),
      unhideEventId: z.string().optional(),
      hideOfferingId: z.string().optional(),
      unhideOfferingId: z.string().optional(),
    }),
    run: async ({ actor, db }, input) => {
      if (input.showCredentials !== undefined || input.showUpcoming !== undefined) {
        await updateMyPageVisibility(db, actor.providerId, { showCredentials: input.showCredentials, showUpcoming: input.showUpcoming })
      }
      if (input.hideSessionId !== undefined) await hideMyPageSession(db, actor.providerId, input.hideSessionId)
      if (input.unhideSessionId !== undefined) await unhideMyPageSession(db, actor.providerId, input.unhideSessionId)
      if (input.hideEventId !== undefined) await hideMyPageEvent(db, actor.providerId, input.hideEventId)
      if (input.unhideEventId !== undefined) await unhideMyPageEvent(db, actor.providerId, input.unhideEventId)
      if (input.hideOfferingId !== undefined) await hideMyPageOffering(db, actor.providerId, input.hideOfferingId)
      if (input.unhideOfferingId !== undefined) await unhideMyPageOffering(db, actor.providerId, input.unhideOfferingId)
      const prefs = await getMyPageVisibility(db, actor.providerId)
      return { ...prefs, upcoming: await listMyPageUpcoming(db, actor.providerId) }
    },
  }),
}
