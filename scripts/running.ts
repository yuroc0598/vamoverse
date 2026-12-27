import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT, appFolderOf, commandOf, ifClosed, isHere, othersRunning, runsScript, theScripts } from './port-owner'

export interface Running { pid: number; port: number; ready: boolean; closing: boolean; children: number[] }

const fileOf = (script: string) => join(ROOT, `.data/${script}.json`)

function read(file: string): Running | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Running
  } catch {
    return null
  }
}

export function running(script: string): Running | null {
  const found = read(fileOf(script))
  return found && runsScript(commandOf(found.pid), script) && isHere(appFolderOf(found.pid)) ? found : null
}

export const leftFrom = (script: string): Running | null => (running(script) ? null : read(fileOf(script)))

export function hold(script: string, port: number): { set(change: Partial<Running>): void; release(): void } {
  const file = fileOf(script)
  let mine: Running = { pid: process.pid, port, ready: false, closing: false, children: [] }
  const taken = (pids: number[] = []) => new Error(`npm run ${script === 'dev' ? 'dev' : 'db:dev'} is already running in this folder.${ifClosed(pids)}`)
  mkdirSync(join(ROOT, '.data'), { recursive: true })
  const others = othersRunning(script)
  if (running(script) || others.length) throw taken(theScripts(others))
  try {
    if (existsSync(file)) {
      const old = read(file)?.pid
      const aside = `${file}.${process.pid}`
      renameSync(file, aside)
      if (read(aside)?.pid !== old) {
        renameSync(aside, file)
        throw taken()
      }
      rmSync(aside)
    }
    writeFileSync(file, JSON.stringify(mine), { flag: 'wx' })
  } catch (error) {
    throw ['EEXIST', 'ENOENT'].includes((error as NodeJS.ErrnoException).code ?? '') ? taken() : error
  }
  return {
    set(change) {
      mine = { ...mine, ...change }
      writeFileSync(`${file}.next`, JSON.stringify(mine))
      renameSync(`${file}.next`, file)
    },
    release() {
      if (read(file)?.pid === process.pid) rmSync(file, { force: true })
    },
  }
}
