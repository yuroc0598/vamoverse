import { sql } from '../browser'
import type { Journey } from './types'
import { signin, signup } from './signup'

const pad = (n: number) => String(n).padStart(2, '0')
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

export const moneyJourney: Journey = {
  name: 'money buttons twice, stale page refusal',
  run: async (driver, world) => {
    const coachPhone = process.env.E2E_PHONE_D ?? '4155550104'
    const parentPhone = process.env.E2E_PHONE_E ?? '4155550105'
    await signup(driver, world, coachPhone, 'E2E Coach', 'coach')
    await sql(`UPDATE providers SET safety_status = 'verified', pay_setup_at = now(), takes_cash = true WHERE user_id = (SELECT id FROM users WHERE phone = $1)`, ['+1' + coachPhone])
    const day = new Date(Date.now() + 24 * 3600_000)
    await driver.goto(`${world.baseUrl}/events/new`)
    await driver.fillLabel('Title', 'E2E Paid Camp')
    await driver.page.getByLabel('For', { exact: true }).selectOption({ label: 'Juniors' })
    await driver.fillLabel('First day', ymd(day))
    await driver.fillLabel('Last day', ymd(day))
    await driver.fillLabel('Starts', '09:00')
    await driver.fillLabel('Ends', '12:00')
    await driver.fillLabel('Spots (per day)', '10')
    await driver.fillLabel('Group', 'Whole day')
    await driver.fillLabel('Price', '10')
    await driver.fillLabel('Waiver (each parent or adult agrees when signing up)', 'E2E waiver: play safe.')
    await driver.clickText('button', 'Save draft')
    await driver.page.waitForURL(/\/events\/evt_/, { timeout: 30_000 })
    const eventId = driver.page.url().match(/evt_[A-Za-z0-9]+/)?.[0] ?? ''
    if (!eventId) throw new Error('no event id after save')
    await driver.clickText('button', 'Publish')
    await driver.waitText('Published', 30_000)
    await signup(driver, world, parentPhone, 'E2E Parent', 'parent', ['Zoe Rios', 'Kim Rios'])
    await driver.goto(`${world.baseUrl}/e/${eventId}`)
    await driver.waitText('E2E Paid Camp')
    for (const kid of ['Zoe Rios', 'Kim Rios']) {
      await driver.page.getByRole('checkbox', { name: new RegExp(kid.split(' ')[0]) }).first().check()
    }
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
    await driver.goto(`${world.baseUrl}/events/new`)
    await driver.fillLabel('Title', 'E2E Solo Camp')
    await driver.page.getByLabel('For', { exact: true }).selectOption({ label: 'Juniors' })
    await driver.fillLabel('First day', ymd(day))
    await driver.fillLabel('Last day', ymd(day))
    await driver.fillLabel('Starts', '09:00')
    await driver.fillLabel('Ends', '12:00')
    await driver.fillLabel('Spots (per day)', '10')
    await driver.fillLabel('Group', 'Whole day')
    await driver.fillLabel('Price', '5')
    await driver.fillLabel('Waiver (each parent or adult agrees when signing up)', 'E2E waiver: play safe.')
    await driver.clickText('button', 'Save draft')
    await driver.page.waitForURL(/\/events\/evt_/, { timeout: 30_000 })
    const eventId2 = driver.page.url().match(/evt_[A-Za-z0-9]+/)?.[0] ?? ''
    await driver.clickText('button', 'Publish')
    await driver.waitText('Published', 30_000)
    await signin(driver, world, parentPhone)
    await driver.goto(`${world.baseUrl}/e/${eventId2}`)
    await driver.waitText('E2E Solo Camp')
    await driver.page.getByRole('checkbox', { name: /Zoe/ }).first().check()
    await driver.page.getByLabel('Group', { exact: true }).first().selectOption({ index: 1 })
    await driver.page.getByText('Yes', { exact: true }).first().click()
    await driver.page.getByText('I agree to the waiver', { exact: false }).first().click()
    await driver.fillLabel('Type your full name to sign', 'E2E Parent')
    await driver.page.getByRole('button', { name: /sign up|register|join/i }).first().click()
    await driver.page.waitForURL(/\/r\//, { timeout: 30_000 })
    await driver.page.waitForFunction(() => document.cookie.includes('tz_saved='), { timeout: 30_000 }).catch(() => undefined)
    await driver.page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => undefined)
    await signin(driver, world, coachPhone)
    await driver.goto(`${world.baseUrl}/money`)
    await driver.waitText('$20', { timeout: 30_000 })
    const smallId = (await sql<{ id: string }>(`SELECT r.id FROM event_registrations r WHERE r.event_id = $1`, [eventId2]))[0].id
    await driver.page.evaluate(async ({ smallId }) => {
      const res = await fetch(`/v1/host/registrations/${smallId}/mark-paid`, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': `e2e${Date.now()}` }, body: JSON.stringify({ method: 'cash' }) })
      if (!res.ok) throw new Error(`setup mark-paid failed: ${res.status}`)
    }, { smallId })
    const smallRow = driver.page.locator('li', { hasText: 'E2E Solo Camp' }).first()
    driver.allowOnce('mark-paid', 409)
    await smallRow.getByRole('button', { name: 'Got it' }).first().click()
    await driver.page.getByRole('dialog').waitFor({ timeout: 15_000 })
    await driver.page.getByRole('dialog').getByRole('button').first().click()
    await driver.waitText('already paid', { timeout: 30_000 })
    driver.excuse('mark-paid', 409)
    await driver.page.getByRole('button', { name: 'Cancel' }).first().click().catch(() => undefined)
    await driver.page.keyboard.press('Escape').catch(() => undefined)
    const small = await sql<{ cents: number }>(`SELECT coalesce(sum(r.paid_external_cents), 0) AS cents FROM event_registrations r WHERE r.event_id = $1`, [eventId2])
    if (Number(small[0].cents) !== 500) throw new Error(`stale click changed payment: ${small[0].cents}, want 500`)
    const row = driver.page.locator('li', { hasText: 'E2E Paid Camp' }).first()
    const remind = row.getByRole('button', { name: 'Remind' }).first()
    await remind.click()
    if (!(await remind.isDisabled().catch(() => false))) {
      await driver.page.waitForTimeout(300)
      if (!(await remind.isDisabled().catch(() => false))) throw new Error('remind stays enabled while sending')
    }
    await driver.waitText(/emind/i, { timeout: 30_000 })
    await driver.page.waitForTimeout(2000)
    const sent = await sql<{ n: string }>(`SELECT count(*) AS n FROM notifications n JOIN users u ON u.id = n.user_id WHERE n.kind = 'payment.reminder' AND n.created_at > now() - interval '10 minutes' AND u.phone IN ($1, $2)`, ['+1' + coachPhone, '+1' + parentPhone])
    if (await row.getByRole('button', { name: 'Remind' }).count() > 0) {
      await row.getByRole('button', { name: 'Remind' }).first().click()
      await driver.waitText('one reminder a day', { timeout: 30_000 })
    }
    if (Number(sent[0].n) !== 1) throw new Error(`reminders sent: ${sent[0].n}, want exactly one`)
    await driver.page.getByRole('button', { name: 'Got it' }).first().click()
    const dialog = driver.page.getByRole('dialog')
    await dialog.waitFor({ timeout: 15_000 })
    const confirm = dialog.getByRole('button').first()
    await confirm.click()
    if (!(await confirm.isDisabled().catch(() => false))) {
      await confirm.click().catch(() => undefined)
    }
    await driver.waitText('Nothing pending', { timeout: 30_000 })
    const paid = await sql<{ cents: number }>(`SELECT coalesce(sum(r.paid_external_cents), 0) AS cents FROM event_registrations r WHERE r.event_id = $1`, [eventId])
    if (Number(paid[0].cents) !== 2000) throw new Error(`double click paid ${paid[0].cents} cents, want exactly 2000`)
    return `paid camps: stale Got-it refused with 'already paid' ($5 intact); remind + Got-it double-clicked, one $20 payment`
  },
}
