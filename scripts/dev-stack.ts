import { spawn, type ChildProcess } from 'node:child_process'
import { ROOT, howToStop, ifClosed, isHere, nameOf, ownerOf, type Owner } from './port-owner'
import { running } from './running'

export const DEV_SERVER_URL = 'http://localhost:3000'
const PORT = 3000
const API_PORT = 8000
const SITE = `http://127.0.0.1:${PORT}`
const RESTART = 'Stop it there (Ctrl-C), then run this again.'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const children: ChildProcess[] = []

export const startedAnything = () => children.length > 0

let stopping: Promise<void> | null = null

async function stopAll(): Promise<void> {
  for (const child of children) {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) continue
    const over = new Promise((done) => child.once('exit', done))
    process.kill(-child.pid, 'SIGTERM')
    await Promise.race([over, sleep(20_000)])
  }
}
export const stopStarted = () => (stopping ??= stopAll())
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => void stopStarted().then(() => process.exit(0)))

const siteUp = () => fetch(`${SITE}/login`).then((r) => r.ok, () => false)

async function until(done: () => Promise<boolean>, minutes: number, late: string): Promise<void> {
  const deadline = Date.now() + minutes * 60_000
  while (!(await done())) {
    if (Date.now() > deadline) throw new Error(late)
    await sleep(500)
  }
}

function start(args: string[], env: Record<string, string>): Promise<void> {
  return new Promise((done, fail) => {
    const child = spawn('npm', ['run', '--silent', 'dev', ...(args.length ? ['--', ...args] : [])], {
      cwd: ROOT, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env, PORT: String(PORT), API_PORT: String(API_PORT) },
    })
    children.push(child)
    const onData = (chunk: Buffer) => {
      const text = chunk.toString()
      for (const line of text.split('\n')) if (line.trim()) console.log(`[app] ${line}`)
      if (/✓ Ready|Local:/.test(text)) done()
    }
    child.stdout!.on('data', onData)
    child.stderr!.on('data', onData)
    child.on('exit', () => fail(new Error('The app didn’t start, see the lines above.')))
  })
}

async function checkRunning(owner: Owner): Promise<void> {
  const answer = await fetch(`${SITE}/api/ready`).then(async (r) => (await r.json()) as { ready?: boolean }, () => null).catch(() => null)
  if (answer?.ready) return
  throw new Error(`npm run dev is running in another window, but its server is from before the last update or doesn’t answer.\n  ${RESTART}${howToStop('dev', owner)}`)
}

export async function ensureDevServer(devArgs: string[] = [], env: Record<string, string> = {}): Promise<void> {
  const other = running('dev')
  if (other && other.port !== PORT) throw new Error(`npm run dev runs on port ${other.port} in this folder, and the iPhone app needs ${PORT}. ${RESTART}${ifClosed([other.pid])}`)
  if (other) await until(async () => !running('dev') || await siteUp(), 5, 'npm run dev is still starting in another window after 5 minutes. Look there.')
  const owner = await ownerOf(PORT)
  if (owner && !isHere(owner.folder)) {
    throw new Error(`Port ${PORT} is used by ${owner.folder ? `the website of ${owner.folder} (process ${owner.pids[0]})` : nameOf(owner)}, not by this folder.\n  ${RESTART} Nothing was started or changed.`)
  }
  if (owner) {
    await checkRunning(owner)
    console.log(`✓ the app of this folder is already running at ${DEV_SERVER_URL}`)
    return
  }
  console.log('▶ starting the app: database, server and website')
  await start(devArgs, env)
  await until(siteUp, 2, 'The website did not answer within 2 minutes.')
}
