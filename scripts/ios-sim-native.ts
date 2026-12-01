import { execFile } from 'node:child_process'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { DEV_SERVER_URL, ensureDevServer, startedAnything, stopStarted } from './dev-stack'
import { chooseXcode } from './e2e-ios/developer-dir'
import { Simulator } from './e2e-ios/simulator'
import { NATIVE_APP_ID, buildNativeApp } from './e2e-ios/xcode'

const ROOT = resolve(__dirname, '..')
const run = promisify(execFile)

async function main(): Promise<void> {
  console.log(`✓ ${chooseXcode()}`)
  const simReady = Simulator.ready()
  await ensureDevServer()

  const sim = await simReady
  console.log(`✓ simulator: ${sim.name}`)
  if (process.argv.includes('--build') || !(await sim.appPath(NATIVE_APP_ID))) {
    console.log('▶ building and installing the native app (xcodebuild, a minute or two the first time)')
    await sim.install(await buildNativeApp(sim.udid, join(ROOT, 'ios-native/build/sim')))
  }
  await sim.terminate(NATIVE_APP_ID)
  const as = process.argv.includes('--as') ? process.argv[process.argv.indexOf('--as') + 1] : null
  await run('xcrun', ['simctl', 'launch', sim.udid, NATIVE_APP_ID, '-VamoBaseURL', DEV_SERVER_URL, ...(as ? ['-VamoSignInAs', as] : [])])

  console.log(`\n✓ Vamoverse Dev (native) is open in the simulator, using ${DEV_SERVER_URL}`)
  console.log('  Sign in with any seeded email, e.g. maya@demo.vamoverse.app (player), alex@demo.vamoverse.app (coach), dave@demo.vamoverse.app (parent).')
  console.log('  After Swift changes: npm run ios:sim:native -- --build (or run the Vamoverse scheme from ios-native/Vamoverse.xcodeproj in Xcode).')
  if (startedAnything()) console.log('  Servers keep running here; press Ctrl-C to stop them.\n')
  else process.exit(0)
}

main().catch((error) => {
  console.error(`\n✗ ${error instanceof Error ? error.message : error}`)
  stopStarted()
  process.exit(1)
})
