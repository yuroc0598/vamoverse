import { CANCEL_RULES_COPY, GAP_WHEELS_COPY, ME_COPY, countText } from '@/lib/format'
import { cancelValue, gapValue } from '@/lib/settings-layout'
import { sql, type Driver } from '../browser'
import type { Journey } from './types'
import { signup } from './signup'

const rowText = async (driver: Driver, title: string) => (await driver.page.getByRole('link', { name: new RegExp(`^${title}`) }).first().innerText({ timeout: 2000 })).replace(/\s+/g, ' ').trim()

async function backToSettings(driver: Driver, title: string, value: string | null): Promise<void> {
  await driver.page.getByRole('link', { name: ME_COPY.settings, exact: true }).first().click()
  await driver.page.waitForURL(/\/settings$/, { timeout: 30_000 })
  let seen = ''
  for (let i = 0; i < 50; i++) {
    seen = await rowText(driver, title).catch(() => '')
    if (seen === `${title} ${value}`) return
    await driver.page.waitForTimeout(200)
  }
  throw new Error(`Settings says "${seen}" after Back, saved was ${value}`)
}

async function setGap(driver: Driver, hours: number, minutes: number): Promise<void> {
  await driver.page.getByRole('link', { name: new RegExp(`^${ME_COPY.coachGap}`) }).first().click()
  await driver.page.waitForURL(/\/settings\/coaching\/gap$/, { timeout: 30_000 })
  for (const [wheel, name] of [[GAP_WHEELS_COPY.minutes, `${minutes} min`], [GAP_WHEELS_COPY.hours, `${hours} h`]]) {
    const option = driver.page.getByRole('listbox', { name: wheel }).getByRole('option', { name, exact: true })
    await option.click()
    await option.and(driver.page.locator('[aria-selected=true]:enabled')).waitFor({ timeout: 30_000 })
  }
}

export const backJourney: Journey = {
  name: 'back shows what was saved, at the same place',
  run: async (driver, world) => {
    const phone = process.env.E2E_PHONE_BACK ?? '4155550131'
    await signup(driver, world, phone, 'E2E Back', 'coach')
    await driver.goto(`${world.baseUrl}/me`)
    await driver.page.getByRole('link', { name: new RegExp(`^${ME_COPY.settings}`) }).first().click()
    await driver.page.waitForURL(/\/settings$/, { timeout: 30_000 })
    const saved = async () => (await sql<{ n: number }>(`SELECT p.gap_minutes AS n FROM providers p JOIN users u ON u.id = p.user_id WHERE u.phone = $1`, ['+1' + phone]))[0]?.n
    await setGap(driver, 1, 35)
    await backToSettings(driver, ME_COPY.coachGap, gapValue(95))
    if (await saved() !== 95) throw new Error(`saved are ${await saved()} minutes, wanted 95`)
    await setGap(driver, 0, 0)
    await backToSettings(driver, ME_COPY.coachGap, gapValue(0))
    if (await saved() !== 0) throw new Error(`saved are ${await saved()} minutes, wanted 0`)
    await driver.page.evaluate(() => window.scrollTo(0, 200))
    const place = await driver.page.evaluate(() => window.scrollY)
    await driver.page.getByRole('link', { name: new RegExp(`^${ME_COPY.cancelRules}`) }).first().click()
    await driver.page.waitForURL(/\/me\/cancel-rules$/, { timeout: 30_000 })
    await driver.page.getByRole('region', { name: CANCEL_RULES_COPY.freeUntil }).getByRole('button', { name: countText(CANCEL_RULES_COPY.hours, 48) }).click()
    await driver.waitText('Saved', { timeout: 30_000 })
    await backToSettings(driver, ME_COPY.cancelRules, cancelValue(48))
    await driver.page.waitForTimeout(500)
    const after = await driver.page.evaluate(() => window.scrollY)
    if (place < 50 || Math.abs(after - place) > 2) throw new Error(`Settings stood at ${place} and stands at ${after} after Back`)
    return `1 h 35 min, None and 48 hours are shown after Back, Settings stays at ${place}`
  },
}
