import { sql } from '../browser'
import type { Driver } from '../browser'
import type { Journey } from './types'
import { signup } from './signup'

async function clickTextNative(page: import('playwright-core').Page, text: string): Promise<void> {
  await page.evaluate((text) => {
    const buttons = [...document.querySelectorAll('button')]
    const btn = (buttons.find((b) => b.textContent?.trim() === text)
      ?? buttons.find((b) => b.textContent?.trim().startsWith(text + ' '))) as HTMLElement | null
    if (!btn) throw new Error(`no button ${text}`)
    btn.scrollIntoView({ block: 'center' })
    btn.click()
  }, text)
}

async function saveAndWaitSaved(page: import('playwright-core').Page, driver: Driver): Promise<void> {
  await page.evaluate(async () => {
    for (let i = 0; i < 20; i++) {
      const buttons = [...document.querySelectorAll('button')]
      const btn = (buttons.find((b) => b.textContent?.trim() === 'Save')
        ?? buttons.find((b) => b.textContent?.trim().startsWith('Save '))) as HTMLButtonElement | null
      if (btn && !btn.disabled) return
      await new Promise((r) => setTimeout(r, 500))
    }
  })
  await driver.waitGone('Saved.')
  await clickTextNative(page, 'Save')
  await driver.waitText('Saved.', { timeout: 30_000 })
  await driver.waitGone('Saved.')
}
async function fillNative(page: import('playwright-core').Page, label: string, value: string): Promise<void> {
  await page.evaluate(({ label, value }) => {
    const lab = [...document.querySelectorAll('label')].find((l) => l.textContent?.includes(label))
    const input = (lab?.htmlFor ? document.getElementById(lab.htmlFor) : null) as HTMLInputElement | null
    if (!input) throw new Error(`no input for label ${label}`)
    input.scrollIntoView({ block: 'center' })
    const proto = Object.getPrototypeOf(input) as object
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
      ?? Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }, { label, value })
}

export const gridJourney: Journey = {
  name: 'calendar grid add, edit, stale refusal',
  run: async (driver, world) => {
    const phone = process.env.E2E_PHONE_M ?? '4155550113'
    const tag = phone.slice(-4)
    await signup(driver, world, phone, 'E2E Coach', 'coach')
    await sql(`UPDATE providers SET safety_status = 'verified', pay_setup_at = now(), offers_coaching = true, private_minutes = 60 WHERE user_id = (SELECT id FROM users WHERE phone = $1)`, ['+1' + phone])
    await sql(`INSERT INTO courts (id, provider_id, name, active) VALUES ($1, (SELECT id FROM providers WHERE user_id = (SELECT id FROM users WHERE phone = $2)), 'E2E Court', true) ON CONFLICT DO NOTHING`, [`crt_e2egrid${tag}`, '+1' + phone])
    await driver.goto(`${world.baseUrl}/calendar`)
    const group = driver.page.getByRole('group', { name: /calendar for/i }).first()
    await group.waitFor({ timeout: 30_000 })
    await driver.page.getByRole('link', { name: 'Day' }).first().click()
    const later = new Date(Date.now() + 24 * 3600_000)
    const tomorrow = `${later.getFullYear()}-${String(later.getMonth() + 1).padStart(2, '0')}-${String(later.getDate()).padStart(2, '0')}`
    if (await driver.page.locator(`a[data-date="${tomorrow}"]`).count() === 0) {
      await driver.page.getByRole('link', { name: 'Later' }).first().click()
      await driver.page.waitForFunction((date) => document.querySelector(`a[data-date="${date}"]`), tomorrow, { timeout: 30_000 })
    }
    await driver.page.locator(`a[data-date="${tomorrow}"]`).first().click()
    await driver.page.waitForFunction((date) => location.search.includes(date), tomorrow, { timeout: 30_000 })
    const day = driver.page.getByRole('group', { name: /calendar for/i }).first()
    await day.waitFor({ timeout: 30_000 })
    await driver.page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => undefined)
    await driver.page.waitForTimeout(1500)
    await driver.page.evaluate(() => {
      const el = document.querySelector('[data-day] [data-slot], [data-slot]') as HTMLElement | null
      if (!el) throw new Error('no grid slot found')
      el.scrollIntoView({ block: 'center' })
    })
    await driver.page.evaluate(() => {
      const el = document.querySelector('[data-day] [data-slot], [data-slot]') as HTMLElement | null
      el?.click()
    })
    await driver.page.getByRole('menuitem', { name: 'Make available' }).first().waitFor({ timeout: 30_000 })
    await driver.page.evaluate(() => {
      const items = [...document.querySelectorAll('[role="menuitem"]')]
      const make = items.find((el) => el.textContent?.includes('Make available')) as HTMLElement | null
      make?.click()
    })
    await driver.waitText('Start')
    await driver.page.evaluate(() => {
      const sel = document.querySelector('select') as HTMLSelectElement | null
      if (!sel) throw new Error('no court select')
      const opt = [...sel.options].find((o) => o.text.includes('E2E Court'))
      if (!opt) throw new Error('E2E Court option missing')
      sel.value = opt.value
      sel.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await fillNative(driver.page, 'Start', '10:00')
    await fillNative(driver.page, 'End', '11:00')
    await saveAndWaitSaved(driver.page, driver)
    const spanBtn = driver.page.locator('[data-available-key] button').first()
    await spanBtn.waitFor({ timeout: 30_000 })
    await spanBtn.click()
    await driver.waitText('Edit time')
    await driver.page.getByRole('button', { name: 'Edit time' }).click()
    await driver.waitText('Start')
    await fillNative(driver.page, 'End', '11:30')
    await saveAndWaitSaved(driver.page, driver)
    await spanBtn.waitFor({ timeout: 30_000 })
    await spanBtn.click()
    await driver.waitText('Edit time')
    await driver.page.getByRole('button', { name: 'Edit time' }).click()
    await driver.waitText('Start')
    const bg = await driver.page.evaluate(async ({ baseUrl, ymd }) => {
      const read = await (await fetch(`${baseUrl}/v1/coach/availability?from=${ymd}&to=${ymd}&timezone=America%2FLos_Angeles`)).json()
      const day = (read.data?.days ?? read.days ?? []).find((d: { occurrences: unknown[] }) => (d.occurrences ?? []).length > 0)
      const occ = day?.occurrences[0] as { key: string; recurrence: string; court: { id: string }; fragments: { startsAt: string; endsAt: string }[] } | undefined
      if (!occ) return { status: -1, body: 'no occurrence' }
      const f = occ.fragments[0]
      const end = new Date(new Date(f.endsAt).getTime() + 30 * 60000).toISOString()
      const res = await fetch(`${baseUrl}/v1/coach/availability/${encodeURIComponent(occ.key)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', 'Idempotency-Key': `e2e-${Date.now()}-b1b2c3d4` },
        body: JSON.stringify({ revision: read.data?.revision ?? read.revision, scope: occ.recurrence, visible: { startsAt: f.startsAt, endsAt: f.endsAt }, next: { startsAt: f.startsAt, endsAt: end }, court: { mode: 'explicit', courtId: occ.court.id }, role: 'private' }),
      })
      return { status: res.status, body: (await res.text()).slice(0, 160) }
    }, { baseUrl: world.baseUrl, ymd: tomorrow })
    if (bg.status !== 200) throw new Error(`background edit failed: ${bg.status} ${bg.body}`)
    await fillNative(driver.page, 'End', '12:00')
    await driver.waitGone('Saved.')
    driver.allowOnce('coach/availability', 409)
    driver.allowOnce('calendar', 409)
    await clickTextNative(driver.page, 'Save')
    await driver.waitText(/changed|again|stale|refresh/i, { timeout: 30_000 })
    driver.excuse('calendar', 409)
    await driver.page.keyboard.press('Escape')
    await driver.page.evaluate(() => {
      const slots = [...document.querySelectorAll('[data-slot]')] as HTMLElement[]
      const el = slots[Math.min(3, slots.length - 1)]
      el?.scrollIntoView({ block: 'center' })
      el?.click()
    })
    await driver.page.getByRole('menuitem', { name: 'Make available' }).first().waitFor({ timeout: 30_000 })
    const blockName = await driver.page.evaluate(() => [...document.querySelectorAll('[role="menuitem"]')].map((el) => el.textContent?.trim()).join(' | '))
    const blockItem = driver.page.getByRole('menuitem', { name: /block/i }).first()
    if (await blockItem.count() === 0) throw new Error(`no block menu item (have: ${blockName})`)
    await driver.page.evaluate(() => {
      const items = [...document.querySelectorAll('[role="menuitem"]')]
      const b = items.find((el) => /block/i.test(el.textContent ?? '')) as HTMLElement | null
      b?.click()
    })
    await driver.page.waitForTimeout(1500)
    const blockButtons = await driver.page.getByRole('button').allInnerTexts()
    if (JSON.stringify(blockButtons).includes('Block')) {
      await driver.waitGone('Saved.')
      await clickTextNative(driver.page, 'Block')
      await driver.waitText(/Saved.|Blocked./, { timeout: 30_000 })
      await driver.waitGone('Saved.')
    } else throw new Error(`no Block button (have: ${JSON.stringify(blockButtons).slice(0, 200)})`)
    await driver.page.keyboard.press('Escape')
    await spanBtn.waitFor({ timeout: 30_000 })
    await spanBtn.click()
    await driver.waitText('Remove')
    await driver.page.getByRole('button', { name: 'Remove' }).click()
    await driver.page.waitForTimeout(1500)
    const confirm = driver.page.getByRole('button', { name: /confirm|delete|yes/i }).first()
    if (await confirm.count() > 0) await confirm.click()
    await driver.page.locator('[data-available-key]').first().waitFor({ state: 'detached', timeout: 30_000 })
    const spans = await sql<{ n: number }>(`SELECT count(*) AS n FROM provider_availability_once WHERE provider_id = (SELECT id FROM providers WHERE user_id = (SELECT id FROM users WHERE phone = $1))`, ['+1' + phone])
    return `grid: added, edited, stale-save refused, blocked a slot, removed the span (${spans[0]?.n ?? '?'} spans left)`
  },
}
