import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const MIN_VERSION = [27, 1]

interface Install { app: string; developerDir: string; version: number[]; build: string }

function plist(path: string, key: string): string {
  const out = spawnSync('/usr/libexec/PlistBuddy', ['-c', `Print ${key}`, path], { encoding: 'utf8' })
  return out.status === 0 ? out.stdout.trim() : ''
}

function describe(app: string): Install | null {
  const version = plist(join(app, 'Contents/Info.plist'), 'CFBundleShortVersionString')
  if (!version) return null
  return { app, developerDir: join(app, 'Contents/Developer'), version: version.split('.').map(Number), build: plist(join(app, 'Contents/version.plist'), 'ProductBuildVersion') }
}

function compare(a: Install, b: Install): number {
  for (let i = 0; i < Math.max(a.version.length, b.version.length); i++) {
    const d = (a.version[i] ?? 0) - (b.version[i] ?? 0)
    if (d) return d
  }
  return a.build.localeCompare(b.build)
}

const newEnough = (x: Install) => compare(x, { ...x, version: MIN_VERSION, build: '' }) >= 0
const label = (x: Install) => `Xcode ${x.version.join('.')} (${x.build})`

function works(x: Install): boolean {
  return spawnSync('xcodebuild', ['-version'], { env: { ...process.env, DEVELOPER_DIR: x.developerDir }, encoding: 'utf8' }).status === 0
}

export function chooseXcode(): string {
  if (spawnSync('xcrun', ['--version']).error) throw new Error('Xcode isn’t on this computer, and only Xcode can build the iPhone app. Install it from the App Store, open it once, then run this again.')
  if (process.env.DEVELOPER_DIR) return `Xcode: ${process.env.DEVELOPER_DIR} (from DEVELOPER_DIR)`

  const selectedDir = spawnSync('xcode-select', ['-p'], { encoding: 'utf8' }).stdout?.trim() ?? ''
  const selected = selectedDir ? describe(join(selectedDir, '../..')) : null
  if (selected && newEnough(selected)) return `Xcode: ${label(selected)}, the selected one`

  const installed = readdirSync('/Applications')
    .filter((name) => /^Xcode.*\.app$/.test(name))
    .map((name) => describe(join('/Applications', name)))
    .filter((x): x is Install => x !== null && newEnough(x) && existsSync(x.developerDir))
    .sort((a, b) => compare(b, a))
  const pick = installed.find(works)
  if (!pick) {
    return `Xcode: ${selected ? label(selected) : selectedDir || 'none selected'}. No Xcode ${MIN_VERSION.join('.')}+ found that runs; UI tests may hang.\n`
      + '  Install the newest Xcode, open it once to finish setup, then run this again.'
  }
  process.env.DEVELOPER_DIR = pick.developerDir
  return `Xcode: ${label(pick)} at ${pick.app}`
    + (selected ? ` (the selected ${label(selected)} is too old for UI tests; sudo xcode-select -s "${pick.app}" makes this the default)` : '')
}
