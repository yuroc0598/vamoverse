import { spawnSync } from 'node:child_process'
import { existsSync, renameSync, mkdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { checkNativeInputs } from '../check-native-inputs'
import { chooseXcode } from './developer-dir'
import { recordFixtures } from '../record-fixtures'
import { nativeJourneys } from './native-flows'
import { Simulator } from './simulator'
import { startStack, type Stack } from './stack'
import { NATIVE_APP_ID, buildNativeApp, runUITest, swiftTest } from './xcode'

const ROOT = resolve(__dirname, '../..')
const PORT = Number(process.env.E2E_NATIVE_PORT || 3101)
const DB_PORT = Number(process.env.E2E_NATIVE_DB_PORT || 5435)
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
const OUT = join(ROOT, 'e2e-results', `native-${stamp}`)
const DERIVED = join(ROOT, 'ios-native/build/e2e')
const ONLY = new Set((process.env.E2E_NATIVE_ONLY ?? '').split(',').map((n) => Number(n.trim())).filter(Boolean))
const log = (line: string) => console.log(line)
const seconds = (since: number) => `${((Date.now() - since) / 1000).toFixed(1)}s`

let stack: Stack | null = null
process.on('SIGINT', () => { void stack?.stop().then(() => process.exit(130)) })

function checkDeveloperMode(): void {
  const status = spawnSync('DevToolsSecurity', ['-status'], { encoding: 'utf8' })
  if (/disabled/i.test(`${status.stdout}${status.stderr}`)) {
    throw new Error('macOS developer mode is off, so the UI tests would hang waiting to attach to the test runner.\n'
      + '  Turn it on once (asks for your password), then run this again:\n    sudo DevToolsSecurity -enable')
  }
}

async function main(): Promise<number> {
  checkDeveloperMode()
  mkdirSync(OUT, { recursive: true })
  log(`Native iOS end-to-end run → ${relative(ROOT, OUT)}/`)
  log(`  ${chooseXcode()}`)
  const simReady = Simulator.ready()
  log(`  backend: fresh PGlite on :${DB_PORT}, migrated and seeded; next dev on :${PORT}`)
  stack = await startStack({ port: PORT, dbPort: DB_PORT, logDir: OUT, warm: ['/dev/simulate?action=checkout&id=x'] })
  const sim = await simReady
  log(`  simulator: ${sim.name}`)

  let started = Date.now()
  const inputs = await checkNativeInputs()
  if (inputs.failures.length) throw new Error(`Native inputs rejected by the server's schemas:\n  ${inputs.failures.join('\n  ')}`)
  log(`  inputs: ${inputs.checked} native command inputs match the server's schemas (${seconds(started)})`)

  started = Date.now()
  log('  building the app and UI tests (xcodebuild build-for-testing)…')
  await buildNativeApp(sim.udid, DERIVED, true)
  log(`  built (${seconds(started)})`)

  const shared = {}
  let passed = 0
  let failed = 0
  let blocked = false
  const retried: string[] = []
  log('\n▶ Native app (SwiftUI)')
  for (const [i, step] of nativeJourneys.entries()) {
    const n = String(i + 1).padStart(2, '0')
    if (step.hidden) { log(`  · ${step.name} (skipped: ${step.hidden})`); continue }
    if (!step.test) { log(`  · ${step.name} (not built yet)`); continue }
    if (ONLY.size && !ONLY.has(i + 1)) continue
    if (blocked) { log(`  - ${step.name} (skipped after an earlier failure)`); failed++; continue }
    const stepStarted = Date.now()
    const screenshot = join(OUT, `native-${n}.png`)
    const tree = join(OUT, `native-${n}-ui-tree.txt`)
    const { baseUrl, db } = stack
    try {
      const env = { VAMO_BASE_URL: baseUrl, VAMO_UI_TREE_FILE: tree, ...(await step.prepare?.(db, shared, sim)) }
      try {
        await runUITest(sim.udid, DERIVED, step.test, env, join(OUT, `native-${n}.xcresult`))
      } catch (first) {
        await sim.screenshot(join(OUT, `native-${n}-first-try.png`))
        if (existsSync(tree)) renameSync(tree, join(OUT, `native-${n}-first-try-ui-tree.txt`))
        await sim.terminate('com.vamoverse.app.uitests.xctrunner')
        await sim.terminate(NATIVE_APP_ID)
        const reason = (String(first instanceof Error ? first.message : first).split('\n').find((l) => /error: -\[|Timed out/.test(l)) ?? 'failed').trim()
          .replace(/^.*error: -\[[^\]]+\] : /, '').slice(0, 120)
        log(`  ↻ ${step.name}: failed once (${reason}); trying again`)
        retried.push(`${n} (${reason})`)
        const again = { VAMO_BASE_URL: baseUrl, VAMO_UI_TREE_FILE: tree, ...(await step.prepare?.(db, shared, sim)) }
        await runUITest(sim.udid, DERIVED, step.test, again, join(OUT, `native-${n}-retry.xcresult`))
      }
      const detail = (await step.check?.(db, shared)) || ''
      await sim.screenshot(screenshot)
      log(`  ✓ ${step.name} (${seconds(stepStarted)})${detail ? ` — ${detail}` : ''}`)
      passed++
    } catch (error) {
      await sim.screenshot(screenshot)
      await sim.terminate('com.vamoverse.app.uitests.xctrunner')
      const hasTree = existsSync(tree)
      log(`  ✗ ${step.name} (${seconds(stepStarted)})\n      ${String(error instanceof Error ? error.message : error).replace(/\n/g, '\n      ')}\n      screenshot: ${relative(ROOT, screenshot)}${hasTree ? `\n      on screen at the failure: ${relative(ROOT, tree)}` : ''}`)
      failed++
      blocked = true
    }
  }
  await sim.terminate(NATIVE_APP_ID)

  started = Date.now()
  await stack.stop()
  while (await fetch(`${stack.baseUrl}/login`).then(() => true, () => false)) await sleep(500)
  stack = await startStack({ port: PORT, dbPort: DB_PORT, logDir: OUT })
  const fixtures = join(OUT, 'fixtures')
  const count = await recordFixtures(stack.baseUrl, fixtures, () => undefined)
  log(`\n  fixtures: recorded ${count}; VamoKit on them: ${await swiftTest({ VAMO_FIXTURES_DIR: fixtures }, 'FixtureTests')} (${seconds(started)})`)

  const pending = nativeJourneys.filter((s) => !s.test && !s.hidden).length
  log(`\n${failed ? '✗' : '✓'} ${passed}/${passed + failed} native steps passed${retried.length ? ` (${retried.length} on a second try: ${retried.join(', ')})` : ''}${ONLY.size ? ` (only ${[...ONLY].join(', ')})` : ''}${pending ? `; ${pending} of ${nativeJourneys.length} journeys not built yet` : ''}. Results: ${relative(ROOT, OUT)}/`)
  return failed ? 1 : 0
}

main()
  .then(async (code) => { await stack?.stop(); process.exit(code) })
  .catch(async (error) => {
    console.error(`\n✗ ${error instanceof Error ? error.message : error}`)
    await stack?.stop()
    process.exit(1)
  })
