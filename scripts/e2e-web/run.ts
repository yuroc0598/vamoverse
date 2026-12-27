import { mkdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { launch } from './browser'
import { startStack } from './stack'
import type { Journey, World } from './journeys/types'
import { signupJourney } from './journeys/signup'
import { campJourney } from './journeys/camp'
import { moneyJourney } from './journeys/money'
import { bookingJourney } from './journeys/booking'
import { coachJourney } from './journeys/coach'
import { chatJourney } from './journeys/chat'
import { settingsJourney } from './journeys/settings'
import { backJourney } from './journeys/back'
import { gridJourney } from './journeys/grid'
import { unclearJourney } from './journeys/unclear'
import { accountsJourney } from './journeys/accounts'
import { serverOffJourney } from './journeys/serveroff'
import { joinAskJourney } from './journeys/joinask'
import { familyMoveJourney } from './journeys/familymove'

const ROOT = resolve(__dirname, '../..')
const PORT = Number(process.env.E2E_PORT ?? 3281)
const API_PORT = Number(process.env.E2E_API_PORT ?? 8281)
const PG_PORT = Number(process.env.E2E_PG_PORT ?? 5499)
const DB = process.env.E2E_DB ?? 'e2eweb'
const OUT = join(ROOT, 'e2e-results', `web-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`)
const log = (line: string) => console.log(line)

const only = (() => {
  const i = process.argv.indexOf('--only')
  return i >= 0 ? process.argv[i + 1]?.toLowerCase() : null
})()

async function main(): Promise<number> {
  mkdirSync(OUT, { recursive: true })
  if (process.argv.includes('--serve')) {
    const stack = await startStack({ port: PORT, apiPort: API_PORT, pgPort: PG_PORT, dbName: DB, logDir: OUT })
    console.log(`up: web ${stack.baseUrl} api ${stack.apiUrl} (logs ${relative(ROOT, OUT)}/)`)
    const stop = () => { void stack.stop().then(() => process.exit(0)) }
    process.on('SIGINT', stop)
    process.on('SIGTERM', stop)
    await new Promise(() => undefined)
    return 0
  }
  const journeys: Journey[] = [signupJourney, campJourney, moneyJourney, bookingJourney, coachJourney, chatJourney, settingsJourney, backJourney, gridJourney, unclearJourney, accountsJourney, joinAskJourney, familyMoveJourney, serverOffJourney].filter((j) => !only || j.name.toLowerCase().includes(only))
  log(`Browser end-to-end run → ${relative(ROOT, OUT)}/`)
  const external = process.env.E2E_EXTERNAL === '1'
  const stack = external
    ? { baseUrl: `http://127.0.0.1:${PORT}`, apiUrl: `http://127.0.0.1:${API_PORT}`, stop: async () => undefined, killApi: async () => { throw new Error('server-off needs a managed stack (drop E2E_EXTERNAL)') } }
    : await startStack({ port: PORT, apiPort: API_PORT, pgPort: PG_PORT, dbName: DB, logDir: OUT })
  if (external) log('  reusing the serve stack; the database is shared, phones must be unique per run')
  process.env.E2E_DATABASE_URL ??= `postgres://postgres@127.0.0.1:${PG_PORT}/${DB}`
  log(`  web ${stack.baseUrl} + api ${stack.apiUrl} (production build, fresh database)`)
  const { driver, close } = await launch()
  const world: World = { baseUrl: stack.baseUrl, apiUrl: stack.apiUrl, store: {} }
  let failed = 0
  try {
    for (const [i, journey] of journeys.entries()) {
      const shot = join(OUT, `web-${String(i + 1).padStart(2, '0')}.png`)
      const started = Date.now()
      const before = driver.issues.length
      try {
        if (journey.needsApiDown) await stack.killApi()
        const detail = await journey.run(driver, world)
        if (journey.expectsOutage) {
          const outage = driver.issues.splice(before)
          log(`  expected-outage issues dismissed: ${outage.length}`)
          for (const issue of outage.slice(0, 10)) log(`  [${issue.kind}] ${issue.message} (${issue.url})`)
        }
        await driver.page.screenshot({ path: shot })
        log(`  PASS ${journey.name} (${((Date.now() - started) / 1000).toFixed(1)}s)${detail ? ` — ${detail}` : ''}`)
      } catch (error) {
        failed++
        await driver.page.screenshot({ path: shot }).catch(() => undefined)
        log(`  FAIL ${journey.name} (${((Date.now() - started) / 1000).toFixed(1)}s)\n      ${error instanceof Error ? error.message : String(error)}\n      screenshot: ${relative(ROOT, shot)}`)
      }
    }
    const bugs = driver.issues
    log(`\npage issues collected: ${bugs.length}`)
    for (const issue of bugs.slice(0, 40)) log(`  [${issue.kind}] ${issue.message} (${issue.url})`)
    if (bugs.length > 40) log(`  ... and ${bugs.length - 40} more`)
    log(`${failed ? 'FAIL' : 'PASS'} ${journeys.length - failed}/${journeys.length} journeys. Logs: ${relative(ROOT, OUT)}/`)
    return failed || bugs.length ? 1 : 0
  } finally {
    await close().catch(() => undefined)
    await stack.stop()
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error(`runner failed: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(2)
  })
