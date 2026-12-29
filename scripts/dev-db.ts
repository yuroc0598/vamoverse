import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import { spawn } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { fileSettings, ownPort, portTaken } from './local-settings'
import { waitingMigrations } from './migrations'
import { ownerOf } from './port-owner'
import { hold } from './running'

const DATA = '.data/pglite'
const MAKING = '.data/pglite-making'
const COPIES = '.data/copies'
const COUNTS = 'SELECT (SELECT count(*)::int FROM schema_migrations) AS migrations, (SELECT count(*)::int FROM users) AS people'

const IN_FOR_NOTHING = `SELECT r.player_name AS who, e.title, r.price_cents AS cents FROM event_registrations r JOIN events e ON e.id = r.event_id
  WHERE r.status = 'confirmed' AND r.price_cents > 0 AND r.payment_status = 'none' ORDER BY r.created_at, r.id`

export const NOBODY = '! There’s nobody in this database yet. npm run db:seed adds the test people.'

const stamp = () => new Date().toISOString().slice(0, 19).replace(/:/g, '-')
const countsIn = async (db: PGlite) => JSON.stringify((await db.query(COUNTS)).rows)

async function keepCopy(db: PGlite, next: string): Promise<string> {
  const copy = Buffer.from(await (await db.dumpDataDir('gzip')).arrayBuffer())
  const opened = await PGlite.create({ loadDataDir: new Blob([copy]) })
  const same = await countsIn(opened) === await countsIn(db)
  await opened.close()
  if (!same) throw new Error('The copy of the test data doesn’t match it, so nothing was changed.')
  const file = `${COPIES}/${stamp()}-before-${next.replace('.sql', '')}.tar.gz`
  mkdirSync(COPIES, { recursive: true })
  writeFileSync(`${file}.part`, copy, { flag: 'wx' })
  renameSync(`${file}.part`, file)
  return file
}

async function waitingIn(db: PGlite): Promise<string[]> {
  const [{ known }] = (await db.query<{ known: boolean }>(`SELECT to_regclass('schema_migrations') IS NOT NULL AS known`)).rows
  const applied = known ? (await db.query<{ version: string }>('SELECT version FROM schema_migrations')).rows : []
  return waitingMigrations(applied.map((row) => row.version))
}

async function hasNothing(db: PGlite): Promise<boolean> {
  const { rows } = await db.query<{ name: string }>(`SELECT quote_ident(table_name) AS name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> 'schema_migrations'`)
  for (const { name } of rows) if ((await db.query(`SELECT 1 FROM ${name} LIMIT 1`)).rows.length) return false
  return true
}

async function isEmpty(db: PGlite): Promise<boolean> {
  return (await db.query('SELECT 1 FROM users LIMIT 1')).rows.length === 0
}

async function tellInForNothing(db: PGlite): Promise<void> {
  if (!(await db.query<{ known: boolean }>(`SELECT to_regclass('event_registrations') IS NOT NULL AS known`)).rows[0].known) return
  const { rows } = await db.query<{ who: string; title: string; cents: number }>(IN_FOR_NOTHING)
  if (!rows.length) return
  const names = rows.slice(0, 5).map((row) => `${row.who} (${row.title}, $${(row.cents / 100).toFixed(2).replace('.00', '')})`).join(', ')
  console.log(`! In a camp that costs something, but nothing is owed or paid: ${names}${rows.length > 5 ? ` and ${rows.length - 5} more` : ''}.\n`
    + '  The start only looks at price and payment, it can’t tell why. Nothing was charged or changed.')
}

let close = async (): Promise<void> => undefined
let closing = false
let held: ReturnType<typeof hold> | undefined

async function open(folder: string): Promise<PGlite> {
  const db = await PGlite.create({ dataDir: folder })
  close = () => db.close()
  return db
}

async function runServer(word: string): Promise<boolean> {
  const child = spawn('backend/run.sh', [word], { stdio: ['ignore', 'inherit', 'inherit'], env: { LOG_LEVEL: 'warn', ...fileSettings(), ...process.env } })
  const before = close
  close = async () => { child.kill('SIGTERM'); await before() }
  const code = await new Promise((done) => child.on('exit', done))
  close = before
  return code === 0
}

async function serve(db: PGlite, port: number): Promise<{ stop(): Promise<void>; applied: string[] }> {
  const applied = await waitingIn(db)
  const server = new PGLiteSocketServer({ db, port, host: '127.0.0.1', maxConnections: 20 })
  await server.start()
  close = async () => { await server.stop(); await db.close() }
  if (!(await runServer('migrate'))) throw new Error('The database couldn’t be updated, see the lines above.')
  return { applied, stop: () => server.stop() }
}

async function addTestPeople(): Promise<boolean> {
  console.log('▶ adding the test people')
  const added = await runServer('seed')
  if (!added && !closing) console.log('! The test people weren’t added, see the lines above. The app starts without them.')
  return added
}

async function makeData(port: number, withPeople: boolean): Promise<void> {
  rmSync(MAKING, { recursive: true, force: true })
  const db = await open(MAKING)
  let complete = true
  if (withPeople) {
    const { stop } = await serve(db, port)
    complete = await addTestPeople()
    await stop()
  }
  await db.close()
  close = async () => undefined
  if (complete) renameSync(MAKING, DATA)
  else await makeData(port, false)
}

function checkData(): boolean {
  if (lstatSync(DATA, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`${DATA} is a link to another folder, and two apps on the same test data would break it. Nothing was started or changed.`)
  if (!existsSync(DATA) || readdirSync(DATA).length === 0) return false
  if (!existsSync(`${DATA}/PG_VERSION`)) throw new Error(`${DATA} isn’t a complete database, so nothing was started or changed. Copies from before updates are in ${COPIES}.`)
  return true
}

async function main(): Promise<void> {
  const port = Number(process.env.DEV_DB_PORT || ownPort())
  held = hold('dev-db', port)
  process.on('exit', held.release)
  const owner = await ownerOf(port)
  if (owner) throw portTaken(port, owner)
  process.env.DATABASE_URL = `postgres://postgres@127.0.0.1:${port}/postgres`
  if (!checkData()) await makeData(port, process.argv.includes('--with-people'))
  const db = await open(DATA)
  const waiting = await waitingIn(db)
  if (waiting.length && !(await hasNothing(db))) {
    const file = await keepCopy(db, waiting[0])
    console.log(`✓ kept a copy of your test data from before the update: ${file}\n`
      + `  To go back to it, stop the app and run: mv ${DATA} ${DATA}-newer && mkdir ${DATA} && tar xzf ${file} -C ${DATA}`)
  }
  const { applied } = await serve(db, port)
  if (await isEmpty(db)) console.log(NOBODY)
  await tellInForNothing(db)
  held.set({ ready: true })
  console.log(`Dev database ready at ${process.env.DATABASE_URL}${applied.length ? ` (applied ${applied.length > 3 ? `${applied.length} migrations` : applied.join(', ')})` : ''}`)
}

async function end(code: number): Promise<void> {
  if (closing) return
  closing = true
  try { held?.set({ ready: false, closing: true }) } catch {}
  await close().catch(() => undefined)
  process.exit(code)
}

if (require.main === module) {
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => void end(0))
  main().catch((error) => {
    if (!closing) console.error(error instanceof Error ? error.message : error)
    void end(1)
  })
}
