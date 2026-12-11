import { closeDb } from '../src/server/db'
import { seedSelfPlayFixture } from './seed-data'
process.env.VAMO_SEED_SILENT = '1'

seedSelfPlayFixture()
  .then((done) => console.log(done ? 'Added a confirmed hit for Alex with Sam, so Alex’s Calendar offers I teach and I play.' : 'That hit is already there.'))
  .catch((error) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1 })
  .finally(closeDb)
