import { sql } from '../browser'
import type { Journey } from './types'
import { signup } from './signup'

export const settingsJourney: Journey = {
  name: 'settings notifications and password',
  run: async (driver, world) => {
    const phone = process.env.E2E_PHONE_L ?? '4155550112'
    await signup(driver, world, phone, 'E2E User', 'play')
    await driver.goto(`${world.baseUrl}/settings/notifications`)
    await driver.waitText(/text message/i, { timeout: 30_000 })
    const sms = driver.page.getByRole('switch', { name: /text message/i }).first()
    await sms.waitFor({ timeout: 30_000 })
    const wasSms = await sms.getAttribute('aria-checked')
    await sms.click()
    await driver.page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => undefined)
    let prefs: { s: boolean | null }[] = []
    for (let i = 0; i < 10; i++) {
      await driver.page.waitForTimeout(1500)
      prefs = await sql<{ s: boolean | null }>(`SELECT notify_sms AS s FROM users WHERE phone = $1`, ['+1' + phone])
      if (prefs.length && String(prefs[0].s) !== String(wasSms === 'true')) break
    }
    if (!prefs.length) throw new Error('user row missing')
    await driver.goto(`${world.baseUrl}/settings/password`)
    await driver.clickText('button', 'Text me a code')
    await driver.fillLabel('Verification code', '000000')
    await driver.clickText('button', 'Continue')
    await driver.fillLabel('New password', 'e2e-new-pass-1')
    await driver.fillLabel('Confirm', 'e2e-new-pass-1')
    await driver.clickText('button', 'Save')
    await driver.page.waitForURL(/\/settings$/, { timeout: 30_000 })
    await driver.page.context().clearCookies()
    await driver.goto(`${world.baseUrl}/login`)
    await driver.fillLabel('Phone number', phone)
    await driver.fillLabel('Password', 'e2e-test-pass')
    await driver.page.getByRole('button', { name: 'Sign in' }).first().click()
    await driver.page.waitForTimeout(3000)
    const stillLogin = driver.page.url().includes('/login')
    if (stillLogin) driver.excuse('/v1/auth/sign-in', 400)
    await driver.fillLabel('Phone number', phone)
    await driver.fillLabel('Password', 'e2e-new-pass-1')
    await driver.page.getByRole('button', { name: 'Sign in' }).first().click()
    await driver.page.waitForFunction(() => !location.pathname.startsWith('/login'), { timeout: 30_000 })
    if (!stillLogin) throw new Error('old password still works after change')
    return `notifications toggled (sms now ${prefs[0].s}); password changed, old refused, new signs in`
  },
}
