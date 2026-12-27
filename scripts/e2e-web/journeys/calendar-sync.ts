import type { Driver } from '../browser'
import type { Journey, World } from './types'
import { signup } from './signup'

const DOUBLE = process.env.CALENDAR_DOUBLE_URL ?? 'http://127.0.0.1:8471'

interface CallEntry {
  path: string
}

interface DoubleState {
  events: Record<string, number>
}

async function doubleJson(path: string, init?: RequestInit): Promise<unknown> {
  let answered: Response
  try {
    answered = await fetch(`${DOUBLE}${path}`, init)
  } catch {
    throw new Error(`the calendar double is not up at ${DOUBLE} (kit 4.8 caldouble.sh starts it)`)
  }
  if (!answered.ok) throw new Error(`double ${path} answered ${answered.status}`)
  return answered.json() as Promise<unknown>
}

async function providerHits(provider: string): Promise<number> {
  const log = (await doubleJson('/calls')) as { calls: CallEntry[] }
  return log.calls.filter((c) => c.path.startsWith(`/${provider}/`) && !c.path.endsWith('/consent')).length
}

async function eventCount(provider: string, ref: string): Promise<number> {
  const state = (await doubleJson('/admin/state')) as Record<string, DoubleState>
  return state[provider].events[ref] ?? 0
}

async function connectGoogle(driver: Driver, world: World, start: string): Promise<void> {
  await driver.goto(`${world.baseUrl}/settings/calendar`)
  await driver.page.getByRole('button', { name: 'Connect Google Calendar' }).click()
  await driver.waitText(/Vamoverse wants to/, { timeout: 30_000 })
  await driver.page.getByRole('button', { name: 'Allow' }).click()
  await driver.waitText('Choose a calendar', { timeout: 30_000 })
  await driver.waitText('Your lessons and bookings are added to the calendar you pick.', { timeout: 30_000 })
  if ((await driver.page.getByText(start, { exact: true }).count()) === 0) throw new Error(`${start} is not offered`)
  if ((await driver.page.getByText('Holidays', { exact: true }).count()) !== 0) throw new Error('Holidays must not be offered')
  await driver.page.getByRole('button', { name: start }).click()
  await driver.waitText('Calendar connected.', { timeout: 30_000 })
  await driver.waitText(`Connected · ${start}`, { timeout: 30_000 })
}

export const calendarSyncJourney: Journey = {
  name: 'calendar sync google connect choose disconnect',
  run: async (driver, world) => {
    await doubleJson('/admin/reset', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } })
    const phone = process.env.E2E_PHONE_CAL ?? '4155550142'
    await signup(driver, world, phone, 'E2E Coach', 'coach')
    await driver.goto(`${world.baseUrl}/settings/calendar`)
    await driver.waitText('Google Calendar', { timeout: 30_000 })
    const body = await driver.text()
    if (!body.includes('Not connected')) throw new Error('fresh rows must say Not connected')
    if (!body.includes('Private calendar link')) throw new Error('the private link section is missing')
    if ((await providerHits('google')) !== 0 || (await providerHits('outlook')) !== 0) throw new Error('opening the page must not call the providers')
    await connectGoogle(driver, world, 'Tennis')
    const tennis = await eventCount('google', 'tennis-g1')
    const personal = await eventCount('google', 'primary')
    if (personal !== 0) throw new Error('nothing belongs in Personal')
    if ((await providerHits('google')) === 0) throw new Error('choosing must call the provider')
    await driver.page.locator('li', { hasText: 'Google Calendar' }).getByRole('button', { name: 'Disconnect' }).click()
    await driver.waitText('Disconnect calendar?', { timeout: 30_000 })
    await driver.page.getByRole('alertdialog').getByRole('button', { name: 'Disconnect' }).click()
    await driver.waitText('Calendar disconnected.', { timeout: 30_000 })
    await driver.waitText('Not connected', { timeout: 30_000 })
    if ((await eventCount('google', 'tennis-g1')) !== 0) throw new Error('disconnect must empty Tennis')
    await connectGoogle(driver, world, 'Personal')
    return `connected Tennis (${tennis} events), disconnected clean, connected Personal`
  },
}
