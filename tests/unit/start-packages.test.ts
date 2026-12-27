import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, symlinkSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppFolder } from '../setup/app-folder'

const WANTS = { tsx: '^1.0.0', left: '^2.0.0' }
const HERE = {
  'node_modules/tsx': { version: '1.0.0', integrity: 'sha512-tsx' },
  'node_modules/left': { version: '2.0.0', integrity: 'sha512-left' },
}
const ELSEWHERE = { 'node_modules/only-on-windows': { version: '3.0.0', integrity: 'sha512-win', optional: true } }
const SAYS = `const said = process.argv.slice(2).join()
console.log('hello ' + said)
process.exit(said === 'seven' ? 7 : 0)`

let app: AppFolder
const lock = (packages: object) => JSON.stringify({ lockfileVersion: 3, packages: { '': { dependencies: WANTS }, ...packages } })
const installs = () => app.read('npm.log').split('\n').filter(Boolean)
const start = (...args: string[]) => app.node(['scripts/start.mjs', 'hello', ...args]).ended

function dummies(folder: string): void {
  app.write(`${folder}/tsx/package.json`, JSON.stringify({ name: 'tsx', exports: './dist/loader.mjs' }))
  app.write(`${folder}/tsx/dist/loader.mjs`, SAYS)
  app.write(`${folder}/left/package.json`, JSON.stringify({ name: 'left' }))
  app.write(`${folder}/.package-lock.json`, JSON.stringify({ packages: HERE }))
}

describe('starting the app when the packages', () => {
  beforeEach(() => {
    app = new AppFolder(tmpdir())
    app.write('package.json', JSON.stringify({ dependencies: WANTS }))
    app.write('package-lock.json', lock({ ...HERE, ...ELSEWHERE }))
    dummies('node_modules')
    dummies('new')
    app.program('npm', 'echo "$*" >> npm.log; sleep 0.5; [ -f refuse ] && exit 1; rm -rf node_modules; mkdir node_modules; cp -r new/. node_modules')
  })
  afterEach(() => app.close())

  it('fit: it starts at once, hands the words on, and ends with the same number', async () => {
    expect(await start('a', 'b')).toEqual({ code: 0, text: 'hello a,b\n' })
    expect((await start('seven')).code).toBe(7)
    expect(installs()).toEqual([])
  })

  it('are missing: it installs them once, and not again the next time', async () => {
    rmSync(app.at('node_modules'), { recursive: true })
    expect((await start()).text).toContain('installing the packages')
    expect((await start()).text).toBe('hello \n')
    expect(installs()).toEqual(['ci --include=dev --no-audit --no-fund'])
  })

  it('have another version than package-lock.json: it installs them', async () => {
    app.write('package-lock.json', lock({ ...HERE, 'node_modules/left': { version: '2.1.0', integrity: 'sha512-new' } }))
    await start()
    expect(installs()).toHaveLength(1)
  })

  it('look complete, but the one that starts everything is broken or a folder is gone: it installs them', async () => {
    rmSync(app.at('node_modules/tsx/dist/loader.mjs'))
    expect((await start()).text).toContain('hello')
    expect(installs()).toHaveLength(1)
    rmSync(app.at('node_modules/left'), { recursive: true })
    await start()
    expect(installs()).toHaveLength(2)
  })

  it('can’t be known, because package.json and package-lock.json differ: it stops and changes nothing', async () => {
    app.write('package.json', JSON.stringify({ dependencies: { ...WANTS, right: '^1.0.0' } }))
    const { code, text } = await start()
    expect([code, installs()]).toEqual([1, []])
    expect(text).toContain('package.json and package-lock.json name different packages')
    expect(text).not.toContain('git ')
  })

  it.each(['node_modules', 'backend/.venv', '.data'])('fit, but %s is a link to another folder: it stops, and the other folder stays as it is', async (name) => {
    mkdirSync(app.at('backend'), { recursive: true })
    if (existsSync(app.at(name))) renameSync(app.at(name), app.at('elsewhere'))
    app.write('elsewhere/mine', 'mine')
    const before = readdirSync(app.at('elsewhere')).sort()
    symlinkSync(app.at('elsewhere'), app.at(name))
    const { code, text } = await start()
    expect([code, installs(), readdirSync(app.at('elsewhere')).sort()]).toEqual([1, [], before])
    expect(text).toContain(`${name} is a link to another folder`)
  })

  it('can’t be installed: it says so and starts nothing', async () => {
    rmSync(app.at('node_modules'), { recursive: true })
    app.write('refuse', '')
    const { code, text } = await start()
    expect(code).toBe(1)
    expect(text).toContain('The packages couldn’t be installed')
    expect(text).not.toContain('hello')
    expect(existsSync(app.at('.data/setup.pid'))).toBe(false)
  })

  it.each(['dev', 'dev-db'])('have changed while an old %s window is open: it stops, that window keeps its packages, and the line for a closed window ends it', async (name) => {
    const waits = 'setInterval(() => undefined, 1000)'
    app.write('node_modules/.bin/tsx', waits)
    app.write('node_modules/tsx/dist/old.mjs', `${waits}\nawait new Promise(() => undefined)`)
    app.write('package-lock.json', lock({ ...HERE, 'node_modules/left': { version: '2.1.0', integrity: 'sha512-new' } }))
    const around = app.node([app.at('node_modules/.bin/tsx'), `scripts/${name}.ts`])
    const elsewhere = app.start('bash', ['-c', `cd /; exec ${process.execPath} --import ${pathToFileURL(app.at('node_modules/tsx/dist/old.mjs')).href} scripts/${name}.ts`])
    const itself = app.node(['--import', pathToFileURL(app.at('node_modules/tsx/dist/old.mjs')).href, `scripts/${name}.ts`])
    const { code, text } = await start()
    expect([code, installs(), around.child.exitCode, itself.child.exitCode, elsewhere.child.exitCode, existsSync(app.at('node_modules/left'))]).toEqual([1, [], null, null, null, true])
    expect(text).toContain('still runs in another window')
    expect(text.trim().split('\n').at(-1)).toBe(`  If that window is already closed, this stops it: kill ${itself.child.pid}`)
  })

  it('are missing and two windows start at the same moment: one installs, the other waits, both start', async () => {
    rmSync(app.at('node_modules'), { recursive: true })
    const both = await Promise.all([start('one'), start('two')])
    expect(both.map((one) => one.code)).toEqual([0, 0])
    expect(both.map((one) => one.text).join('')).toContain('another window is setting this folder up')
    expect(installs()).toHaveLength(1)
  })

  it.each(['999999', ''])('were being installed when the computer went off: the next start isn’t blocked by "%s"', async (left) => {
    app.write('.data/setup.pid', left)
    utimesSync(app.at('.data/setup.pid'), new Date(0), new Date(0))
    expect(await start()).toEqual({ code: 0, text: 'hello \n' })
  })
})
