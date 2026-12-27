import type { Driver } from '../browser'

export const GATEWAY_DOWN = '500 Internal Server Error'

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

export async function pressToSave(driver: Driver, button: string | RegExp, path: string): Promise<void> {
  const answered = driver.page.waitForResponse((response) => response.url().endsWith(path) && response.request().method() !== 'GET', { timeout: 30_000 })
  await driver.clickText('button', button)
  const response = await answered
  if (response.status() >= 300) throw new Error(`${button} was answered with ${response.status()}: ${(await response.text().catch(() => '')).slice(0, 300)}`)
}

export async function waitShown(driver: Driver, text: string, timeout = 30_000): Promise<void> {
  await driver.page.waitForFunction((t) => document.body.innerText.includes(t as string), text, { timeout })
}

export async function devSignIn(driver: Driver, baseUrl: string, email: string): Promise<void> {
  await driver.page.evaluate(async ({ baseUrl, email }) => {
    await fetch(`${baseUrl}/api/auth/dev`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }) })
  }, { baseUrl, email })
  await driver.goto(`${baseUrl}/today`)
}
