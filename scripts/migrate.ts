import { closeDb } from '@/server/db'
import { migrate } from '@/server/migrate'

migrate()
  .then((applied) => console.log(applied.length ? `Applied ${applied.join(', ')}` : 'Database is up to date'))
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(closeDb)
