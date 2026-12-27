import { sql } from '../browser'
import type { Journey } from './types'
import { signin, signup } from './signup'

export const accountsJourney: Journey = {
  name: 'an open QR page cannot act for the next person who signs in',
  run: async (driver, world) => {
    const [owner, first] = ['4155550122', '4155550123']
    await signup(driver, world, owner, 'E2E Owner', 'play')
    await driver.goto(`${world.baseUrl}/me`)
    await driver.clickText('link', 'Share')
    await driver.page.waitForURL(/\/me\/share/, { timeout: 15_000 })
    const { path } = await (async () => {
      const request = (url: string, init?: RequestInit) => fetch(url, init).then(async (res) => ({ status: res.status, json: await res.json().catch(() => null) as Record<string, string> | null }))
      const phone = '+1' + owner
      await request(`${world.apiUrl}/v1/auth/sign-in-codes`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone, purpose: 'signIn' }) })
      const verified = await request(`${world.apiUrl}/v1/auth/sign-in-codes/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone, code: '000000' }) })
      const token = verified.json?.session as unknown as { token?: string } | undefined
      if (verified.status !== 201 || !token?.token) throw new Error(`owner API sign-in failed: ${verified.status}`)
      const qr = await request(`${world.apiUrl}/v1/qr`, { headers: { authorization: `Bearer ${token.token}` } })
      return { path: qr.json?.path as string | undefined }
    })()
    if (!path) throw new Error('no QR link')
    await signup(driver, world, first, 'E2E First', 'play')
    await signin(driver, world, first)
    await driver.goto(`${world.baseUrl}${path}`)
    await driver.waitText(/E2E Owner 0122/)
    await driver.page.context().clearCookies()
    const before = await sql<{ n: number }>(`SELECT COUNT(*)::int AS n FROM follows`)
    driver.allowOnce('/v1/follows', 401)
    driver.allowOnce('/v1/follows', 401)
    const answered = driver.page.waitForResponse((res) => res.url().includes('/v1/follows') && res.request().method() === 'POST', { timeout: 15_000 })
    await driver.page.getByRole('button', { name: 'Follow' }).click()
    const answer = await answered
    if (answer.status() !== 401) throw new Error(`signed-out follow answered ${answer.status()}, not refused`)
    driver.excuse('/v1/follows', 401)
    await driver.page.getByRole('button', { name: 'Follow' }).waitFor({ timeout: 15_000 })
    const after = await sql<{ n: number }>(`SELECT COUNT(*)::int AS n FROM follows`)
    if (after[0].n !== before[0].n) throw new Error(`the signed-out page followed (follows ${before[0].n} → ${after[0].n})`)
    return `the signed-out page is refused (401), follows stay at ${before[0].n}`
  },
}
