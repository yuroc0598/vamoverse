import { spawn, type ChildProcess } from 'node:child_process'
import { openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import { startApi } from '../api-server'

const ROOT = resolve(__dirname, '../..')
const REAL_SERVICES = [
  'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_PRO_PRICE_ID', 'RESEND_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM',
  'ANTHROPIC_API_KEY', 'APNS_KEY_ID', 'APNS_PRIVATE_KEY', 'LOG_ENDPOINT', 'LOG_HEADERS',
]
export const NOBODY_OUTSIDE: Record<string, string> = { ...Object.fromEntries(REAL_SERVICES.map((name) => [name, ''])), PUSH_MODE: 'off' }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export interface Stack {
  baseUrl: string
  db: PGlite
  stop(): Promise<void>
}

interface Options {
  port: number
  dbPort: number
  logDir: string
  warm?: string[]
}

export async function startStack({ port, dbPort, logDir, warm = [] }: Options): Promise<Stack> {
  const baseUrl = `http://localhost:${port}`
  const databaseUrl = `postgres://postgres@127.0.0.1:${dbPort}/postgres`
  const setupLog = openSync(join(logDir, 'setup.log'), 'a')
  const serverLog = openSync(join(logDir, 'server.log'), 'a')
  const stops: (() => Promise<void> | void)[] = []
  const stop = async () => {
    for (const fn of stops.reverse()) await Promise.resolve(fn()).catch(() => undefined)
    stops.length = 0
  }

  try {
    const env = { ...process.env, ...NOBODY_OUTSIDE, DATABASE_URL: databaseUrl, PG_POOL_MAX: '1', LOG_SINK: 'off' }
    const runScript = (script: string) => new Promise<void>((done, fail) => {
      const child = spawn('npx', ['tsx', script], { cwd: ROOT, env, stdio: ['ignore', setupLog, setupLog] })
      child.on('exit', (code) => (code === 0 ? done() : fail(new Error(`${script} failed (see ${relative(ROOT, logDir)}/setup.log)`))))
    })

    const db = await PGlite.create()
    const server = new PGLiteSocketServer({ db, port: dbPort, host: '127.0.0.1', maxConnections: 20 })
    await server.start()
    stops.push(async () => { await server.stop(); await db.close() })
    await runScript('scripts/migrate.ts')
    await runScript('scripts/seed.ts')

    for (const file of ['next-env.d.ts']) {
      const path = join(ROOT, file)
      const contents = readFileSync(path, 'utf8')
      stops.push(() => writeFileSync(path, contents))
    }
    const site = { ...env, APP_URL: baseUrl, NEXT_PUBLIC_APP_URL: baseUrl }
    const api = startApi(port + 5000, site, ['ignore', serverLog, serverLog])
    stops.push(api.stop)
    await api.ready
    const child: ChildProcess = spawn('npx', ['next', 'dev', '-p', String(port), '-H', '127.0.0.1'], {
      cwd: ROOT, detached: true, stdio: ['ignore', serverLog, serverLog],
      env: { ...site, API_URL: `http://127.0.0.1:${port + 5000}`, NEXT_DIST_DIR: '.next-e2e', PORT: String(port) },
    })
    stops.push(() => {
      if (child.pid) process.kill(-child.pid, 'SIGTERM')
      rmSync(join(ROOT, '.next-e2e/dev/types'), { recursive: true, force: true })
    })
    const deadline = Date.now() + 180_000
    while (!(await fetch(`${baseUrl}/login`).then((r) => r.ok, () => false))) {
      if (child.exitCode !== null) throw new Error(`next dev exited (see ${relative(ROOT, logDir)}/server.log)`)
      if (Date.now() > deadline) throw new Error('next dev did not answer within 3 minutes.')
      await sleep(1000)
    }
    for (const path of warm) await fetch(baseUrl + path, { redirect: 'manual' }).catch(() => undefined)
    const warmUntil = Date.now() + 120_000
    while (Date.now() < warmUntil) {
      const status = await fetch(`${baseUrl}/api/commands/account.me`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
        .then((r) => r.status, () => 0)
      if (status !== 0 && status !== 404) break
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
    return { baseUrl, db, stop }
  } catch (error) {
    await stop()
    throw error
  }
}
