import { afterEach, expect, it, vi } from 'vitest'
import { missingProductionConfig } from '@/web/config'

const NEEDED = ['API_URL', 'APP_URL', 'INTERNAL_SECRET', 'LINK_SECRET']

afterEach(() => { vi.unstubAllEnvs() })

it('names what the website itself needs in production, and nothing of the server', () => {
  vi.stubEnv('NODE_ENV', 'production')
  for (const name of NEEDED) vi.stubEnv(name, '')
  expect(missingProductionConfig()).toEqual(NEEDED)
  for (const name of NEEDED) vi.stubEnv(name, 'given')
  expect(missingProductionConfig()).toEqual([])
})

it('needs nothing while developing', () => {
  vi.stubEnv('NODE_ENV', 'development')
  for (const name of NEEDED) vi.stubEnv(name, '')
  expect(missingProductionConfig()).toEqual([])
})
