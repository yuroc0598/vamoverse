import { closeDb } from '../src/server/db'
import { SEEDED, seed } from './seed-data'

process.env.LOG_SINK = 'off'
process.env.VAMO_SEED_SILENT = '1'

seed()
  .then((done) => console.log(done ? SEEDED : 'Database already has data; skipping seed.'))
  .catch((error) => { console.error(error); process.exitCode = 1 })
  .finally(closeDb)
