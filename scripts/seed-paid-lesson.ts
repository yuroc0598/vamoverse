import { closeDb } from '../src/server/db'
import { seedPaidLessonFixture } from './seed-data'

process.env.LOG_SINK = 'off'

seedPaidLessonFixture()
  .then((done) => console.log(done ? 'Added Noah’s paid-at-booking lesson for Dave.' : 'That lesson is already there.'))
  .catch((error) => { console.error(error); process.exitCode = 1 })
  .finally(closeDb)
