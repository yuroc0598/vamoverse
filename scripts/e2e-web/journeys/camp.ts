import { TODO_LIST_COPY } from '@/lib/format'
import { sql } from '../browser'
import type { Journey } from './types'
import { signin, signup } from './signup'

const pad = (n: number) => String(n).padStart(2, '0')
const hm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

export const campJourney: Journey = {
  name: 'camp with waiver: sign up two kids, roster, all came',
  run: async (driver, world) => {
    const coachPhone = process.env.E2E_PHONE_B ?? '4155550102'
    const parentPhone = process.env.E2E_PHONE_C ?? '4155550103'
    await signup(driver, world, coachPhone, 'E2E Coach', 'coach')
    await sql(`UPDATE providers SET safety_status = 'verified', pay_setup_at = now(), takes_cash = true WHERE user_id = (SELECT id FROM users WHERE phone = $1)`, ['+1' + coachPhone])
    const now = new Date(Date.now() + 75_000)
    const end = new Date(Date.now() + 2 * 3600_000)
    await driver.goto(`${world.baseUrl}/events/new`)
    await driver.fillLabel('Title', 'E2E Day Camp')
    await driver.page.getByLabel('For', { exact: true }).selectOption({ label: 'Juniors' })
    await driver.fillLabel('First day', ymd(now))
    await driver.fillLabel('Last day', ymd(now))
    await driver.fillLabel('Starts', hm(now))
    await driver.fillLabel('Ends', hm(end))
    await driver.fillLabel('Spots (per day)', '10')
    await driver.fillLabel('Group', 'Whole day')
    await driver.page.getByText('Free', { exact: true }).first().click()
    await driver.fillLabel('Waiver (each parent or adult agrees when signing up)', 'E2E waiver: play safe.')
    await driver.clickText('button', 'Save draft')
    await driver.page.waitForURL(/\/events\/evt_/, { timeout: 30_000 })
    const eventId = driver.page.url().match(/evt_[A-Za-z0-9]+/)?.[0] ?? ''
    if (!eventId) throw new Error('no event id after save')
    world.store.campId = eventId
    await driver.clickText('button', 'Publish')
    await driver.waitText('Published', 30_000)
    await signup(driver, world, parentPhone, 'E2E Parent', 'parent', ['Ava Rios', 'Leo Rios'])
    await driver.goto(`${world.baseUrl}/e/${eventId}`)
    await driver.waitText('E2E Day Camp')
    await driver.page.getByText('Ava Rios', { exact: false }).first().click()
    await driver.page.getByText('Leo Rios', { exact: false }).first().click()
    await driver.page.getByLabel('Group', { exact: true }).first().selectOption({ index: 1 })
    await driver.page.getByLabel('Group', { exact: true }).nth(1).selectOption({ index: 1 })
    await driver.page.getByText('Yes', { exact: true }).first().click()
    await driver.page.getByText('I agree to the waiver', { exact: false }).first().click()
    await driver.fillLabel('Type your full name to sign', 'E2E Parent')
    await driver.page.getByRole('button', { name: /sign up|register|join/i }).first().click()
    await driver.page.waitForURL(/\/r\//, { timeout: 30_000 })
    await driver.page.waitForFunction(() => document.cookie.includes('tz_saved='), { timeout: 30_000 }).catch(() => undefined)
    await driver.page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => undefined)
    await signin(driver, world, coachPhone)
    await driver.goto(`${world.baseUrl}/events/${eventId}`)
    await driver.waitText('Ava Rios')
    await driver.waitText('Leo Rios')
    const days = await sql<{ id: string }>(`SELECT id FROM event_days WHERE event_id = $1 ORDER BY date`, [eventId])
    await driver.goto(`${world.baseUrl}/events/${eventId}/days/${days[0].id}`)
    let appeared = false
    for (let i = 0; i < 9 && !appeared; i++) {
      appeared = await driver.page.getByRole('button', { name: TODO_LIST_COPY.allCame }).first().waitFor({ timeout: 15_000 }).then(() => true, () => false)
      if (!appeared) await driver.page.reload()
    }
    if (!appeared) throw new Error('all came never appeared')
    let marked = false
    for (let i = 0; i < 8 && !marked; i++) {
      await driver.clickText('button', TODO_LIST_COPY.allCame)
      marked = await driver.page.getByText('hasn’t started yet').first().waitFor({ timeout: 10_000 }).then(() => false, () => true)
      if (!marked) await driver.page.waitForTimeout(20_000)
    }
    if (!marked) throw new Error('all came never went through')
    return `camp ${eventId} published, two kids signed up, roster shown, all came`
  },
}
