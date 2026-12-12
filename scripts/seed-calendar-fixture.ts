import { closeDb } from '../src/server/db'
import { seedCalendarFixture } from './calendar-fixture'
process.env.VAMO_SEED_SILENT = '1'

process.env.LOG_SINK = 'off'

seedCalendarFixture()
  .then((done) => console.log(done ? 'Added the Calendar fixture coach and her date-anchored calendar.' : 'The Calendar fixture is already there.'))
  .catch((error) => { console.error(error); process.exitCode = 1 })
  .finally(closeDb)
