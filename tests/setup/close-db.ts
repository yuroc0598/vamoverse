import { afterAll } from 'vitest'
import { stopSeed } from '../helpers/seed'

afterAll(async () => {
  await stopSeed()
})
