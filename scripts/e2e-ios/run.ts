import { mkdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { journeys } from './flows'
import { Inspector } from './inspector'
import { Simulator } from './simulator'
import { startStack } from './stack'
import { Surface } from './surface'

const ROOT = resolve(__dirname, '../..')
const SAFARI_ID = 'com.apple.mobilesafari'
const PORT = Number(process.env.E2E_PORT || 3100)
const DB_PORT = Number(process.env.E2E_DB_PORT || 5434)
const BASE_URL = `http://localhost:${PORT}`

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
const OUT = join(ROOT, 'e2e-results', stamp)
const log = (line: string) => console.log(line)

const cleanups: (() => Promise<void> | void)[] = []
async function cleanup(): Promise<void> {
  for (const fn of cleanups.reverse()) await Promise.resolve(fn()).catch(() => undefined)
  cleanups.length = 0
}
process.on('SIGINT', () => { void cleanup().then(() => process.exit(130)) })

async function main(): Promise<number> {
  mkdirSync(OUT, { recursive: true })

  log(`iOS end-to-end run → ${relative(ROOT, OUT)}/`)
  const sim = await Simulator.ready()
  log(`  simulator: ${sim.name}`)
  log(`  database: fresh PGlite on :${DB_PORT}, migrated and seeded; server: next dev on :${PORT}`)
  const stack = await startStack({
    port: PORT, dbPort: DB_PORT, logDir: OUT,
    warm: ['/', '/today', '/s/x', '/b/x', '/dev/simulate?action=checkout&id=x', '/sessions/x', '/crew', '/settings/account', '/settings/family'],
  })
  cleanups.push(stack.stop)
  const db = stack.db

  const inspector = await Inspector.connect(sim.inspectorSocket)
  cleanups.push(() => inspector.close())

  await sim.openUrl(`${BASE_URL}/login`)
  const ui = new Surface('safari', sim, inspector, BASE_URL, SAFARI_ID)
  await ui.attach()

  const steps = journeys({ ui, db })
  let passed = 0
  for (const [i, step] of steps.entries()) {
    const screenshot = join(OUT, `safari-${String(i + 1).padStart(2, '0')}.png`)
    const started = Date.now()
    try {
      const detail = (await step.run()) || ''
      await sim.screenshot(screenshot)
      passed++
      log(`  ✓ ${step.name} (${((Date.now() - started) / 1000).toFixed(1)}s)${detail ? ` — ${detail}` : ''}`)
    } catch (error) {
      await sim.screenshot(screenshot)
      log(`  ✗ ${step.name} (${((Date.now() - started) / 1000).toFixed(1)}s)\n      ${error instanceof Error ? error.message : String(error)}\n      screenshot: ${relative(ROOT, screenshot)}`)
      break
    }
  }
  ui.close()
  log(`\n${passed === steps.length ? '✓' : '✗'} ${passed}/${steps.length} steps passed. Screenshots and logs: ${relative(ROOT, OUT)}/`)
  return passed === steps.length ? 0 : 1
}

main()
  .then(async (code) => { await cleanup(); process.exit(code) })
  .catch(async (error) => {
    console.error(`\n✗ ${error instanceof Error ? error.message : error}`)
    await cleanup()
    process.exit(1)
  })
