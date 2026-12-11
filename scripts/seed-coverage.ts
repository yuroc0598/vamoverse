import { closeDb } from '../src/server/db'
import {
  seedCampDayPlan,
  seedClinicAnnouncements,
  seedCoachMovedLesson,
  seedJuniorCampInvite,
  seedRichStates,
  seedSamPackAndPhoto,
  seedSummerCampThread,
  seedWinterJuniorCamp,
} from './calendar-fixture'

process.env.LOG_SINK = 'off'

const run = async () => {
  await seedRichStates()
  console.log('rich states ok')
  const winter = await seedWinterJuniorCamp()
  const invite = await seedJuniorCampInvite()
  const sam = await seedSamPackAndPhoto()
  const summer = await seedSummerCampThread()
  const plan = await seedCampDayPlan()
  const moved = await seedCoachMovedLesson()
  const ann = await seedClinicAnnouncements()
  console.log(JSON.stringify({
    winter: winter.eventId, invite: invite.eventId, sam: sam.packageId,
    summer: summer.eventId, plan: plan.plan, moved: moved.sessionId, ann: ann.threadId,
  }))
}

run()
  .then(() => console.log('Coverage seed complete.'))
  .catch((error) => { console.error(error); process.exitCode = 1 })
  .finally(closeDb)
