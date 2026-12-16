import { logger } from '@/lib/logger'
import { db, tx } from './db'
import { expireRegistrationHolds } from './modules/events/registrations'
import { archivePastSessionChats } from './modules/messaging/messages'
import { enqueueEventStartingReminders, enqueueRegistrationReminders } from './modules/events/signups'
import { chargeDayBefore, completeSessions, expireHolds, remindMoved, remindUnconfirmedInvites } from './modules/bookings/engine'
import { deliverPending } from './modules/notifications/dispatcher'
import { enqueueReminders } from './modules/notifications/reminders'
import { recoverStaleCheckouts, runEffects, runPaymentJobs } from './modules/payments/settlement'
import { extendAllSessions } from './modules/schedule/offerings'
import { enqueueCertificationReminders } from './modules/providers/certifications'
import { enqueuePaymentReminders } from './modules/bookings/owed'
import { isolatedStep } from './isolate'
import { pruneRateLimits } from './ratelimit'
import { pruneSessions } from './auth/sessions'
import { pruneActivity, recordEvent } from './activity/record'

type Job = () => Promise<Record<string, unknown>>

export const JOBS: Record<'frequent' | 'hourly', Job> = {
  frequent: async () => ({
    expiredHolds: await isolatedStep('frequent', 'expireHolds', () => expireHolds(db)),
    expiredEventHolds: await isolatedStep('frequent', 'expireEventHolds', () => expireRegistrationHolds(db, tx)),
    dayBefore: await isolatedStep('frequent', 'chargeDayBefore', async () => {
      const effects = await chargeDayBefore(db)
      await runEffects(db, effects)
      return effects.charges.length
    }),
    payments: await isolatedStep('frequent', 'payments', () => runPaymentJobs(db)),
    reminders: await isolatedStep('frequent', 'reminders', () => enqueueReminders(db)),
    delivered: await isolatedStep('frequent', 'delivery', () => deliverPending(db, 200)),
  }),
  hourly: async () => ({
    completed: await isolatedStep('hourly', 'completeSessions', async () => {
      const effects = await completeSessions(db)
      await runEffects(db, effects)
      return effects.charges.length
    }),
    sessionsGenerated: await isolatedStep('hourly', 'extendSessions', () => extendAllSessions(db)),
    pruned: await isolatedStep('hourly', 'pruneRateLimits', () => pruneRateLimits(db)),
    prunedSessions: await isolatedStep('hourly', 'pruneSessions', () => pruneSessions(db)),
    prunedActivity: await isolatedStep('hourly', 'pruneActivity', () => pruneActivity(db)),
    certificationReminders: await isolatedStep('hourly', 'certificationReminders', () => enqueueCertificationReminders(db)),
    staleCheckouts: await isolatedStep('hourly', 'recoverStaleCheckouts', () => recoverStaleCheckouts(db)),
    paymentReminders: await isolatedStep('hourly', 'paymentReminders', () => enqueuePaymentReminders(db)),
    inviteReminders: await isolatedStep('hourly', 'inviteReminders', () => remindUnconfirmedInvites(db)),
    moveReminders: await isolatedStep('hourly', 'moveReminders', () => remindMoved(db)),
    eventPaymentReminders: await isolatedStep('hourly', 'eventPaymentReminders', () => enqueueRegistrationReminders(db)),
    eventStarting: await isolatedStep('hourly', 'eventStarting', () => enqueueEventStartingReminders(db)),
    sessionChatsArchived: await isolatedStep('hourly', 'archivePastSessionChats', () => archivePastSessionChats(db)),
  }),
}

export async function runJob(name: keyof typeof JOBS): Promise<Record<string, unknown>> {
  const started = Date.now()
  const result = await JOBS[name]()
  logger.info('job.completed', { job: name, ms: Date.now() - started, ...result })
  recordEvent({ source: 'job', name: `job.${name}`, durationMs: Date.now() - started, ok: true, props: result })
  return result
}
