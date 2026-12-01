import { coachTodo } from './todo'
import { coachSetup, dismissCoachSetup } from './setup'
import { INVITE_COPY, windowText } from '@/lib/format'
import { z } from 'zod'
import { command } from '../../commands/define'
import { profileSlug } from '../../schemas'
import { tx } from '../../db'
import { certificationInput, deleteCertification, listCertifications, saveCertification } from './certifications'
import { courtInput, deleteCourt, listCourts, saveCourt } from './courts'
import { listPendingSafety, reviewSafetyCheck, safetySubmission, submitSafetyCheck } from './safety'
import { createProvider, providerSetupInput, requirePublicProvider, providerUpdateInput, requireProvider, updateProvider } from './profile'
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

  'provider.public': command({
    summary: 'Get a coach or hitter’s public profile by profile link.',
    access: 'public',
    mutates: false,
    input: z.object({ slug: profileSlug }),
    run: ({ db }, { slug }) => requirePublicProvider(db, slug),
  }),

  'courts.list': command({
    summary: 'List your regular courts.',
    access: 'provider',
    mutates: false,
    input: z.object({}),
    run: ({ actor, db }) => listCourts(db, actor.providerId),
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
