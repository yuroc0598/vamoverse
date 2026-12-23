import { AUTH_FLOW_COPY as C, ONBOARDING_COPY as O } from '@/lib/format'
import type { Driver } from '../browser'
import type { Journey, World } from './types'

async function forget(driver: Driver): Promise<void> {
  await driver.page.goto('about:blank')
  await driver.page.context().clearCookies()
}

export async function signup(driver: Driver, world: World, phone: string, name: string, role: 'play' | 'coach' | 'parent', kids: string[] = []): Promise<void> {
  const tag = phone.slice(-4)
  const unique = `${name} ${tag}`
  await forget(driver)
  await driver.goto(`${world.baseUrl}/login`)
  await driver.clickText('button', C.signUp)
  await driver.fillLabel(C.phoneLabel, phone)
  await driver.clickText('button', C.sendCode)
  await driver.waitText(C.codeSubtitle.split('{')[0].trim())
  await driver.fillLabel(C.codeLabel, '000000')
  await driver.clickText('button', C.verify)
  await driver.fillLabel(C.nameLabel, unique)
  await driver.fillLabel(C.passwordLabel, 'e2e-test-pass')
  for (let i = 0; i < 2; i++) {
    const nameValue = await driver.page.getByLabel(C.nameLabel).first().inputValue().catch(() => '')
    const passValue = await driver.page.getByLabel(C.passwordLabel).first().inputValue().catch(() => '')
    if (nameValue === unique && passValue === 'e2e-test-pass') break
    await driver.page.getByLabel(C.nameLabel).first().fill(unique)
    await driver.page.getByLabel(C.passwordLabel).first().fill('e2e-test-pass')
  }
  await driver.clickText('button', C.createAccount)
  await driver.waitText(O.title, 30_000)
  await driver.fillLabel(O.nameLabel, unique)
  await driver.page.getByText(O.adult, { exact: false }).first().click()
  if (role === 'play') {
    await driver.page.getByText(O.plays, { exact: false }).first().click()
    await driver.fillLabel('NTRP', '3.0')
  } else if (role === 'coach') {
    await driver.page.getByText(O.coach, { exact: false }).first().click()
  } else {
    await driver.page.getByText(O.kids, { exact: false }).first().click()
    for (const [i, kid] of kids.entries()) {
      if (i > 0) await driver.clickText('button', O.addKid)
      await driver.page.getByLabel(O.kidName, { exact: true }).nth(i).fill(kid)
      await driver.page.getByLabel(O.kidBirth, { exact: true }).nth(i).fill('2016-05-01')
      await driver.page.getByLabel('Level', { exact: true }).nth(i).selectOption({ index: 1 })
    }
    for (const kid of kids) {
      await driver.page.getByRole('checkbox', { name: new RegExp(`I.m ${kid.split(' ')[0]}.s parent`) }).first().check()
    }
  }
  await driver.clickText('button', O.continue)
  await driver.page.waitForFunction(() => !location.pathname.startsWith('/onboarding'), { timeout: 30_000 })
  if (/onboarding|login/.test(driver.page.url())) throw new Error(`stuck on ${driver.page.url()}`)
}

export async function signin(driver: Driver, world: World, phone: string): Promise<void> {
  await forget(driver)
  await driver.goto(`${world.baseUrl}/login`)
  await driver.fillLabel(C.phoneLabel, phone)
  await driver.fillLabel(C.passwordLabel, 'e2e-test-pass')
  await driver.clickText('button', C.signIn)
  await driver.page.waitForFunction(() => !location.pathname.startsWith('/login'), { timeout: 30_000 })
}

export const signupJourney: Journey = {
  name: 'sign up with a phone code, onboarding and level',
  run: async (driver, world) => {
    await driver.goto(`${world.baseUrl}/login`)
    const ready = await driver.page.evaluate(async ({ baseUrl }) => {
      const res = await fetch(`${baseUrl}/api/ready`)
      return { status: res.status, json: await res.json().catch(() => null) as { ready?: boolean; throughWebsite?: boolean } | null }
    }, { baseUrl: world.baseUrl })
    if (ready.status !== 200 || ready.json?.ready !== true || ready.json?.throughWebsite !== true) throw new Error(`website is not ready: ${ready.status} ${JSON.stringify(ready.json)}`)
    await signup(driver, world, process.env.E2E_PHONE_A ?? '4155550101', 'E2E Player', 'play')
    return `signed up, landed on ${driver.page.url()} (the website reaches a ready server)`
  },
}
