import { execFile, spawn } from 'node:child_process'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'

const ROOT = resolve(__dirname, '../..')
const run = promisify(execFile)
export const NATIVE_APP_ID = 'com.vamoverse.app.dev'
const UI_TEST_TIMEOUT_MS = 3 * 60_000

const noSandbox = process.env.VAMO_XCODE_SANDBOX === 'off'
const sandboxArgs = noSandbox ? ['-IDEPackageSupportDisableManifestSandbox=YES', 'OTHER_SWIFT_FLAGS=$(inherited) -disable-sandbox'] : []

function projectArgs(destination: string, derivedData: string): string[] {
  return ['-project', 'ios-native/Vamoverse.xcodeproj', '-scheme', 'Vamoverse', '-configuration', 'Debug',
    '-destination', destination, '-derivedDataPath', derivedData, ...sandboxArgs]
}

function summarize(output: string): string {
  const errors = [...new Set(output.split('\n').filter((l) => /error:|failed:|XCTAssert|Test Case .* failed/.test(l)).map((l) => l.trim()))]
  return (errors.length ? errors : output.trim().split('\n').slice(-15)).slice(0, 15).join('\n')
}

async function xcodebuild(args: string[]): Promise<void> {
  try {
    await run('xcodebuild', args, { cwd: ROOT, maxBuffer: 256 * 1024 * 1024 })
  } catch (error) {
    const out = error as { stdout?: string; stderr?: string }
    throw new Error(`xcodebuild ${args.at(-1)} failed:\n${summarize(`${out.stdout ?? ''}\n${out.stderr ?? ''}`)}`)
  }
}

export async function buildNativeApp(udid: string, derivedData: string, forTesting = false): Promise<string> {
  await xcodebuild([...projectArgs(`id=${udid}`, derivedData), forTesting ? 'build-for-testing' : 'build'])
  return join(derivedData, 'Build/Products/Debug-iphonesimulator/Vamoverse.app')
}

export async function buildNativeAppForPhone(destination: string, derivedData: string, settings: string[]): Promise<string> {
  await xcodebuild([...projectArgs(destination, derivedData), '-allowProvisioningUpdates', '-allowProvisioningDeviceRegistration', ...settings, 'build'])
  return join(derivedData, 'Build/Products/Debug-iphoneos/Vamoverse.app')
}

export async function runUITest(udid: string, derivedData: string, test: string, env: Record<string, string>, resultBundle: string): Promise<void> {
  const testEnv = Object.fromEntries(Object.entries(env).map(([k, v]) => [`TEST_RUNNER_${k}`, v]))
  return new Promise((done, fail) => {
    const child = spawn('xcodebuild', [
      ...projectArgs(`id=${udid}`, derivedData), '-only-testing', `VamoverseUITests/${test}`, '-resultBundlePath', resultBundle, 'test-without-building',
    ], { cwd: ROOT, env: { ...process.env, ...testEnv } })
    let output = ''
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGTERM') }, UI_TEST_TIMEOUT_MS)
    child.stdout.on('data', (c: Buffer) => { output += c })
    child.stderr.on('data', (c: Buffer) => { output += c })
    child.on('exit', (code) => {
      clearTimeout(timer)
      if (code === 0) return done()
      const hint = timedOut && /failed to bless service hub|thwarted by sandboxing|hung before establishing connection/.test(output)
        ? 'The XCUITest runner could not connect to the simulator ("failed to bless service hub"). Seen with an early Xcode 27 beta on a newer macOS:\n'
          + 'open the newest Xcode once to finish its setup (the scripts pick the newest working Xcode 27.1+ on their own, or set DEVELOPER_DIR), or run the tests from Xcode once (Cmd-U).\n'
        : ''
      fail(new Error(`${timedOut ? `Timed out after ${UI_TEST_TIMEOUT_MS / 60000} minutes.\n` : ''}${hint}${summarize(output)}`))
    })
  })
}

export async function swiftTest(env: Record<string, string> = {}, filter?: string): Promise<string> {
  const args = ['test', '--package-path', 'ios-native/VamoKit', ...(noSandbox ? ['--disable-sandbox'] : []), ...(filter ? ['--filter', filter] : [])]
  try {
    const { stdout } = await run('swift', args, { cwd: ROOT, env: { ...process.env, ...env }, maxBuffer: 64 * 1024 * 1024 })
    return stdout.split('\n').filter((l) => /Test run with/.test(l)).pop() ?? 'passed'
  } catch (error) {
    const out = error as { stdout?: string; stderr?: string }
    throw new Error(`swift test failed:\n${summarize(`${out.stdout ?? ''}\n${out.stderr ?? ''}`)}`)
  }
}
