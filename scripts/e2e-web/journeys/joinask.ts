import { sql } from '../browser'
import { pressToSave, type Journey } from './types'
import { signin, signup } from './signup'

const pad = (n: number) => String(n).padStart(2, '0')
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

export const joinAskJourney: Journey = {
  name: 'ask to join a class with a court, coach lets in, one bill',
  run: async (driver, world) => {
    const coachPhone = process.env.E2E_PHONE_R ?? '4155550126'
    const playerPhone = process.env.E2E_PHONE_S ?? '4155550127'
    await signup(driver, world, coachPhone, 'E2E Coach', 'coach')
    await sql(`UPDATE providers SET safety_status = 'verified', pay_setup_at = now(), takes_cash = true WHERE user_id = (SELECT id FROM users WHERE phone = $1)`, ['+1' + coachPhone])
    await sql(`INSERT INTO courts (id, provider_id, name, sort_order) SELECT 'crt_e2e' || substr(md5(random()::text), 1, 12), providers.id, 'E2E Court', 0 FROM providers JOIN users ON users.id = providers.user_id WHERE users.phone = $1`, ['+1' + coachPhone])
    const day = new Date(Date.now() + 48 * 3600_000)
    await driver.goto(`${world.baseUrl}/offerings/new`)
    await driver.fillLabel('Title', 'E2E Class')
    await driver.fillLabel('Date', ymd(day))
    await driver.fillLabel('Start time', '10:00')
    await driver.fillLabel(/Price/, '30')
    await driver.waitText('E2E Court', { timeout: 30_000 })
    await driver.page.getByLabel('Level guide', { exact: true }).selectOption({ label: 'NTRP' })
    await driver.page.getByLabel('From', { exact: true }).first().fill('4.0')
    await driver.page.getByLabel('To', { exact: true }).first().fill('5.0')
    await driver.clickText('button', 'Publish')
    await driver.page.waitForFunction(() => !location.pathname.endsWith('/offerings/new'), { timeout: 30_000 })
    const landed = driver.page.url()
    const sessionId = landed.match(/ses_[A-Za-z0-9]+/)?.[0] ?? ''
    if (!sessionId) throw new Error('no session after publish')
    const courted = await sql<{ n: number }>(`SELECT COUNT(*)::int AS n FROM sessions JOIN offerings ON offerings.id = sessions.offering_id WHERE sessions.id = $1 AND offerings.court_id IS NOT NULL`, [sessionId])
    if (!courted[0]?.n) throw new Error('class has no court')
    await signup(driver, world, playerPhone, 'E2E Player', 'play')
    await driver.goto(`${world.baseUrl}/s/${sessionId}`)
    await driver.clickText('button', 'See booking options')
    await pressToSave(driver, 'Ask to join', '/v1/bookings')
    await driver.waitText(/asked|sent|waiting/i, { timeout: 30_000 })
    await signin(driver, world, coachPhone)
    await driver.goto(`${world.baseUrl}/messages/todo`)
    await driver.clickText('button', 'Accept')
    await driver.waitText(/is in/, { timeout: 30_000 })
    await driver.page.waitForTimeout(2000)
    if (!driver.page.url().includes('/messages/todo')) throw new Error(`todo page left: ${driver.page.url()}`)
    const bills = await sql<{ n: number; status: string }>(`SELECT COUNT(*)::int AS n, MAX(status) AS status FROM bookings JOIN players ON players.id = bookings.player_id JOIN users ON users.id = players.user_id WHERE users.phone = $1 AND bookings.session_id = $2`, ['+1' + playerPhone, sessionId])
    if (bills[0]?.n !== 1) throw new Error(`expected one bill, found ${bills[0]?.n}`)
    return `ask sent + let in on To do (page stays) + one ${bills[0].status} bill`
  },
}
