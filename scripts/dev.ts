import { spawn } from 'node:child_process'
import { startApi, stopGroup } from './api-server'
import { startDatabase } from './local-database'
import { ROOT, groupIsOurs, groupRuns, howToStop, ifClosed, isHere, nameOf, ownerOf } from './port-owner'
import { hold, leftFrom, running } from './running'
import { onThisComputer } from './local-settings'

const API_PORT = Number(process.env.API_PORT || 8000)
const WEB_PORT = Number(process.env.PORT || 3000)
const given = process.env.API_URL?.trim()
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

const stops: (() => void | Promise<void>)[] = []
let stopping = false
let closing = () => undefined as void
async function stop(code: number): Promise<void> {
  if (stopping) return
  stopping = true
  closing()
  for (const each of stops.reverse()) await each()
  process.exit(code)
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => void stop(0))

async function clearLeftovers(): Promise<void> {
  const left = (leftFrom('dev')?.children ?? []).filter(groupIsOurs)
  if (!left.length) return
  console.log('▶ stopping what the last start left running in this folder')
  for (const group of left.reverse()) process.kill(-group, 'SIGTERM')
  const until = Date.now() + 15_000
  while (left.some(groupRuns)) {
    if (Date.now() > until) throw new Error(`Something from the last start is still running (process ${left.filter(groupRuns).join(', ')}). Stop it, then run this again.`)
    await sleep(200)
  }
}

async function checkPort(port: number, what: string): Promise<void> {
  const owner = await ownerOf(port)
  if (!owner) return
  const who = isHere(owner.folder)
    ? `This folder’s ${what} is already running on port ${port} (process ${owner.pids[0]}).`
    : `Port ${port} is used by ${owner.folder ? `the ${what} of ${owner.folder} (process ${owner.pids[0]})` : nameOf(owner)}, not by this folder.`
  throw new Error(`${who}\n  Stop it there, then run this again. Nothing was started or changed.${howToStop('dev', owner)}`)
}

async function main(): Promise<void> {
  if (given && !onThisComputer(given)) throw new Error('API_URL points to a server that isn’t on this computer. "unset API_URL" lets npm run dev start its own. Nothing was started.')
  if (given) console.log(`! API_URL is set in this terminal, so the website uses ${given} and no server is started. "unset API_URL" changes that.`)
  while (running('dev')?.closing) await sleep(200)
  const before = running('dev')
  if (before) throw new Error(`npm run dev is already running in this folder: http://localhost:${before.port}${ifClosed([before.pid])}`)
  await clearLeftovers()
  await checkPort(WEB_PORT, 'website')
  if (!given) await checkPort(API_PORT, 'server')
  const held = hold('dev', WEB_PORT)
  stops.push(held.release)
  closing = () => held.set({ closing: true })
  const children: number[] = []
  const remember = (pid?: number) => {
    if (pid) children.push(pid)
    held.set({ children })
  }

  const database = await startDatabase((pid, close) => {
    stops.push(close)
    remember(pid)
  })
  if (!given) {
    const api = startApi(API_PORT, database, undefined, remember)
    const over = new Promise<void>((done) => api.onExit(() => done()))
    stops.push(async () => { api.stop(); await Promise.race([over, sleep(5000)]) })
    api.onExit((code) => void stop(code ?? 0))
    await api.ready
  }
  const web = spawn('npx', ['next', 'dev', '-p', String(WEB_PORT), '-H', '127.0.0.1', ...process.argv.slice(2)], {
    cwd: ROOT,
    detached: true,
    stdio: ['ignore', 'inherit', 'inherit'],
    env: { ...process.env, ...database, API_URL: given || `http://127.0.0.1:${API_PORT}` },
  })
  remember(web.pid)
  const over = new Promise<void>((done) => web.on('exit', () => done()))
  stops.push(async () => { stopGroup(web); await Promise.race([over, sleep(5000)]) })
  web.on('exit', (code) => void stop(code ?? 0))
}

main().catch((error) => {
  if (!stopping) console.error(`\n✗ ${error instanceof Error ? error.message : error}`)
  void stop(1)
})
