import { sql, type Driver } from '../browser'
import { formatDateTime, formatTime } from '@/lib/time'
import { waitShown, type Journey } from './types'
import { signin, signup } from './signup'

const pad = (n: number) => String(n).padStart(2, '0')
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

async function passwordSignin(page: import('playwright-core').Page, baseUrl: string, phone: string): Promise<void> {
  await page.goto(`${baseUrl}/login`, { waitUntil: 'domcontentloaded' })
  await page.getByLabel('Phone number').first().fill(phone)
  await page.getByLabel('Password').first().fill('e2e-test-pass')
  await page.getByRole('button', { name: 'Sign in' }).first().click()
  await page.waitForFunction(() => !location.pathname.startsWith('/login'), { timeout: 30_000 })
}

async function backToList(driver: Driver, way: 'arrow' | 'browser', words: string): Promise<void> {
  if (way === 'arrow') await driver.page.locator('[data-log="thread.back"]').first().click()
  else await driver.page.goBack()
  await driver.page.waitForURL(/\/messages$/, { timeout: 30_000 })
  const first = driver.page.locator('main a[data-log="chat.open"]').first()
  let seen = ''
  for (let i = 0; i < 50; i++) {
    seen = (await first.innerText()).replace(/\s+/g, ' ').trim()
    if (seen.includes(words) && await first.getByText(/^\d+$/).count() === 0) return
    await driver.page.waitForTimeout(100)
  }
  throw new Error(`after going back by the ${way} the first chat says "${seen}", its last message is "${words}" and it was read`)
}

export const chatJourney: Journey = {
  name: 'chat write, live reply, pin, mute, unread',
  run: async (driver, world) => {
    const coachPhone = process.env.E2E_PHONE_J ?? '4155550110'
    const playerPhone = process.env.E2E_PHONE_K ?? '4155550111'
    await signup(driver, world, coachPhone, 'E2E Coach', 'coach')
    await sql(`UPDATE providers SET safety_status = 'verified', pay_setup_at = now(), takes_cash = false, venmo_handle = 'E2ECoach' WHERE user_id = (SELECT id FROM users WHERE phone = $1)`, ['+1' + coachPhone])
    const day = new Date(Date.now() + 24 * 3600_000)
    await driver.goto(`${world.baseUrl}/offerings/new`)
    await driver.page.getByText('Group lesson', { exact: true }).first().click()
    await driver.fillLabel('Title', 'E2E Lesson')
    await driver.fillLabel('Date', ymd(day))
    await driver.fillLabel('Start time', '10:00')
    await driver.fillLabel(/Price/, '30')
    await driver.fillLabel(/Players per lesson/, '2')
    await driver.fillLabel('Location', 'E2E Courts')
    await driver.page.evaluate("(() => { const setRange = (label, value) => { const input = document.querySelector('input[type=\"range\"][aria-label=\"' + label + '\"]'); if (!input) throw new Error('no range ' + label); const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set; setter.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); }; setRange('Minimum age', '6'); setRange('Maximum age', '18'); })()")
    await driver.clickText('button', 'Publish')
    await driver.page.waitForFunction(() => !location.pathname.endsWith('/offerings/new'), { timeout: 30_000 })
    let sessionId = driver.page.url().match(/ses_[A-Za-z0-9]+/)?.[0] ?? ''
    if (!sessionId) {
      const offeringId = driver.page.url().match(/off_[A-Za-z0-9]+/)?.[0] ?? ''
      const sessions = await sql<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1`, [offeringId])
      if (!sessions.length) throw new Error('no session created for the offering')
      sessionId = sessions[0].id
    }
    await signup(driver, world, playerPhone, 'E2E Parent', 'parent', ['Ava Rios', 'Leo Rios'])
    const kids = await sql<{ id: string }>(`SELECT p.id FROM players p WHERE p.guardian_user_id = (SELECT id FROM users WHERE phone = $1) ORDER BY p.created_at`, ['+1' + playerPhone])
    if (kids.length < 2) throw new Error('junior players missing')
    const booked = await driver.page.evaluate(async ({ baseUrl, sessionId, kidIds }) => {
      const res = await fetch(`${baseUrl}/v1/bookings`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'Idempotency-Key': `e2e-${Date.now()}-c1d2e3f4` },
        body: JSON.stringify({ sessionId, playerIds: kidIds }),
      })
      return { status: res.status, body: await res.text() }
    }, { baseUrl: world.baseUrl, sessionId, kidIds: kids.map((k) => k.id) })
    if (booked.status !== 200 && booked.status !== 201) throw new Error(`book via API failed: ${booked.status} ${booked.body.slice(0, 120)}`)
    await signin(driver, world, coachPhone)
    await driver.goto(`${world.baseUrl}/sessions/${sessionId}`)
    await driver.clickText('button', /message group/i)
    await driver.page.waitForFunction(() => /\/messages\//.test(location.pathname), { timeout: 30_000 })
    const threadUrl = driver.page.url()
    const threadId = threadUrl.match(/\/messages\/([^?/]+)/)?.[1] ?? ''
    const box = driver.page.getByRole('textbox').last()
    await box.fill('Coach here, welcome.')
    await driver.page.getByRole('button', { name: /send/i }).first().click()
    await waitShown(driver, 'Coach here, welcome.')
    const browser = driver.page.context().browser()
    if (!browser) throw new Error('no browser handle for a second context')
    const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } })
    const p2 = await ctx2.newPage()
    await passwordSignin(p2, world.baseUrl, playerPhone)
    await p2.goto(threadUrl, { waitUntil: 'domcontentloaded' })
    await p2.waitForFunction((t) => document.body.innerText.includes(t as string), 'Coach here, welcome.', { timeout: 30_000 })
    await p2.getByRole('textbox').last().fill('Player here, thanks!')
    await p2.getByRole('button', { name: /send/i }).first().click()
    await p2.getByText('Player here, thanks!').first().waitFor({ timeout: 30_000 })
    await driver.waitText('Player here, thanks!', { timeout: 30_000 })
    const pinnableCount = await driver.page.evaluate(() => document.querySelectorAll('li[data-msg][data-cm]').length)
    let pinNote = 'pin unavailable (direct thread, details refuse non-group kinds)'
    if (pinnableCount > 0) {
      const playerMsg = driver.page.locator('li[data-msg]', { hasText: 'Player here, thanks!' }).first()
      await playerMsg.click({ button: 'right' })
      await driver.clickText('button', /pin/i)
      await driver.page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => undefined)
      await playerMsg.click({ button: 'right' })
      await driver.waitText('Unpin', { timeout: 30_000 })
      await driver.page.keyboard.press('Escape')
      pinNote = 'pinned, menu shows Unpin'
    }
    const rows = await sql<{ n: number }>(`SELECT count(*) AS n FROM messages WHERE conversation_id = $1`, [threadId])
    await driver.goto(`${world.baseUrl}/offerings/new`)
    await driver.fillLabel('Title', 'E2E Solo')
    await driver.fillLabel('Date', ymd(day))
    await driver.fillLabel('Start time', '14:00')
    await driver.page.getByRole('checkbox', { name: /free/i }).first().check()
    await driver.fillLabel('Location', 'E2E Courts')
    await driver.clickText('button', 'Publish')
    await driver.page.waitForFunction(() => !location.pathname.endsWith('/offerings/new'), { timeout: 30_000 })
    const soloId = driver.page.url().match(/ses_[A-Za-z0-9]+/)?.[0] ?? ''
    if (!soloId) throw new Error('no solo session created')
    await signin(driver, world, playerPhone)
    await sql(`UPDATE players SET ntrp = 3.0 WHERE user_id = (SELECT id FROM users WHERE phone = $1)`, ['+1' + playerPhone])
    const soloBooked = await driver.page.evaluate(async ({ baseUrl, soloId }) => {
      const res = await fetch(`${baseUrl}/v1/bookings`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'Idempotency-Key': `e2e-${Date.now()}-d4e5f6a7` },
        body: JSON.stringify({ sessionId: soloId }),
      })
      return { status: res.status, body: await res.text() }
    }, { baseUrl: world.baseUrl, soloId })
    if (soloBooked.status !== 200 && soloBooked.status !== 201) throw new Error(`solo book failed: ${soloBooked.status} ${soloBooked.body.slice(0, 120)}`)
    const solo = (await sql<{ startsAt: string; timezone: string }>(`SELECT s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1`, [soloId]))[0]
    const when = `${formatDateTime(solo.startsAt, solo.timezone, { hour: undefined, minute: undefined })} at ${formatTime(solo.startsAt, solo.timezone).replace(/[\u202f\u00a0]/g, ' ').replace(':00 ', ' ')}`
    const bookedLine = `E2E booked a private lesson for ${when}.`
    await signin(driver, world, coachPhone)
    await driver.goto(`${world.baseUrl}/messages`)
    await driver.page.getByText(bookedLine).first().click()
    await driver.page.waitForFunction(() => /\/messages\//.test(location.pathname), { timeout: 30_000 })
    const directUrl = driver.page.url()
    const directId = directUrl.match(/\/messages\/([^?/]+)/)?.[1] ?? ''
    await driver.goto(`${world.baseUrl}/messages/${directId}/info`)
    await driver.waitText('Mute', { timeout: 30_000 })
    const mute = driver.page.getByRole('switch', { name: /mute/i }).first()
    await mute.waitFor({ timeout: 30_000 })
    if ((await mute.getAttribute('aria-checked')) !== 'true') await mute.click()
    for (let i = 0; i < 15; i++) {
      await driver.page.waitForTimeout(1000)
      if ((await mute.getAttribute('aria-checked').catch(() => null)) === 'true') break
    }
    if ((await mute.getAttribute('aria-checked').catch(() => null)) !== 'true') throw new Error('mute switch did not flip')
    await driver.page.reload()
    const reloaded = driver.page.getByRole('switch', { name: /mute/i }).first()
    await reloaded.waitFor({ timeout: 30_000 })
    if ((await reloaded.getAttribute('aria-checked')) !== 'true') throw new Error('mute did not stick')
    await driver.goto(`${world.baseUrl}/messages`)
    await p2.getByRole('textbox').last().fill('One more thing')
    await p2.getByRole('button', { name: /send/i }).first().click()
    await p2.getByText('One more thing').first().waitFor({ timeout: 30_000 })
    await driver.page.reload()
    const threadRow = driver.page.locator('li', { hasText: 'One more thing' }).first()
    await threadRow.waitFor({ timeout: 30_000 })
    await threadRow.getByText(/^\d+$/).first().waitFor({ timeout: 30_000 })
    await ctx2.close()
    for (const [way, words] of [['arrow', 'One more thing'], ['arrow', 'Read and answered'], ['browser', 'Answered once more']] as const) {
      await driver.page.locator('main a[data-log="chat.open"]', { hasText: 'E2E Lesson' }).first().click()
      await driver.page.waitForURL(/\/messages\/cnv/, { timeout: 30_000 })
      if (words !== 'One more thing') {
        await driver.page.getByRole('textbox').last().fill(words)
        await driver.page.getByRole('button', { name: /send/i }).first().click()
      }
      await waitShown(driver, words)
      await backToList(driver, way, words)
    }
    return `class thread ${threadId}: coach+player messages live both ways, ${pinNote}, booking thread muted and persisted, unread arrived on list, the list is up to date after going back, ${rows[0]?.n ?? '?'} messages in db`
  },
}
