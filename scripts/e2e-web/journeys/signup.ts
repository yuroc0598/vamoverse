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
  try {
    await driver.waitText(C.codeSubtitle.split('{')[0].trim(), 10_000)
  } catch {
    await driver.waitText(/wait a few seconds/i, { timeout: 10_000 })
    await driver.page.waitForTimeout(15000)
    await driver.clickText('button', C.sendCode)
    await driver.waitText(C.codeSubtitle.split('{')[0].trim(), 30_000)
  }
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
  await driver.waitText(O.bringTitle, 30_000)
  const roleLabel = role === 'play' ? O.rolePlayer : role === 'coach' ? O.roleCoach : O.roleParent
  await driver.page.getByText(roleLabel, { exact: true }).first().click()
  await driver.page.getByText(O.adult, { exact: false }).first().click()
  await driver.clickText('button', O.continue)
  await driver.waitText(O.aboutTitle, 30_000)
  await driver.fillLabel(O.nameLabel, unique)
  if (role === 'play') {
    await driver.page.getByText(O.levelBeginner, { exact: true }).first().click()
  }
  await driver.clickText('button', O.continue)
  if (role === 'parent') {
    await driver.waitText(O.kidsTitle, 30_000)
    for (const [i, kid] of kids.entries()) {
      await driver.clickText('button', i === 0 ? O.addKid : O.addAnotherKid)
      await driver.page.getByLabel(O.kidFirstName, { exact: true }).fill(kid)
      await driver.page.getByLabel(O.kidBirthYear, { exact: true }).selectOption('2016')
      await driver.clickText('button', O.addButton)
      await driver.page.getByRole('checkbox', { name: new RegExp(`I can manage ${kid.split(' ')[0]}`, 'i') }).first().check()
    }
    await driver.clickText('button', O.continue)
  }
  if (role === 'play') {
    await driver.waitText(O.goalsTitle, 30_000)
    await driver.page.getByText(O.goalFit, { exact: true }).first().click()
    await driver.clickText('button', O.continue)
  }
  if (role !== 'coach') {
    await driver.waitText(O.nextTitle, 30_000)
    await driver.page.getByText(O.nextChat, { exact: true }).first().click()
  }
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
