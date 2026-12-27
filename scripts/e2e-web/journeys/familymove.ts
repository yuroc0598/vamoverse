import { sql } from '../browser'
import { formatTime } from '@/lib/time'
import { waitShown, type Journey } from './types'
import { signin, signup } from './signup'

const pad = (n: number) => String(n).padStart(2, '0')
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

export const familyMoveJourney: Journey = {
  name: 'coach moves a class now, family sees it in chat and to do',
  run: async (driver, world) => {
    const coachPhone = process.env.E2E_PHONE_T ?? '4155550128'
    const parentPhone = process.env.E2E_PHONE_U ?? '4155550129'
    await signup(driver, world, coachPhone, 'E2E Coach', 'coach')
    await sql(`UPDATE providers SET safety_status = 'verified', pay_setup_at = now(), takes_cash = true WHERE user_id = (SELECT id FROM users WHERE phone = $1)`, ['+1' + coachPhone])
    const day = new Date(Date.now() + 24 * 3600_000)
    await driver.goto(`${world.baseUrl}/offerings/new`)
    await driver.page.getByText('Group lesson', { exact: true }).first().click()
    await driver.fillLabel('Title', 'E2E Class')
    await driver.fillLabel('Date', ymd(day))
    await driver.fillLabel('Start time', '10:00')
    await driver.fillLabel(/Price/, '30')
    await driver.fillLabel(/Players per lesson/, '4')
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
    await signup(driver, world, parentPhone, 'E2E Parent', 'parent', ['Ava Rios'])
    const kids = await sql<{ id: string }>(`SELECT p.id FROM players p WHERE p.guardian_user_id = (SELECT id FROM users WHERE phone = $1) ORDER BY p.created_at`, ['+1' + parentPhone])
    if (!kids.length) throw new Error('junior player missing')
    const booked = await driver.page.evaluate(async ({ baseUrl, sessionId, kidIds }) => {
      const res = await fetch(`${baseUrl}/v1/bookings`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'Idempotency-Key': `e2e-${Date.now()}-f1a2m3i4` },
        body: JSON.stringify({ sessionId, playerIds: kidIds }),
      })
      return { status: res.status, body: await res.text() }
    }, { baseUrl: world.baseUrl, sessionId, kidIds: kids.map((k) => k.id) })
    if (booked.status !== 200 && booked.status !== 201) throw new Error(`book via API failed: ${booked.status} ${booked.body.slice(0, 120)}`)
    await signin(driver, world, coachPhone)
    await driver.goto(`${world.baseUrl}/sessions/${sessionId}`)
    await driver.clickText('button', 'Move')
    const moved = new Date(Date.now() + 72 * 3600_000)
    await driver.fillLabel('New day', ymd(moved))
    await driver.fillLabel('New time', '14:00')
    await driver.waitText('is booked', { timeout: 30_000 })
    await driver.page.getByRole('button', { name: 'Choose a reason' }).click({ timeout: 15_000 })
    await driver.page.getByRole('option', { name: 'Court availability' }).click({ timeout: 15_000 })
    const moveAnswered = driver.page.waitForResponse((response) => response.url().endsWith('/v1/coach/move-now') && response.request().method() === 'POST', { timeout: 30_000 })
    await driver.clickText('button', 'Move now')
    const moveRes = await moveAnswered
    if (moveRes.status() >= 300) throw new Error(`Move now was answered with ${moveRes.status()}`)
    const outcome = await moveRes.json().catch(() => null) as { card?: { changeId?: string } } | null
    const changeId = outcome?.card?.changeId
    if (!changeId) throw new Error('move-now answer has no card.changeId')
    const rowId = `move:${changeId}`
    await driver.waitText(/moved/i, { timeout: 30_000 })
    const meta = (await sql<{ startsAt: string; endsAt: string; timezone: string }>(`SELECT s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1`, [sessionId]))[0]
    const tz = meta.timezone
    const newStart = new Date(meta.startsAt)
    const newEnd = new Date(meta.endsAt)
    const dayShort = (at: Date) => new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric' }).format(at)
    const timeOnly = (at: Date) => formatTime(at, tz).replace(':00 ', ' ')
    const rangeOf = (from: Date, to: Date) => {
      const [startHead, startTail] = timeOnly(from).split(' ')
      const endTail = timeOnly(to).split(' ')[1]
      return startTail && startTail === endTail ? `${startHead}–${timeOnly(to)}` : `${timeOnly(from)}–${timeOnly(to)}`
    }
    const newDay = dayShort(newStart)
    const newTime = rangeOf(newStart, newEnd)
    const oldDay = dayShort(day)
    const [{ bookingId }] = await sql<{ bookingId: string }>(`SELECT id AS "bookingId" FROM bookings WHERE session_id = $1 AND player_id = $2`, [sessionId, kids[0].id])
    await signin(driver, world, parentPhone)
    await driver.goto(`${world.baseUrl}/messages`)
    await driver.waitText(/moved|new time/i, { timeout: 30_000 })
    await waitShown(driver, newDay)
    await waitShown(driver, newTime)
    await driver.goto(`${world.baseUrl}/messages/todo`)
    await driver.waitText(/E2E Class for Ava/, { timeout: 30_000 })
    const row = driver.page.locator(`li[data-todo-row="${rowId}"]`)
    await row.waitFor({ timeout: 30_000 })
    await row.getByText(/E2E Class/, { exact: false }).waitFor({ timeout: 30_000 })
    await row.getByText(/for Ava/, { exact: false }).waitFor({ timeout: 30_000 })
    await row.locator('span.line-through', { hasText: oldDay }).waitFor({ timeout: 30_000 })
    await row.getByText(newDay, { exact: false }).waitFor({ timeout: 30_000 })
    await row.getByText(newTime, { exact: false }).waitFor({ timeout: 30_000 })
    await row.getByText('Court availability', { exact: false }).waitFor({ timeout: 30_000 })
    await row.getByRole('button', { name: 'OK', exact: true }).waitFor({ timeout: 30_000 })
    await row.getByRole('button', { name: /can.t make it/i }).waitFor({ timeout: 30_000 })
    const rowGone = () => driver.page.waitForFunction((rid) => {
      const li = document.querySelector(`li[data-todo-row="${rid}"]`)
      return !li || li.getAttribute('data-state') === 'done'
    }, rowId, { timeout: 30_000 })
    await row.getByRole('button', { name: 'OK', exact: true }).click({ timeout: 15_000 })
    await rowGone()
    await driver.goto(`${world.baseUrl}/messages/todo`)
    await driver.waitText(/To pay/, { timeout: 30_000 })
    await rowGone()
    const b = (await sql<{ status: string; paymentStatus: string; answeredAt: string | null; movedByCoach: boolean }>(`SELECT status, payment_status AS "paymentStatus", move_answered_at AS "answeredAt", moved_by_coach AS "movedByCoach" FROM bookings WHERE id = $1`, [bookingId]))[0]
    if (b.status !== 'confirmed') throw new Error(`booking is ${b.status} after OK, want confirmed`)
    if (b.paymentStatus !== 'due') throw new Error(`booking payment is ${b.paymentStatus} after OK, want due`)
    if (!b.answeredAt) throw new Error('booking move_answered_at not set after OK')
    if (b.movedByCoach !== true) throw new Error('booking moved_by_coach not true after OK')
    const s = (await sql<{ startsAt: string; status: string }>(`SELECT starts_at AS "startsAt", status FROM sessions WHERE id = $1`, [sessionId]))[0]
    if (s.status !== 'scheduled') throw new Error(`session is ${s.status} after OK, want scheduled`)
    const dayKey = (at: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
    if (dayKey(new Date(s.startsAt)) !== dayKey(moved)) throw new Error(`booking starts ${dayKey(new Date(s.startsAt))}, want ${dayKey(moved)}`)
    const atHour = Number(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hour12: false }).format(new Date(s.startsAt)))
    if (atHour !== 14) throw new Error(`booking starts at hour ${atHour}, want 14`)
    const [{ n }] = await sql<{ n: string }>(`SELECT count(*) AS n FROM payments WHERE booking_id = $1`, [bookingId])
    if (Number(n) !== 0) throw new Error(`${n} payments after move, want 0`)
    return 'class moved now, family sees it in chat and to do'
  },
}
