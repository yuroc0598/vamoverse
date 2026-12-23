import { sql } from '../browser'
import type { Journey } from './types'
import { signin, signup } from './signup'

export const accountsJourney: Journey = {
  name: 'an open QR page cannot act for the next person who signs in',
  run: async (driver, world) => {
    const [owner, first, second] = ['4155550122', '4155550123', '4155550124']
    await signup(driver, world, owner, 'E2E Owner', 'play')
    await driver.goto(`${world.baseUrl}/me`)
    const answered = driver.page.waitForResponse((response) => response.url().endsWith('/v1/qr'))
    await driver.clickText('button', 'Share my QR')
    const { path } = await (await answered).json() as { path?: string }
    if (!path) throw new Error('no QR link')
    await signup(driver, world, first, 'E2E First', 'play')
    await signup(driver, world, second, 'E2E Second', 'play')
    await signin(driver, world, first)
    await driver.goto(`${world.baseUrl}${path}`)
    await driver.waitText(/Connect with E2E Owner/)

    const other = await driver.page.context().newPage()
    await signin({ ...driver, page: other, goto: async (to) => { await other.goto(to, { waitUntil: 'networkidle' }) }, clickText: async (role, name) => { await other.getByRole(role, { name }).first().click() }, fillLabel: async (label, value) => { await other.getByLabel(label).first().fill(value) } }, world, second)
    await other.close()

    driver.allowOnce('/v1/qr/connect', 401)
    driver.allowOnce('/v1/qr/connect', 401)
    await driver.page.getByRole('button', { name: 'Connect' }).click()
    await driver.page.getByRole('link', { name: 'Sign in' }).waitFor({ timeout: 15_000 })
    const asked = await sql(`SELECT 1 FROM connection_requests`)
    if (asked.length) throw new Error('the page asked in the name of the next person')
    return 'the open page asks to sign in again, nobody got a request'
  },
}
