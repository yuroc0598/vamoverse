import { sql } from '../browser'
import type { Journey } from './types'
import { signin, signup } from './signup'

const pad = (n: number) => String(n).padStart(2, '0')
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

export const coachJourney: Journey = {
  name: 'coach lesson, approve, mark paid, group chat',
  run: async (driver, world) => {
    const coachPhone = process.env.E2E_PHONE_H ?? '4155550108'
    const playerPhone = process.env.E2E_PHONE_I ?? '4155550109'
    await signup(driver, world, coachPhone, 'E2E Coach', 'coach')
    await sql(`UPDATE providers SET safety_status = 'verified', pay_setup_at = now(), takes_cash = false, venmo_handle = 'E2ECoach' WHERE user_id = (SELECT id FROM users WHERE phone = $1)`, ['+1' + coachPhone])
    const day = new Date(Date.now() + 24 * 3600_000)
    await driver.goto(`${world.baseUrl}/offerings/new`)
    await driver.fillLabel('Title', 'E2E Lesson')
    await driver.fillLabel('Date', ymd(day))
    await driver.fillLabel('Start time', '10:00')
    await driver.fillLabel(/Price/, '30')
    await driver.fillLabel('Location', 'E2E Courts')
    await driver.clickText('button', 'Publish')
    await driver.page.waitForFunction(() => !location.pathname.endsWith('/offerings/new'), { timeout: 30_000 })
    let sessionId = driver.page.url().match(/ses_[A-Za-z0-9]+/)?.[0] ?? ''
    if (!sessionId) {
      const offeringId = driver.page.url().match(/off_[A-Za-z0-9]+/)?.[0] ?? ''
      const sessions = await sql<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1`, [offeringId])
      if (!sessions.length) throw new Error('no session created for the offering')
      sessionId = sessions[0].id
    }
    await signup(driver, world, playerPhone, 'E2E Player', 'play')
    const booked = await driver.page.evaluate(async ({ baseUrl, sessionId }) => {
      const res = await fetch(`${baseUrl}/v1/bookings`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'Idempotency-Key': `e2e-${Date.now()}-a1b2c3d4` },
        body: JSON.stringify({ sessionId, method: 'venmo' }),
      })
      return { status: res.status, body: await res.text() }
    }, { baseUrl: world.baseUrl, sessionId })
    if (booked.status !== 200 && booked.status !== 201) throw new Error(`book via API failed: ${booked.status} ${booked.body.slice(0, 160)}`)
    const bookingId = (booked.body.match(/bkg_[A-Za-z0-9]+/) ?? [])[0] ?? ''
    if (!bookingId) throw new Error(`no booking id in ${booked.body.slice(0, 160)}`)
    const sent = await driver.page.evaluate(async ({ baseUrl, bookingId }) => {
      const res = await fetch(`${baseUrl}/v1/bookings/${bookingId}/mark-sent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'Idempotency-Key': `e2e-${Date.now()}-e5f6a7b8` },
        body: JSON.stringify({ method: 'venmo' }),
      })
      return { status: res.status, body: await res.text() }
    }, { baseUrl: world.baseUrl, bookingId })
    if (sent.status !== 200 && sent.status !== 201) throw new Error(`mark-sent via API failed: ${sent.status} ${sent.body.slice(0, 160)}`)
    await signin(driver, world, coachPhone)
    await driver.goto(`${world.baseUrl}/sessions/${sessionId}`)
    const approve = driver.page.getByRole('button', { name: 'Approve' }).first()
    if (await approve.isVisible().catch(() => false)) {
      await approve.click()
      await driver.page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => undefined)
    }
    await driver.page.reload()
    const gotIt = driver.page.getByRole('button', { name: /got it|mark.*paid|received/i }).first()
    await gotIt.waitFor({ timeout: 30_000 })
    await gotIt.dblclick()
    await driver.page.getByRole('button', { name: 'Venmo' }).last().click().catch(() => undefined)
    await driver.page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => undefined)
    let paid: { status: string; payment: string; price: number }[] = []
    for (let i = 0; i < 15 && (paid[0]?.payment !== 'paid_external'); i++) {
      await driver.page.waitForTimeout(2000)
      paid = await sql<{ status: string; payment: string; price: number }>(`SELECT status, payment_status AS payment, price_cents AS price FROM bookings WHERE id = $1`, [bookingId])
    }
    if (!paid.length || paid[0].payment !== 'paid_external' || Number(paid[0].price) !== 3000) throw new Error(`booking not paid in full: ${JSON.stringify(paid)}`)
    await driver.goto(`${world.baseUrl}/messages/new-group`)
    await driver.waitText(/connections|members|people/i, { timeout: 30_000 })
    const member = driver.page.getByText('E2E Player').first()
    if (!(await member.isVisible().catch(() => false))) throw new Error('player is not among group connections')
    await member.click()
    const next = driver.page.getByRole('button', { name: /next|continue|create/i }).first()
    await next.click()
    await driver.fillLabel('Group name', 'E2E Lesson Group')
    await driver.clickText('button', /create group/i)
    await driver.page.waitForFunction(() => /\/messages\//.test(location.pathname) && !location.pathname.includes('new-group'), { timeout: 30_000 })
    const threadUrl = driver.page.url()
    const threadId = threadUrl.match(/\/messages\/([^?/]+)/)?.[1] ?? ''
    const box = driver.page.getByRole('textbox').last()
    await box.fill('First lesson is Thursday, bring water.')
    await driver.page.getByRole('button', { name: /send/i }).first().click()
    await driver.waitText('First lesson is Thursday, bring water.', { timeout: 30_000 })
    await signin(driver, world, playerPhone)
    await driver.goto(threadUrl)
    await driver.waitText('First lesson is Thursday, bring water.', { timeout: 30_000 })
    const box2 = driver.page.getByRole('textbox').last()
    await box2.fill('See you there!')
    await driver.page.getByRole('button', { name: /send/i }).first().click()
    await driver.waitText('See you there!', { timeout: 30_000 })
    return `lesson approved + $30 Venmo paid (booking ${bookingId}); group thread ${threadId} with 2 messages`
  },
}
