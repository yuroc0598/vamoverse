import { mkdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { Inspector } from './inspector'
import { Simulator } from './simulator'
import { startStack } from './stack'
import { Surface } from './surface'
import { webJourneys } from './web-flows'

const ROOT = resolve(__dirname, '../..')
const SAFARI_ID = 'com.apple.mobilesafari'
const WEB_SIMULATOR = 'C5F16A61-478B-4B02-8DCA-E74D31E9B56E'
const PORT = Number(process.env.E2E_WEB_PORT || 3121)
const DB_PORT = Number(process.env.E2E_WEB_DB_PORT || 5455)
const BASE_URL = `http://localhost:${PORT}`

const args = process.argv.slice(2)
const only = args.includes('--only') ? args[args.indexOf('--only') + 1]?.toLowerCase() : null
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
const OUT = join(ROOT, 'e2e-results', `web-${stamp}`)
const log = (line: string) => console.log(line)

const cleanups: (() => Promise<void> | void)[] = []
async function cleanup(): Promise<void> {
  for (const fn of cleanups.reverse()) await Promise.resolve(fn()).catch(() => undefined)
  cleanups.length = 0
}
process.on('SIGINT', () => { void cleanup().then(() => process.exit(130)) })

async function main(): Promise<number> {
  mkdirSync(OUT, { recursive: true })
  log(`Website end-to-end run → ${relative(ROOT, OUT)}/`)
  const sim = await Simulator.ready(process.env.IOS_SIM_DEVICE || WEB_SIMULATOR)
  log(`  simulator: ${sim.name} (Mobile Safari)`)
  log(`  database: fresh PGlite on :${DB_PORT}, migrated and seeded; server: next dev on :${PORT}`)
  const stack = await startStack({
    port: PORT, dbPort: DB_PORT, logDir: OUT,
    warm: ['/', '/calendar', '/me', '/money', '/s/x', '/b/x', '/e/x', '/sessions/x', '/settings/account', '/settings/family', '/offerings/new', '/dev/simulate?action=checkout&id=x'],
  })
  cleanups.push(stack.stop)

  const inspector = await Inspector.connect(sim.inspectorSocket)
  cleanups.push(() => inspector.close())
  await sim.openUrl(`${BASE_URL}/login`)
  const ui = new Surface('safari', sim, inspector, BASE_URL, SAFARI_ID)
  await ui.attach()

  const steps = webJourneys({ ui, db: stack.db, baseUrl: BASE_URL }).filter((s) => !only || s.name.toLowerCase().includes(only))
  let failed = 0
  for (const [i, step] of steps.entries()) {
    const screenshot = join(OUT, `web-${String(i + 1).padStart(2, '0')}.png`)
    const started = Date.now()
    try {
      const detail = (await step.run()) || ''
      await sim.screenshot(screenshot)
      log(`  ✓ ${step.name} (${((Date.now() - started) / 1000).toFixed(1)}s)${detail ? ` — ${detail}` : ''}`)
    } catch (error) {
      failed++
      await sim.screenshot(screenshot)
      log(`  ✗ ${step.name} (${((Date.now() - started) / 1000).toFixed(1)}s)\n      ${error instanceof Error ? error.message : String(error)}\n      screenshot: ${relative(ROOT, screenshot)}`)
    }
  }
  ui.close()
  log(`\n${failed ? '✗' : '✓'} ${steps.length - failed}/${steps.length} steps passed. Screenshots and logs: ${relative(ROOT, OUT)}/`)
  return failed ? 1 : 0
}

main()
  .then(async (code) => { await cleanup(); process.exit(code) })
  .catch(async (error) => {
    console.error(`\n✗ ${error instanceof Error ? error.message : error}`)
    await cleanup()
    process.exit(1)
  })
