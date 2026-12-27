import { sql } from '../browser'
import { GATEWAY_DOWN, pressToSave, type Journey } from './types'
import { signup } from './signup'

const COURTS = '**/v1/coach/courts'

export const unclearJourney: Journey = {
  name: 'a save whose answer got lost is not made twice',
  run: async (driver, world) => {
    const phone = process.env.E2E_PHONE_M ?? '4155550121'
    await signup(driver, world, phone, 'E2E Courts', 'coach')
    await driver.goto(`${world.baseUrl}/calendar/courts`)
    const saved = async () => (await sql<{ name: string }>(`SELECT name FROM courts JOIN providers ON providers.id = courts.provider_id JOIN users ON users.id = providers.user_id WHERE users.phone = $1 ORDER BY courts.created_at`, [`+1${phone}`])).map((court) => court.name)
    const expectSaved = async (...names: string[]) => {
      const now = await saved()
      if (JSON.stringify(now) !== JSON.stringify(names)) throw new Error(`expected ${JSON.stringify(names)}, the database has ${JSON.stringify(now)}`)
    }
    await driver.clickText('button', '+ Add a court')
    await driver.fillLabel(/Court name/, 'Lost answer')
    const before = driver.issues.length
    await driver.page.route(COURTS, async (route) => {
      await route.fetch()
      await route.abort('connectionreset')
    }, { times: 1 })
    await driver.clickText('button', /^Add a court$/)
    await driver.waitText('Something went wrong')
    await expectSaved('Lost answer')
    driver.issues.splice(before)
    await pressToSave(driver, /^Add a court$/, '/v1/coach/courts')
    await driver.waitText('Court saved')
    await expectSaved('Lost answer')

    await driver.clickText('button', '+ Add a court')
    await driver.fillLabel(/Court name/, 'Server away')
    const [status, body] = GATEWAY_DOWN.split(/ (.*)/)
    await driver.page.route(COURTS, (route) => route.fulfill({ status: Number(status), contentType: 'text/plain', body }), { times: 1 })
    driver.allowOnce('/v1/coach/courts', 500)
    driver.allowOnce('/v1/coach/courts', 500)
    await driver.waitGone('Something went wrong')
    await driver.clickText('button', /^Add a court$/)
    await driver.waitText('Something went wrong. Please try again.')
    await pressToSave(driver, /^Add a court$/, '/v1/coach/courts')
    await expectSaved('Lost answer', 'Server away')

    await driver.clickText('button', '+ Add a court')
    await driver.fillLabel(/Court name/, 'Nobody knows')
    await driver.page.route(COURTS, async (route) => {
      await route.fetch()
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'We can’t tell if this went through. Check before you try again.', details: { reason: 'outcome_unknown' } } }) })
    }, { times: 1 })
    driver.allowOnce('/v1/coach/courts', 500)
    driver.allowOnce('/v1/coach/courts', 500)
    await driver.clickText('button', /^Add a court$/)
    await driver.waitText('We can’t tell if this went through')
    await expectSaved('Lost answer', 'Server away', 'Nobody knows')
    await driver.clickText('button', /^Add a court$/)
    await driver.waitText('Send it again?')
    await driver.clickText('button', 'Back')
    await driver.waitGone('Send it again?')
    await expectSaved('Lost answer', 'Server away', 'Nobody knows')
    await driver.clickText('button', /^Add a court$/)
    await driver.waitText('Send it again?')
    await pressToSave(driver, 'Send again', '/v1/coach/courts')
    await expectSaved('Lost answer', 'Server away', 'Nobody knows', 'Nobody knows')
    return 'one court after a lost answer; a second one only after "Send again"'
  },
}
