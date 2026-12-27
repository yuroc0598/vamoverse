import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { ROOT, ifClosed, isHere, isOurDatabase, nameOf, ownerOf, type Owner } from './port-owner'
import { running } from './running'

const FILE = join(ROOT, '.env.local')
const FIRST_PORT = 5433
const LAST_PORT = 5449
const HERE = ['127.0.0.1', 'localhost', '[::1]']
const isKept = (port: number) => port >= FIRST_PORT && port <= LAST_PORT
const urlOn = (port: number) => `postgres://postgres@127.0.0.1:${port}/postgres`

export interface LocalDatabase { url: string; port: number; own: boolean; where: string }

export function onThisComputer(url: string): boolean {
  try {
    return HERE.includes(new URL(url).hostname)
  } catch {
    return false
  }
}

export function databaseAt(url: string): LocalDatabase {
  let parts: URL
  try {
    parts = new URL(url)
  } catch {
    throw new Error('DATABASE_URL can’t be read as an address. Nothing was started.')
  }
  const where = `${parts.host}${parts.pathname}`
  if (!HERE.includes(parts.hostname) || [...parts.searchParams.keys()].some((key) => /^(host|hostaddr|port|service)$/i.test(key))) {
    throw new Error(`DATABASE_URL points to ${where}, and that isn’t clearly a database on this computer.\n`
      + '  Starting the app changes its database, so it only starts with a database on this computer. Nothing was started or changed.')
  }
  const port = Number(parts.port || 5432)
  const own = parts.username === 'postgres' && !parts.password && parts.pathname === '/postgres' && isKept(port)
  return { url: own ? urlOn(port) : url, port, own, where }
}

async function freePort(): Promise<number> {
  for (let port = FIRST_PORT; port <= LAST_PORT; port += 1) {
    const owner = await ownerOf(port)
    if (!owner || isOurDatabase(owner)) return port
  }
  throw new Error(`Every port from ${FIRST_PORT} to ${LAST_PORT} is in use, so there’s none for this folder’s database.`)
}

export function portTaken(port: number, owner: Owner): Error {
  const who = isHere(owner.folder) ? `another program of this folder (${owner.program}, process ${owner.pids[0]})` : owner.folder ? `the database of ${owner.folder} (process ${owner.pids[0]})` : nameOf(owner)
  return new Error(`Port ${port} is used by ${who}, not by this folder’s database.\n  Stop it there, or ${existsSync(FILE)
    ? `give this folder a port of its own: change ${port} in its .env.local to another number from ${FIRST_PORT} to ${LAST_PORT}`
    : 'use npm run dev, it finds a free port by itself'}. Nothing was started or changed.`)
}

function checkOpen(port: number): void {
  const open = running('dev-db')
  if (!open || open.port === port) return
  throw new Error(`This folder’s database already runs on port ${open.port} in another window (npm run db:dev, process ${open.pid}), and this start is set to port ${port}.\n`
    + `  Stop it there (Ctrl-C), then run this again. Nothing was started or changed.${ifClosed([open.pid])}`)
}

async function makeSettings(): Promise<void> {
  const inShell = process.env.DATABASE_URL?.trim()
  const asked = inShell ? databaseAt(inShell) : null
  if (asked && !asked.own) {
    throw new Error(`DATABASE_URL is ${asked.where} in this terminal, and this folder has no .env.local yet.\n`
      + '  "unset DATABASE_URL" gives it a database of its own. To use yours, write it into .env.local. Nothing was started or changed.')
  }
  const wanted = process.env.DEV_DB_PORT?.trim()
  const open = running('dev-db')?.port ?? 0
  const port = asked?.port ?? (wanted ? Number(wanted) : isKept(open) ? open : await freePort())
  if (!isKept(port)) throw new Error(`DEV_DB_PORT is ${wanted} in this terminal, but this folder’s own database only uses the ports ${FIRST_PORT} to ${LAST_PORT}. Nothing was started or changed.`)
  checkOpen(port)
  const example = readFileSync(join(ROOT, '.env.example'), 'utf8')
  writeFileSync(FILE, example.replace(/^DATABASE_URL=.*$/m, `DATABASE_URL=${urlOn(port)}`), { flag: 'wx', mode: 0o600 })
  console.log(`✓ made .env.local from .env.example${port === FIRST_PORT ? '' : `, with port ${port} for this folder’s own database`}`)
}

export function fileSettings(): NodeJS.Dict<string> {
  return existsSync(FILE) ? parseEnv(readFileSync(FILE, 'utf8')) : {}
}

export function ownPort(): number {
  try {
    const database = databaseAt(fileSettings().DATABASE_URL ?? '')
    return database.own ? database.port : FIRST_PORT
  } catch {
    return FIRST_PORT
  }
}

export async function localDatabase(): Promise<LocalDatabase> {
  if (!existsSync(FILE)) await makeSettings()
  const inFile = fileSettings().DATABASE_URL?.trim()
  const inShell = process.env.DATABASE_URL?.trim()
  const database = databaseAt(inShell || inFile || urlOn(FIRST_PORT))
  const other = inShell && inFile ? databaseAt(inFile) : database
  if (other.url !== database.url) {
    throw new Error(`Two different databases are set: ${database.where} in this terminal and ${other.where} in .env.local.\n`
      + '  Keep only the address you want: "unset DATABASE_URL" makes this terminal use .env.local. Nothing was started or changed.')
  }
  const wanted = process.env.DEV_DB_PORT?.trim()
  if (database.own && wanted && Number(wanted) !== database.port) {
    throw new Error(`DEV_DB_PORT is ${wanted} in this terminal, but .env.local says port ${database.port}. Keep only the port you want: "unset DEV_DB_PORT" makes this terminal use .env.local.`)
  }
  if (database.own) checkOpen(database.port)
  return database
}
