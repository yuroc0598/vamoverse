import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { ensureDevServer, startedAnything, stopStarted } from './dev-stack'
import { chooseXcode } from './e2e-ios/developer-dir'
import { NATIVE_APP_ID, buildNativeAppForPhone } from './e2e-ios/xcode'

const ROOT = resolve(__dirname, '..')
const DERIVED = join(ROOT, 'ios-native/build/phone')
const TEAM = process.env.VAMO_TEAM_ID || '976R4227BN'
const PORT = 3000
const run = promisify(execFile)
const KEY_FILE = join(ROOT, '.data/ios-dev-key')

function devKey(): string {
  if (existsSync(KEY_FILE)) {
    const saved = readFileSync(KEY_FILE, 'utf8').trim()
    if (saved) return saved
  }
  const key = randomBytes(24).toString('hex')
  mkdirSync(join(ROOT, '.data'), { recursive: true })
  writeFileSync(KEY_FILE, key, { mode: 0o600 })
  return key
}

const probe = (baseURL: string, key?: string) => fetch(`${baseURL}/api/auth/dev`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...(key ? { 'x-vamo-dev-key': key } : {}) },
  body: '{}',
}).then((r) => r.status, () => 0)

const PAIR_HELP = 'Pair once: plug in the iPhone, unlock, tap Trust (or Xcode → Window → Devices and Simulators → pair), then it works over Wi-Fi.\n'
  + '  New phone? Also turn on Developer Mode (Settings → Privacy & Security → Developer Mode) and restart it.'

interface Phone { udid: string; name: string; wireless: boolean; reachable: boolean; developerMode?: string }

interface DeviceJSON {
  identifier: string
  properties?: { hardware?: { udid?: string; reality?: string; deviceType?: string; platform?: string }; connection?: { pairingState?: string; transportType?: string } }
  hardwareProperties?: { udid?: string; reality?: string; deviceType?: string; platform?: string }
  deviceProperties?: { name?: string; developerModeStatus?: string }
  connectionProperties?: { pairingState?: string; transportType?: string; tunnelState?: string }
}

function lanIP(): Promise<string> {
  const ipOf = (iface: string) => run('ipconfig', ['getifaddr', iface]).then((r) => r.stdout.trim(), () => '')
  return run('route', ['-n', 'get', 'default'])
    .then((r) => r.stdout.match(/interface:\s*(\S+)/)?.[1] ?? '', () => '')
    .then(async (iface) => (iface && (await ipOf(iface))) || (await ipOf('en0')) || (await ipOf('en1')))
}

async function pairedPhones(): Promise<Phone[]> {
  const { stdout } = await run('xcrun', ['devicectl', 'list', 'devices', '--quiet', '--json-output', '-'], { maxBuffer: 16 * 1024 * 1024 })
  const devices = (JSON.parse(stdout) as { result: { devices: DeviceJSON[] } }).result.devices
  return devices
    .map((d) => {
      const hardware = { ...d.hardwareProperties, ...d.properties?.hardware }
      const connection = { ...d.connectionProperties, ...d.properties?.connection }
      return { d, hardware, connection }
    })
    .filter(({ hardware, connection }) => hardware.reality === 'physical' && hardware.deviceType === 'iPhone' && connection.pairingState === 'paired')
    .map(({ d, hardware, connection }) => ({
      udid: hardware.udid ?? d.identifier,
      name: d.deviceProperties?.name ?? 'iPhone',
      wireless: connection.transportType === 'localNetwork',
      reachable: d.connectionProperties?.tunnelState !== 'unavailable',
      developerMode: d.deviceProperties?.developerModeStatus,
    }))
    .sort((a, b) => Number(b.reachable) - Number(a.reachable) || Number(a.wireless) - Number(b.wireless))
}

async function findPhone(): Promise<Phone> {
  const phones = await pairedPhones()
  const wanted = process.argv.includes('--device') ? process.argv[process.argv.indexOf('--device') + 1] : null
  const pick = wanted ? phones.find((p) => p.udid === wanted || p.name === wanted) : phones[0]
  if (!pick) throw new Error(wanted ? `No paired iPhone called "${wanted}". Paired: ${phones.map((p) => p.name).join(', ') || 'none'}.\n  ${PAIR_HELP}` : `No paired iPhone found.\n  ${PAIR_HELP}`)
  if (!pick.reachable) throw new Error(`"${pick.name}" is paired but not reachable. Unlock it and put it on the same Wi-Fi as this Mac, or plug it in.`)
  if (pick.developerMode === 'disabled') throw new Error(`Developer Mode is off on "${pick.name}". Turn it on in Settings → Privacy & Security → Developer Mode, restart the phone, then run this again.`)
  return pick
}

async function checkServer(baseURL: string): Promise<void> {
  const reachable = await fetch(`${baseURL}/login`).then((r) => r.ok, () => false)
  if (!reachable) {
    throw new Error(`The dev server answers on localhost but not at ${baseURL}, so the phone can't reach it.\n`
      + `  Stop the running dev server and run this again (it starts one on 0.0.0.0:${PORT}), or allow node in System Settings → Network → Firewall.`)
  }
}

async function checkDevKey(baseURL: string, key: string): Promise<void> {
  const restart = `  Stop the running dev server (Ctrl-C where it runs) and run npm run ios:phone again; it starts one that only this phone can sign in to.`
  if (await probe(baseURL) === 400) throw new Error(`The running dev server has no dev key, so anyone on this Wi-Fi could sign in as anyone.\n${restart}`)
  const withKey = await probe(baseURL, key)
  if (withKey === 400) return
  if (withKey === 404) {
    throw new Error('Dev sign-in is off: either Supabase keys are set (NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY in .env.local), '
      + `or the running dev server uses a different dev key.\n${restart}`)
  }
  throw new Error(`Dev sign-in answered ${withKey || 'nothing'} at ${baseURL}/api/auth/dev.\n${restart}`)
}

const signingHint = (message: string) => /No Account|No profiles|requires a development team|Signing for|provisioning profile|Automatic signing|certificate/i.test(message)
  ? `\n\n  Signing failed. Open Xcode → Settings → Accounts, sign in with the Apple ID for team ${TEAM}, then run this again.`
  : ''

async function main(): Promise<void> {
  console.log(`✓ ${chooseXcode()}`)
  const phone = await findPhone()
  console.log(`✓ iPhone: ${phone.name} (${phone.wireless ? 'Wi-Fi' : 'USB'})`)
  const ip = await lanIP()
  if (!ip) throw new Error('Could not find this Mac\'s Wi-Fi/LAN address. Join the same Wi-Fi as the phone and run this again.')
  const baseURL = `http://${ip}:${PORT}`

  const key = devKey()
  await ensureDevServer(['-H', '0.0.0.0'], { VAMO_DEV_KEY: key })
  await checkServer(baseURL)
  await checkDevKey(baseURL, key)
  console.log(`✓ the phone will use ${baseURL}`)

  console.log(`▶ building Vamoverse Dev for ${phone.name} (team ${TEAM}; a few minutes the first time)`)
  const built = await buildNativeAppForPhone(`id=${phone.udid}`, DERIVED, [`DEVELOPMENT_TEAM=${TEAM}`, `VAMO_BASE_URL=${baseURL}`, `VAMO_DEV_KEY=${key}`])
    .catch((error: Error) => { throw new Error(error.message + signingHint(error.message)) })
  const staged = join(DERIVED, 'install/Vamoverse.app')
  rmSync(staged, { recursive: true, force: true })
  cpSync(built, staged, { recursive: true })
  await run('xattr', ['-cr', staged])

  console.log('▶ installing')
  await run('xcrun', ['devicectl', 'device', 'install', 'app', '--device', phone.udid, staged], { maxBuffer: 16 * 1024 * 1024 })
  console.log('▶ launching')
  const launched = await run('xcrun', ['devicectl', 'device', 'process', 'launch', '--device', phone.udid, '--terminate-existing', '--', NATIVE_APP_ID, '-VamoBaseURL', baseURL])
    .then(() => true, (error: { stderr?: string; message: string }) => {
      console.log(`  Could not open the app: ${(error.stderr || error.message).trim().split('\n').slice(-3).join(' ')}`)
      return false
    })

  console.log(`\n✓ Vamoverse Dev is ${launched ? 'open' : 'installed'} on ${phone.name}, using ${baseURL}`)
  console.log('  Sign in with a seeded email (no password):')
  console.log('    alex@demo.vamoverse.app   coach')
  console.log('    sam@demo.vamoverse.app    hitting partner')
  console.log('    maya@demo.vamoverse.app   player')
  console.log('    dave@demo.vamoverse.app   parent')
  console.log('  First time on this phone:')
  console.log('    - If iOS says "Untrusted Developer": Settings → General → VPN & Device Management → trust the developer, then open Vamoverse Dev.')
  console.log('    - When asked to find devices on your local network, tap Allow (the app talks to this Mac).')
  console.log(`  If this Mac's address changes, run npm run ios:phone again. Both must stay on the same Wi-Fi.`)
  console.log('  While this dev server runs, signing in from a browser is off (only this phone has the key). For the web, stop it and run npm run dev.')
  if (startedAnything()) console.log('  The dev servers keep running here; press Ctrl-C to stop them.\n')
  else process.exit(0)
}

main().catch((error) => {
  console.error(`\n✗ ${error instanceof Error ? error.message : error}`)
  stopStarted()
  process.exit(1)
})
