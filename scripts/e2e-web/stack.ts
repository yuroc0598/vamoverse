import { spawn, type ChildProcess } from 'node:child_process'
import { execFile } from 'node:child_process'
import { openSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { Client } from 'pg'

const execFileAsync = promisify(execFile)

async function resolvePy(): Promise<string> {
  const py = process.env.PYTHON ?? join(ROOT, 'backend', '.venv', 'bin', 'python')
  try {
    await execFileAsync(py, ['-c', 'import sys; print(sys.version)'])
    return py
  } catch {
    throw new Error(`no Python at ${py}: set PYTHON to a python with the backend installed, or create backend/.venv (pip install -e backend[dev])`)
  }
}

async function pgBinDir(py: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(py, ['-c', "import pgserver, os; print(os.path.join(os.path.dirname(pgserver.__file__), 'pginstall', 'bin'))"])
    return stdout.trim()
  } catch {
    return null
  }
}

function adminUrl(databaseUrl: string): string {
  const url = new URL(databaseUrl)
  url.pathname = '/postgres'
  return url.toString()
}

async function recreateDb(admin: string, dbName: string): Promise<void> {
  const client = new Client({ connectionString: admin })
  await client.connect()
  try {
    await client.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`, [dbName]).catch(() => undefined)
    await client.query(`DROP DATABASE IF EXISTS "${dbName}"`)
    await client.query(`CREATE DATABASE "${dbName}"`)
  } finally {
    await client.end()
  }
}

const ROOT = resolve(__dirname, '../..')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export interface Stack {
  baseUrl: string
  apiUrl: string
  stop(): Promise<void>
  killApi(): Promise<void>
}

interface Options {
  port: number
  apiPort: number
  pgPort: number
  dbName: string
  logDir: string
}

const TEST_ENV: Record<string, string> = {
  NODE_ENV: 'development',
  PG_POOL_MAX: '3',
  LOG_SINK: 'off',
  AUTH_SECRET: 'e2e-secret',
  INTERNAL_SECRET: 'e2e-internal',
  STRIPE_SECRET_KEY: 'parity',
  STRIPE_WEBHOOK_SECRET: 'parity',
  STRIPE_PRO_PRICE_ID: 'parity',
  CRON_SECRET: 'parity',
  LINK_SECRET: 'parity',
  MCP_DRAFT_SECRET: 'parity',
  RESEND_API_KEY: 'parity',
  EMAIL_FROM: 'parity@example.com',
}

const WEB_ONLY_ENV: Record<string, string> = {
  TWILIO_ACCOUNT_SID: 'parity',
  TWILIO_AUTH_TOKEN: 'parity',
  TWILIO_FROM: 'parity',
}

export async function startStack({ port, apiPort, pgPort, dbName, logDir }: Options): Promise<Stack> {
  const py = await resolvePy()
  const givenDb = process.env.E2E_DATABASE_URL
  const baseUrl = `http://127.0.0.1:${port}`
  const apiUrl = `http://127.0.0.1:${apiPort}`
  const databaseUrl = givenDb ?? `postgres://postgres@127.0.0.1:${pgPort}/${dbName}`
  const setupLog = openSync(join(logDir, 'setup.log'), 'a')
  const apiLog = openSync(join(logDir, 'api.log'), 'a')
  const webLog = openSync(join(logDir, 'web.log'), 'a')
  const children: ChildProcess[] = []
  const stop = async () => {
    for (const child of children.reverse()) {
      try {
        if (child.pid) process.kill(-child.pid, 'SIGTERM')
      } catch { /* gone */ }
    }
    children.length = 0
  }
  const killApi = async () => {
    const i = children.findIndex((child) => child.spawnargs.join(' ').includes('uvicorn'))
    if (i < 0) throw new Error('API child not found')
    const [apiChild] = children.splice(i, 1)
    try {
      if (apiChild.pid) process.kill(-apiChild.pid, 'SIGKILL')
    } catch { /* gone */ }
    const deadline = Date.now() + 30_000
    while (await fetch(`${apiUrl}/api/health`).then(() => true, () => false)) {
      if (Date.now() > deadline) throw new Error('API did not die')
      await sleep(500)
    }
  }
  const sh = (cmd: string, args: string[], env?: Record<string, string>) => new Promise<void>((done, fail) => {
    const child = spawn(cmd, args, { stdio: ['ignore', setupLog, setupLog], env: { ...process.env, ...env } })
    child.on('exit', (code) => (code === 0 ? done() : fail(new Error(`${cmd} ${args.join(' ')} exited ${code}`))))
  })
  try {
    if (givenDb) {
      await recreateDb(adminUrl(databaseUrl), new URL(databaseUrl).pathname.replace(/^\//, '') || dbName)
    } else {
      const pgbin = await pgBinDir(py)
      if (!pgbin) throw new Error('no Postgres binaries: set E2E_DATABASE_URL to an existing server, or install the backend dev extra so Python has pgserver')
      const ready = await sh(join(pgbin, 'pg_isready'), ['-h', '127.0.0.1', '-p', String(pgPort)]).then(() => true, () => false)
      if (!ready) {
        const dataDir = join(process.env.HOME ?? '/tmp', 'e2eweb-pg')
        await sh(join(pgbin, 'initdb'), ['-D', dataDir, '-E', 'UTF8']).catch(() => undefined)
        const pg: ChildProcess = spawn(join(pgbin, 'postgres'), ['-D', dataDir, '-p', String(pgPort), '-h', '127.0.0.1', '-k', dataDir, '-c', 'max_connections=100', '-c', 'fsync=off', '-c', 'synchronous_commit=off', '-c', 'full_page_writes=off', '-c', 'shared_buffers=128MB'], {
          detached: true, stdio: ['ignore', setupLog, setupLog],
        })
        children.push(pg)
        const pgDeadline = Date.now() + 60_000
        while (!(await sh(join(pgbin, 'pg_isready'), ['-h', '127.0.0.1', '-p', String(pgPort)]).then(() => true, () => false))) {
          if (Date.now() > pgDeadline) throw new Error('Postgres did not start.')
          await sleep(1000)
        }
      }
      await sh(join(pgbin, 'psql'), ['-h', '127.0.0.1', '-p', String(pgPort), '-U', 'postgres', '-d', 'postgres', '-c', `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${dbName}' AND pid <> pg_backend_pid()`]).catch(() => undefined)
      await sh(join(pgbin, 'dropdb'), ['-h', '127.0.0.1', '-p', String(pgPort), '-U', 'postgres', '--if-exists', dbName])
      await sh(join(pgbin, 'createdb'), ['-h', '127.0.0.1', '-p', String(pgPort), '-U', 'postgres', dbName])
    }
    const migrateEnv = { ...TEST_ENV, DATABASE_URL: databaseUrl }
    await sh(py, ['-m', 'app.migrate'], { ...process.env, ...migrateEnv, PYTHONPATH: join(ROOT, 'backend') })
    const api: ChildProcess = spawn(py, ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(apiPort)], {
      cwd: join(ROOT, 'backend'), detached: true, stdio: ['ignore', apiLog, apiLog],
      env: { ...process.env, ...TEST_ENV, DATABASE_URL: databaseUrl },
    })
    children.push(api)
    const apiDeadline = Date.now() + 120_000
    while (!(await fetch(`${apiUrl}/api/health`).then((r) => r.ok, () => false))) {
      if (api.exitCode !== null) throw new Error('Python API exited (see api.log)')
      if (Date.now() > apiDeadline) throw new Error('Python API did not answer within 2 minutes.')
      await sleep(2000)
    }
    const web: ChildProcess = spawn('npx', ['next', 'start', '-p', String(port), '-H', '127.0.0.1'], {
      cwd: ROOT, detached: true, stdio: ['ignore', webLog, webLog],
      env: {
        ...process.env, ...TEST_ENV, ...WEB_ONLY_ENV, DATABASE_URL: undefined, TEST_DATABASE_URL: undefined, API_URL: apiUrl,
        APP_URL: baseUrl, NEXT_PUBLIC_APP_URL: baseUrl, PORT: String(port),
      },
    })
    children.push(web)
    const webDeadline = Date.now() + 180_000
    while (!(await fetch(`${baseUrl}/login`, { redirect: 'manual' }).then((r) => r.status > 0, () => false))) {
      if (web.exitCode !== null) throw new Error('next start exited (see web.log)')
      if (Date.now() > webDeadline) throw new Error('next start did not answer within 3 minutes.')
      await sleep(2000)
    }
    return { baseUrl, apiUrl, stop, killApi }
  } catch (error) {
    await stop()
    throw error
  }
}
