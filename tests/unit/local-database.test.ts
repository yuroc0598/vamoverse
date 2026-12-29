import { execFileSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { join, resolve } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { databaseAt } from '../../scripts/local-settings'
import { groupIsOurs, othersRunning, ownerOf, runsScript } from '../../scripts/port-owner'
import { PYTHON } from '../../scripts/python'
import { AppFolder } from '../setup/app-folder'

const FILES = readdirSync('db/migrations').filter((name) => name.endsWith('.sql')).sort()
const PS = execFileSync('which', ['ps'], { encoding: 'utf8' }).trim()
const LISTENS = `const server = require('net').createServer().listen(Number(process.argv[1]), '127.0.0.1', () => console.log('listening'))`

let app: AppFolder

function freePort(): Promise<number> {
  return new Promise((done) => {
    const server = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo
      server.close(() => done(port))
    })
  })
}

async function portForDatabases(): Promise<number> {
  for (let port = 5449; port > 5433; port -= 1) if (!(await ownerOf(port))) return port
  throw new Error('every port for databases is in use')
}

async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 600 && !done(); i += 1) await new Promise((next) => setTimeout(next, 50))
  expect(done()).toBe(true)
}

function migrations(names: string[]): void {
  mkdirSync(app.at('db/migrations'), { recursive: true })
  for (const name of names) cpSync(join('db/migrations', name), app.at(`db/migrations/${name}`))
}

async function listener(folder: string, port: number, title = 'node') {
  const child = app.node(['-e', `process.chdir(${JSON.stringify(folder)}); process.title = ${JSON.stringify(title)}; ${LISTENS}`, String(port)])
  await until(() => child.text().includes('listening'))
  return child
}

beforeEach(() => {
  app = new AppFolder(resolve('e2e-results'))
  app.write('backend/run.sh', `#!/bin/bash
cd "$(dirname "$0")"
case "$1" in
  migrate) exec ${PYTHON} -m app.migrate ;;
  seed) exit 0 ;;
  *) echo "the server gets $DATABASE_URL"; exit 3 ;;
esac
`)
  chmodSync(app.at('backend/run.sh'), 0o755)
  symlinkSync(resolve('backend/app'), app.at('backend/app'))
  app.program('ps', `for word in "$@"; do case "$word" in *=*,*) echo "a Mac takes everything after the first = as the heading" >&2; exit 64;; esac; done\nexec ${PS} "$@"`)
  app.write('tsconfig.json', JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'esnext', moduleResolution: 'bundler', esModuleInterop: true, paths: { '@/*': ['../../src/*'] } } }))
})
afterEach(() => app.close())

describe('the address in DATABASE_URL', () => {
  it('belongs to this folder only on this computer and on the ports kept for it', () => {
    expect(databaseAt('postgres://postgres@127.0.0.1:5433/postgres')).toMatchObject({ own: true, port: 5433 })
    expect(databaseAt('postgres://postgres@localhost:5440/postgres')).toMatchObject({ own: true, port: 5440 })
    for (const url of ['postgres://me@localhost:5433/postgres', 'postgres://postgres@localhost/postgres', 'postgres://postgres:word@127.0.0.1:5433/postgres', 'postgres://postgres@127.0.0.1:5433/mine']) {
      expect(databaseAt(url)).toMatchObject({ own: false })
    }
  })

  it('is the same one, however this computer is called in it', () => {
    expect(databaseAt('postgres://postgres@localhost:5433/postgres').url).toBe(databaseAt('postgres://postgres@127.0.0.1:5433/postgres').url)
  })

  it('is refused if it isn’t clearly on this computer, and the password isn’t repeated', () => {
    for (const url of ['postgres://app:secret@db.example.com/app', 'postgres://postgres@127.0.0.1:5433/postgres?host=db.example.com', 'postgres://postgres@127.0.0.1:5433/postgres?service=live', 'postgres:///postgres?host=/tmp', 'nonsense']) {
      expect(() => databaseAt(url)).toThrow(/Nothing was started/)
    }
    expect(() => databaseAt('postgres://app:secret@db.example.com/app')).toThrow(/^(?!.*secret).*db\.example\.com/)
  })
})

describe('a start in another window', () => {
  it('is only Node running that script, not every program with its name', () => {
    for (const command of ['node --import tsx /Users/me/My apps/vamoverse/scripts/dev.ts', '/usr/bin/node-22 --import tsx scripts/dev.ts -H 0.0.0.0', 'node --require /a/node_modules/tsx/dist/preflight.cjs --import file:///a/node_modules/tsx/dist/loader.mjs scripts/dev.ts']) {
      expect(runsScript(command, 'dev')).toBe(true)
    }
    for (const command of ['vim scripts/dev.ts', 'sh -c tsx scripts/dev.ts', 'node /a/node_modules/.bin/eslint scripts/dev.ts', 'bash -c node --import tsx scripts/dev.ts.bak', 'node --import tsx scripts/dev-db.ts', 'tail -f /tmp/tsx scripts/dev.ts']) {
      expect(runsScript(command, 'dev')).toBe(false)
    }
  })
})

describe('who listens on a port', () => {
  it('is found by its folder, also when it has given itself another name', async () => {
    const [free, ours, strange] = [await freePort(), await freePort(), await freePort()]
    const website = await listener(app.path, ours, 'next-server (v16.4.6)')
    await listener('/', strange)
    expect(await ownerOf(free)).toBeNull()
    expect(await ownerOf(ours)).toMatchObject({ folder: app.path, pids: [website.child.pid] })
    expect(await ownerOf(strange)).toMatchObject({ folder: null, program: expect.stringContaining('node') })
    expect(groupIsOurs(process.pid)).toBe(false)
  })
})

const script = (name: string, env: Record<string, string>) => app.node(['--import', 'tsx', `scripts/${name}.ts`], env)

describe('npm run dev', () => {
  it('stops at another program’s port, leaves that one alone, and makes nothing', async () => {
    const port = await freePort()
    const other = await listener('/', port)
    const { code, text } = await script('dev', { PORT: String(port), API_PORT: String(await freePort()) }).ended
    expect(code).toBe(1)
    expect(text).toContain(`Port ${port} is used by another program`)
    expect(text).not.toContain('kill')
    expect([other.child.exitCode, existsSync(app.at('.data/pglite')), existsSync(app.at('.env.local'))]).toEqual([null, false, false])
  })

  it('names another folder’s website, but no way to end it', async () => {
    const port = await freePort()
    app.write('other/scripts/dev-db.ts', '')
    app.write('other/package.json', '{}')
    const website = await listener(app.at('other'), port, 'next-server (v16.4.6)')
    const { code, text } = await script('dev', { PORT: String(port), API_PORT: String(await freePort()) }).ended
    expect(code).toBe(1)
    expect(text).toContain(`the website of ${app.at('other')} (process ${website.child.pid}), not by this folder`)
    expect(text).not.toContain('kill')
  })

  it('names the process to stop if this folder’s website still runs without a window', async () => {
    const port = await freePort()
    const website = await listener(app.path, port, 'next-server (v16.4.6)')
    const { code, text } = await script('dev', { PORT: String(port), API_PORT: String(await freePort()) }).ended
    expect(code).toBe(1)
    expect(text).toContain(`This folder’s website is already running on port ${port}`)
    expect(text).toContain(`this stops it: kill ${website.child.pid}\n`)
  })

  it('stops at a database that isn’t on this computer, and leaves the settings alone', async () => {
    const settings = 'DATABASE_URL=postgres://app:secret@db.example.com/app\nAUTH_SECRET=mine\n'
    app.write('.env.local', settings)
    const { code, text } = await script('dev', { PORT: String(await freePort()), API_PORT: String(await freePort()) }).ended
    expect(code).toBe(1)
    expect(text).toContain('db.example.com')
    expect(text).not.toContain('secret')
    expect([app.read('.env.local'), existsSync(app.at('.data/pglite'))]).toEqual([settings, false])
  })
})

describe('this folder’s database', () => {
  const start = async (port?: number) => {
    const run = script('dev-db', { DEV_DB_PORT: String(port ?? await freePort()) })
    await until(() => run.text().includes('Dev database ready') || run.child.exitCode !== null)
    return run
  }
  const stop = async (run: Awaited<ReturnType<typeof start>>) => {
    run.child.kill('SIGTERM')
    expect((await run.ended).code).toBe(0)
  }
  const inside = async (folder: string, change?: string, look?: string) => {
    const db = await PGlite.create({ dataDir: folder })
    if (change) await db.exec(change)
    const seen = look ? { seen: (await db.query(look)).rows } : {}
    const { rows: [found] } = await db.query(`SELECT (SELECT count(*)::int FROM schema_migrations) AS migrations, (SELECT string_agg(display_name, ',') FROM users) AS people`)
    await db.close()
    return { ...(found as { migrations: number; people: string | null }), ...seen }
  }

  const startApp = async (env: Record<string, string> = {}) => script('dev', { PORT: String(await freePort()), API_PORT: String(await freePort()), ...env }).ended
  const at = (port: number) => `postgres://postgres@127.0.0.1:${port}/postgres`

  it('is used where it already runs, also if there’s no .env.local yet', async () => {
    migrations(FILES.slice(0, 3))
    const port = await portForDatabases()
    const window = await start(port)
    const { text } = await startApp()
    expect(text).toContain(`already running on port ${port}`)
    expect(text).toContain(`the server gets ${at(port)}`)
    expect(app.read('.env.local')).toContain(`DATABASE_URL=${at(port)}\n`)
    expect(window.child.exitCode).toBeNull()
    await stop(window)
  })

  it('isn’t mixed up with the port in .env.local: the start stops, and nothing changes', async () => {
    migrations(FILES.slice(0, 3))
    const port = await portForDatabases()
    const window = await start(port)
    app.write('.env.local', `DATABASE_URL=${at(port - 1)}\n`)
    const { code, text } = await startApp()
    expect(code).toBe(1)
    expect(text).toContain(`already runs on port ${port}`)
    expect(text).toContain(`this stops it: kill ${window.child.pid}\n`)
    expect(text).not.toContain('the server gets')
    expect([app.read('.env.local'), window.child.exitCode]).toEqual([`DATABASE_URL=${at(port - 1)}\n`, null])
    await stop(window)
  })

  it('gets the port the terminal asks for, and a missing .env.local is made with it', async () => {
    migrations(FILES.slice(0, 3))
    const port = await portForDatabases()
    const { text } = await startApp({ DEV_DB_PORT: String(port) })
    expect(text).toContain(`the server gets ${at(port)}`)
    expect(app.read('.env.local')).toContain(`DATABASE_URL=${at(port)}\n`)
  })

  it.each([
    ['another database on this computer', { DATABASE_URL: 'postgres://me:secret@localhost:5432/mine' }],
    ['a port that isn’t kept for these databases', { DEV_DB_PORT: '6000' }],
    ['a port that isn’t a number', { DEV_DB_PORT: 'none' }],
  ])('isn’t made if the terminal asks for %s and there’s no .env.local', async (_what, env) => {
    const { code, text } = await startApp(env)
    expect(code).toBe(1)
    expect(text).toContain('Nothing was started or changed')
    expect(text).not.toContain('secret')
    expect([app.read('.env.local'), existsSync(app.at('.data/pglite'))]).toEqual(['', false])
  })

  it('isn’t made on a port somebody else uses, and nothing is left behind', async () => {
    migrations(FILES.slice(0, 3))
    const port = await portForDatabases()
    const other = await listener('/', port)
    const { code, text } = await script('dev-db', { DEV_DB_PORT: String(port) }).ended
    expect(code).toBe(1)
    expect(text).toContain(`Port ${port} is used by another program`)
    expect([other.child.exitCode, readdirSync(app.at('.data'))]).toEqual([null, []])
  })

  it('is copied before new migrations change it, and the printed line brings the copy back', async () => {
    const old = FILES.filter((name) => name < '0170')
    migrations(old)
    const first = await start()
    expect(first.text()).not.toContain('copy')
    await stop(first)
    await inside(app.at('.data/pglite'), `INSERT INTO users (id, email, display_name) VALUES ('usr_mine', 'mine@example.com', 'My own')`)
    migrations(FILES)
    const second = await start()
    await stop(second)
    expect(second.text()).toMatch(/kept a copy[\s\S]*applied \d+ migrations/)
    expect(await inside(app.at('.data/pglite'))).toEqual({ migrations: FILES.length, people: 'My own' })
    const line = second.text().match(/run: (mv .*)/)![1]
    execFileSync('bash', ['-c', line], { cwd: app.path, stdio: 'ignore' })
    expect(await inside(app.at('.data/pglite'))).toEqual({ migrations: old.length, people: 'My own' })
    expect(await inside(app.at('.data/pglite-newer'))).toEqual({ migrations: FILES.length, people: 'My own' })
  }, 120_000)

  it('names who is in a camp for a price with nothing owed or paid, and leaves the row as it is', async () => {
    migrations(FILES.filter((name) => name < '0170'))
    const first = await start()
    expect(first.text()).not.toContain('nothing is owed or paid')
    await stop(first)
    const row = 'SELECT id, status, price_cents, payment_status, pay_method, updated_at::text FROM event_registrations ORDER BY id'
    await inside(app.at('.data/pglite'), `SET session_replication_role = replica;
      INSERT INTO events (id, kind, creator_provider_id, title, timezone, status) VALUES ('evt_camp', 'camp', 'pro_a', 'Winter Camp', 'America/New_York', 'published');
      INSERT INTO event_options (id, event_id, label, price_cents, day_ids) VALUES ('opt_a', 'evt_camp', 'Whole camp', 25500, '{}');
      INSERT INTO event_registrations (id, event_id, option_id, provider_id, player_name, booked_by_user_id, status, price_cents, payment_status, pay_method, photo_consent)
        VALUES ('reg_none', 'evt_camp', 'opt_a', 'pro_a', 'Noah Kim', 'usr_a', 'confirmed', 25500, 'none', NULL, false), ('reg_owes', 'evt_camp', 'opt_a', 'pro_a', 'Mia Park', 'usr_b', 'confirmed', 25500, 'due', 'cash', false)`)
    const before = await inside(app.at('.data/pglite'), undefined, row)
    migrations(FILES)
    const second = await start()
    await stop(second)
    expect(second.text()).toContain('nothing is owed or paid: Noah Kim (Winter Camp, $255).')
    expect(second.text()).toContain('Nothing was charged or changed.')
    expect(await inside(app.at('.data/pglite'), undefined, row)).toEqual({ ...before, migrations: FILES.length })
  }, 120_000)

  it('is refused if it’s a link to another folder, and that one stays as it is', async () => {
    migrations(FILES.slice(0, 3))
    app.write('elsewhere/PG_VERSION', '17')
    app.write('.data/keep', '')
    symlinkSync(app.at('elsewhere'), app.at('.data/pglite'))
    const { code, text } = await script('dev-db', { DEV_DB_PORT: String(await freePort()) }).ended
    expect(code).toBe(1)
    expect(text).toContain('.data/pglite is a link to another folder')
    expect(readdirSync(app.at('elsewhere'))).toEqual(['PG_VERSION'])
  })

  it('is only put in place once it’s complete, and what a broken-off start has left doesn’t count', async () => {
    migrations(FILES.slice(0, 3))
    app.write('.data/pglite-making/PG_VERSION', 'half')
    const run = await start()
    await stop(run)
    expect(run.text()).toContain('There’s nobody in this database yet')
    expect(readdirSync(app.at('.data'))).toEqual(['pglite'])
  })

  it('is found while it runs, with the columns the way a Mac wants them', async () => {
    migrations(FILES.slice(0, 3))
    const run = await start()
    const seen = await app.node(['--import', 'tsx', '-e', `const { othersRunning, groupIsOurs } = require('./scripts/port-owner'); const pids = othersRunning('dev-db'); console.log(pids.join(), groupIsOurs(${process.pid}))`]).ended
    expect(seen.text.trim()).toBe(`${run.child.pid} false`)
    expect(othersRunning('dev-db')).not.toContain(run.child.pid)
    await stop(run)
  })

  it('stays as it was if a migration breaks, and starts only once per folder', async () => {
    migrations(FILES.slice(0, 3))
    app.start('tail', ['-f', 'scripts/dev-db.ts'])
    const first = await start()
    const second = await script('dev-db', { DEV_DB_PORT: String(await freePort()) }).ended
    expect([second.code, second.text.trim()]).toEqual([1, `npm run db:dev is already running in this folder.\n  If that window is already closed, this stops it: kill ${first.child.pid}`])
    await stop(first)
    writeFileSync(app.at('db/migrations/9999_broken.sql'), 'CREATE TABLE half (id int); SELECT no_such_function();')
    const broken = await start()
    expect((await broken.ended).code).toBe(1)
    rmSync(app.at('db/migrations/9999_broken.sql'))
    const again = await start()
    await stop(again)
    expect(again.text()).not.toContain('applied')
    expect(readdirSync(app.at('.data'))).toEqual(['pglite'])
  }, 120_000)
})
