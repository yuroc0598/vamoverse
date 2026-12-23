import type { Driver } from '../browser'

export interface World {
  baseUrl: string
  apiUrl: string
  store: Record<string, string>
}

export interface Journey {
  name: string
  run(driver: Driver, world: World): Promise<string>
  needsApiDown?: boolean
  expectsOutage?: boolean
}

export async function devSignIn(driver: Driver, baseUrl: string, email: string): Promise<void> {
  await driver.page.evaluate(async ({ baseUrl, email }) => {
    await fetch(`${baseUrl}/api/auth/dev`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }) })
  }, { baseUrl, email })
  await driver.goto(`${baseUrl}/today`)
}
