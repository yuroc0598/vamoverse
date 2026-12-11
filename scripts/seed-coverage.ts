import { closeDb } from '../src/server/db'
import {

  seedCampDayPlan,
  seedClinicAnnouncements,
  seedCoachMovedLesson,
  seedConnectionInvites,
  seedFreshAccounts,
  seedJuniorCampInvite,
  seedMayaCardioDue,
  seedMayaPrivateOffer,
  seedMayaSecondCardioDue,
  seedOneTimeClinic,
  seedSamBooksAlexPrivate,
  seedLeoPrivateRescheduleSlots,
  seedRichStates,
  seedSamHitting90,
  seedSamPackAndPhoto,
  seedSamPastHitting,
  seedSummerCampThread,
  seedWinterJuniorCamp,
} from './calendar-fixture'
import { seedEventDetailsStates } from './seed-event-details'
import { seedConnectorStates } from './seed-connector'

process.env.VAMO_SEED_SILENT = '1'

process.env.LOG_SINK = 'off'

const run = async () => {
  // seedRichStates is single-run per DB (its shape guard refuses re-entry once any
  // coverage fixture has written). On lanes that already ran it, skip and continue:
  // every coverage fixture below is idempotent on its own.
  try {
    await seedRichStates()
    console.log('rich states ok')
  } catch (error) {
    console.log(`rich states skipped (${error instanceof Error ? error.message : error})`)
  }
  // Every coverage fixture is also called explicitly: lanes that ran seedRichStates
  // before the overlay existed never executed the wired-in ones. All are idempotent.
  const fresh = await seedFreshAccounts()
  const invites = await seedConnectionInvites()
  const cardioDue = await seedMayaCardioDue()
  const secondCardio = await seedMayaSecondCardioDue()
  const samBooksAlex = await seedSamBooksAlexPrivate()
  const leoSlots = await seedLeoPrivateRescheduleSlots()
  const privateOffer = await seedMayaPrivateOffer()
  const samHitting = await seedSamHitting90()
  const samPast = await seedSamPastHitting()
  const winter = await seedWinterJuniorCamp()
  const invite = await seedJuniorCampInvite()
  const oneTimeClinic = await seedOneTimeClinic()
  const sam = await seedSamPackAndPhoto()
  const summer = await seedSummerCampThread()
  const plan = await seedCampDayPlan()
  const moved = await seedCoachMovedLesson()
  const ann = await seedClinicAnnouncements()
  const details = await seedEventDetailsStates()
  const connector = await seedConnectorStates()
  console.log(JSON.stringify({
    fresh, invites, cardioDue, secondCardio, samBooksAlex, leoSlots, privateOffer, samHitting, samPast,
    winter: winter.eventId, invite: invite.eventId, oneTimeClinic: oneTimeClinic.sessionId, sam: sam.packageId,
    summer: summer.eventId, plan: plan.plan, moved: moved.sessionId, ann: ann.threadId,
    details: { clinic: details.clinic, jd: details.jd, match: details.match, waitlisted: details.waitlisted.length },
    connector: { grants: connector.alex, message: connector.mayaMessageId },
  }))
}

run()
  .then(() => console.log('Coverage seed complete.'))
  .catch((error) => { console.error(error); process.exitCode = 1 })
  .finally(closeDb)
