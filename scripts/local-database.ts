import { spawn, type ChildProcess } from 'node:child_process'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { Client } from 'pg'
import { localDatabase, portTaken, type LocalDatabase } from './local-settings'
import { newerMigrations, waitingMigrations } from './migrations'
import { ROOT, howToStop, isOurDatabase, ownerOf } from './port-owner'
import { running } from './running'
import { NOBODY } from './dev-db'

const PATIENCE_MS = 5 * 60_000

export type DatabaseEnv = Record<string, string | undefined>
export type Starting = (pid: number | undefined, stop: () => Promise<void>) => void

async function ask<T>(url: string, question: string): Promise<T[]> {
  const client = new Client({ connectionString: url, connectionTimeoutMillis: 5000 })
  client.on('error', () => undefined)
  await client.connect()
  try {
    return (await client.query(question)).rows as T[]
  } finally {
    await client.end()
  }
}

async function appliedIn(url: string): Promise<string[]> {
  const [{ known }] = await ask<{ known: boolean }>(url, `SELECT to_regclass('schema_migrations') IS NOT NULL AS known`)
  return known ? (await ask<{ version: string }>(url, 'SELECT version FROM schema_migrations')).map((row) => row.version) : []
}

async function checkOther(database: LocalDatabase): Promise<DatabaseEnv> {
  const applied = await appliedIn(database.url).catch((error: Error) => {
    throw new Error(`The database in .env.local (${database.where}) doesn’t answer: ${error.message || 'no connection'}.\n  npm run dev doesn’t start this database by itself, so start it and run this again.`)
  })
  const waiting = waitingMigrations(applied)
  if (waiting.length) {
    throw new Error(`The database in .env.local (${database.where}) needs ${waiting.length} migrations.\n`
      + '  npm run dev doesn’t look after this database, so nothing was changed. If it’s a test database and you want that: npm run db:migrate')
  }
  console.log(`✓ database: ${database.where} (your own, from .env.local)`)
  return {}
}

async function ended(child: ChildProcess, ms: number): Promise<void> {
  const until = Date.now() + ms
  while (child.exitCode === null && child.signalCode === null && Date.now() < until) await sleep(100)
}

async function start(port: number, env: DatabaseEnv, starting: Starting): Promise<void> {
  console.log(`▶ starting this folder’s database on port ${port}`)
  const child = spawn(process.execPath, ['--import', 'tsx', join(ROOT, 'scripts/dev-db.ts'), '--with-people'], { cwd: ROOT, detached: true, stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, ...env } })
  starting(child.pid, async () => {
    child.kill('SIGTERM')
    await ended(child, 10_000)
  })
  const ready = () => {
    const now = running('dev-db')
    return now?.pid === child.pid && now?.port === port && now.ready
  }
  while (!ready()) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error('The database didn’t start, see the lines above. Nothing else was started.')
    await sleep(200)
  }
  const pids = (await ownerOf(port))?.pids
  if (pids?.length !== 1 || pids[0] !== child.pid) throw new Error(`Port ${port} doesn’t clearly belong to the database that was just started, so nothing else was started.`)
}

async function untilStarted(): Promise<void> {
  const until = Date.now() + PATIENCE_MS
  while (running('dev-db')?.ready === false) {
    if (Date.now() > until) throw new Error('This folder’s database is still starting in another window after 5 minutes. Look there.')
    await sleep(500)
  }
}

async function upToDate(url: string): Promise<boolean> {
  const applied = await appliedIn(url)
  const newer = newerMigrations(applied)
  if (newer.length) console.log(`! Your test data is from a newer version of the app (${newer.at(-1)}), some pages may not work here. Copies from before are in .data/copies.`)
  return waitingMigrations(applied).length === 0
}

export async function startDatabase(starting: Starting): Promise<DatabaseEnv> {
  const database = await localDatabase()
  if (!database.own) return checkOther(database)
  const env: DatabaseEnv = { DATABASE_URL: database.url, DEV_DB_PORT: String(database.port), PGHOSTADDR: undefined, PGSERVICE: undefined }
  await untilStarted()
  const owner = await ownerOf(database.port)
  if (owner && !isOurDatabase(owner)) throw portTaken(database.port, owner)
  if (!owner) await start(database.port, env, starting)
  else if (await upToDate(database.url)) {
    console.log(`✓ this folder’s database is already running on port ${database.port}`)
    if ((await ask(database.url, 'SELECT 1 FROM users LIMIT 1')).length === 0) console.log(NOBODY)
  } else {
    throw new Error(`This folder’s database runs in another window since before the last update (npm run db:dev, process ${owner.pids[0]}).\n`
      + '  Stop it there (Ctrl-C), then run this again. npm run dev starts the database by itself now, and keeps a copy of your test data before it updates it.'
      + howToStop('dev-db', owner))
  }
  return env
}
