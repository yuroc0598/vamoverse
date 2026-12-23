import { sql } from '../browser'
import type { Journey } from './types'
import { signin, signup } from './signup'

const pad = (n: number) => String(n).padStart(2, '0')
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

export const bookingJourney: Journey = {
  name: 'book a lesson, pay by Venmo, cancel',
  run: async (driver, world) => {
    const coachPhone = process.env.E2E_PHONE_F ?? '4155550106'
    const playerPhone = process.env.E2E_PHONE_G ?? '4155550107'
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
    const landed = driver.page.url()
    let sessionId = landed.match(/ses_[A-Za-z0-9]+/)?.[0] ?? ''
    if (!sessionId) {
      const offeringId = landed.match(/off_[A-Za-z0-9]+/)?.[0] ?? ''
      const sessions = await sql<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1`, [offeringId])
      if (!sessions.length) throw new Error('no session created for the offering')
      sessionId = sessions[0].id
    }
    await signup(driver, world, playerPhone, 'E2E Player', 'play')
    await driver.goto(`${world.baseUrl}/s/${sessionId}`)
    await driver.waitText('Book your spot')
    const bookButton = driver.page.getByRole('button', { name: 'Book' }).first()
    await bookButton.dblclick()
    await driver.page.waitForURL(/\/b\//, { timeout: 30_000 })
    await driver.page.waitForFunction(() => document.cookie.includes('tz_saved='), { timeout: 30_000 }).catch(() => undefined)
    const bookingUrl = driver.page.url()
    const bookingId = bookingUrl.match(/bkg_[A-Za-z0-9]+/)?.[0] ?? ''
    const paidButton = driver.page.getByRole('button', { name: /sent it|i paid|mark.*sent/i }).first()
    await paidButton.dblclick()
    await driver.waitText(/sent|waiting|received/i, { timeout: 30_000 })
    await signin(driver, world, coachPhone)
    await driver.goto(`${world.baseUrl}/sessions/${sessionId}`)
    const approve = driver.page.getByRole('button', { name: 'Approve' }).first()
    if (await approve.isVisible().catch(() => false)) {
      await approve.click()
      await driver.waitText(/confirmed|approved|booked/i, { timeout: 30_000 }).catch(() => undefined)
    }
    const gotIt = driver.page.getByRole('button', { name: /got it|mark.*paid|received/i }).first()
    await gotIt.waitFor({ timeout: 30_000 })
    if (await gotIt.isVisible().catch(() => false)) {
      await gotIt.click()
      await driver.page.getByRole('button', { name: 'Venmo' }).last().click()
      await driver.page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => undefined)
    }
    let paid: { status: string; payment: string; price: number }[] = []
    for (let i = 0; i < 15 && (paid[0]?.payment !== 'paid_external'); i++) {
      await driver.page.waitForTimeout(2000)
      paid = await sql<{ status: string; payment: string; price: number }>(`SELECT status, payment_status AS payment, price_cents AS price FROM bookings WHERE id = $1`, [bookingId])
    }
    if (!paid.length || paid[0].payment !== 'paid_external' || Number(paid[0].price) !== 3000) throw new Error(`booking not paid in full: ${JSON.stringify(paid)}`)
    await signin(driver, world, playerPhone)
    await driver.goto(bookingUrl)
    await driver.clickText('button', /can.t make it/i)
    await driver.clickText('button', 'Cancel')
    await driver.clickText('button', 'Cancel')
    await driver.waitText(/cancelled/i, { timeout: 30_000 })
    const cancelled = await sql<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [bookingId])
    if (!cancelled.length || !/cancel/.test(cancelled[0].status)) throw new Error(`booking not cancelled: ${JSON.stringify(cancelled)}`)
    return `lesson booked + $30 Venmo paid + cancelled (booking ${bookingId})`
  },
}
