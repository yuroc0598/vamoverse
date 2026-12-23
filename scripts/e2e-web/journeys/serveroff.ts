import { GATEWAY_DOWN, type Journey } from './types'

export const serverOffJourney: Journey = {
  name: 'page with the server switched off',
  needsApiDown: true,
  expectsOutage: true,
  run: async (driver, world) => {
    await driver.goto(`${world.baseUrl}/login`)
    await driver.page.waitForTimeout(5000)
    const text = await driver.text()
    const gateway = await driver.page.evaluate(async () => {
      const answer = await fetch('/v1/me/account')
      return `${answer.status} ${await answer.text()}`
    })
    if (gateway !== GATEWAY_DOWN) throw new Error(`the website answered ${gateway} for a server that is off`)
    if (!text.trim()) throw new Error('blank page with the API down')
    await driver.goto(`${world.baseUrl}/today`)
    await driver.page.waitForTimeout(5000)
    const today = await driver.text()
    if (!today.trim()) throw new Error('blank page with the API down')
    return `API down: /login shows ${JSON.stringify(text.slice(0, 80))}; /today shows ${JSON.stringify(today.slice(0, 80))}`
  },
}
