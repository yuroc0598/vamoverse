import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync } from 'node:fs'
import net from 'node:net'
import { basename, dirname, join } from 'node:path'

export const ROOT = realpathSync(join(__dirname, '..'))

export interface Owner { pids: number[]; folder: string | null; program: string }

function ask(tool: string, args: string[]): string | null {
  const answer = spawnSync(tool, args, { encoding: 'utf8' })
  return answer.error ? null : answer.stdout
}

const LSOF = existsSync('/usr/sbin/lsof') ? '/usr/sbin/lsof' : 'lsof'
const field = (text: string, key: string) => text.split('\n').filter((line) => line.startsWith(key)).map((line) => line.slice(1))

function look<T>(at: () => T, otherwise: T): T {
  try {
    return at()
  } catch {
    return otherwise
  }
}

function socketsOf(pid: string): string[] {
  return look(() => readdirSync(`/proc/${pid}/fd`), []).map((fd) => look(() => readlinkSync(`/proc/${pid}/fd/${fd}`), ''))
}

export function listenersFromProc(port: number): number[] {
  const wanted = port.toString(16).toUpperCase().padStart(4, '0')
  const rows = ['tcp', 'tcp6'].flatMap((name) => look(() => readFileSync(`/proc/net/${name}`, 'utf8'), '').split('\n').slice(1)).map((row) => row.trim().split(/\s+/))
  const sockets = new Set(rows.filter((row) => row[1]?.endsWith(`:${wanted}`) && row[3] === '0A').map((row) => `socket:[${row[9]}]`))
  if (!sockets.size) return []
  return readdirSync('/proc').filter((name) => /^\d+$/.test(name) && socketsOf(name).some((link) => sockets.has(link))).map(Number)
}

export const listenersFromLsof = (port: number) => field(ask(LSOF, ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fp']) ?? '', 'p').map(Number)
export const folderFromLsof = (pid: number) => field(ask(LSOF, ['-a', '-p', String(pid), '-d', 'cwd', '-Fn']) ?? '', 'n')[0] ?? null
const folderFromProc = (pid: number) => look(() => readlinkSync(`/proc/${pid}/cwd`), null)

const ON_LINUX = process.platform === 'linux'
const listeners = ON_LINUX ? listenersFromProc : listenersFromLsof
const workingFolder = ON_LINUX ? folderFromProc : folderFromLsof

export function appFolderOf(pid: number): string | null {
  let folder = workingFolder(pid)
  while (folder && folder !== dirname(folder)) {
    if (existsSync(join(folder, 'scripts/dev-db.ts')) && existsSync(join(folder, 'package.json'))) return folder
    folder = dirname(folder)
  }
  return null
}

export function isHere(folder: string | null | undefined): boolean {
  if (!folder) return false
  const [there, here] = [look(() => statSync(folder, { bigint: true }), null), statSync(ROOT, { bigint: true })]
  return there?.ino === here.ino && there.dev === here.dev
}

export const commandOf = (pid: number) => ask('ps', ['-ww', '-o', 'command=', '-p', String(pid)])?.trim() ?? ''

export const runsScript = (command: string, script: string) => new RegExp(`(^|/)node\\S*\\s(.*\\s)?\\S*tsx\\S*\\s+(/.*/)?scripts/${script}\\.ts(\\s|$)`).test(command)

export const isOurDatabase = (owner: Owner) => isHere(owner.folder) && owner.pids.every((pid) => runsScript(commandOf(pid), 'dev-db'))

interface Process { pid: number; parent: number; group: number; command: string }

function processes(): Process[] {
  return (ask('ps', ['-axww', '-o', 'pid=', '-o', 'ppid=', '-o', 'pgid=', '-o', 'command=']) ?? '').split('\n')
    .map((row) => row.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/))
    .filter((row) => row !== null)
    .map((row) => ({ pid: Number(row[1]), parent: Number(row[2]), group: Number(row[3]), command: row[4] }))
    .filter((one) => !/<defunct>|^\(.*\)$/.test(one.command))
}

export function othersRunning(script: string): number[] {
  const all = processes()
  const own = new Set<number>()
  for (let pid: number | undefined = process.pid; pid && !own.has(pid); pid = all.find((one) => one.pid === pid)?.parent) own.add(pid)
  return all.filter((one) => runsScript(one.command, script) && !own.has(one.pid) && isHere(appFolderOf(one.pid))).map((one) => one.pid)
}

const APP_PROCESS = /scripts\/dev-db\.ts|backend\/run\.sh|app\.main:app|app\.migrate|next dev|next-server/

export const theScripts = (pids: number[]) => pids.filter((pid) => / --import /.test(commandOf(pid)))
export const ifClosed = (pids: number[]) => pids.length ? `\n  If that window is already closed, this stops it: kill ${pids.join(' ')}` : ''

export function howToStop(script: string, owner: Owner): string {
  if (!isHere(owner.folder)) return ''
  const itself = theScripts(othersRunning(script))
  return ifClosed(itself.length ? itself : owner.pids.filter((pid) => APP_PROCESS.test(commandOf(pid))))
}

export function groupIsOurs(group: number): boolean {
  const members = processes().filter((one) => one.group === group)
  return members.some((one) => APP_PROCESS.test(one.command)) && members.every((one) => isHere(appFolderOf(one.pid)))
}

export const groupRuns = (group: number) => processes().some((one) => one.group === group)

function answers(port: number, host: string): Promise<boolean> {
  return new Promise((done) => {
    const socket = net.connect(port, host)
    socket.once('connect', () => { socket.destroy(); done(true) })
    socket.once('error', () => done(false))
  })
}

export async function ownerOf(port: number): Promise<Owner | null> {
  const pids = listeners(port)
  if (!pids.length) {
    const held = await answers(port, '127.0.0.1') || await answers(port, '::1')
    return held ? { pids, folder: null, program: '' } : null
  }
  const folders = new Set(pids.map(appFolderOf))
  return { pids, folder: folders.size === 1 ? [...folders][0] : null, program: basename(ask('ps', ['-o', 'comm=', '-p', String(pids[0])])?.trim() ?? '') }
}

export function nameOf(owner: Owner): string {
  if (owner.folder) return owner.folder
  return owner.pids.length ? `another program (${owner.program}, process ${owner.pids[0]})` : 'a program this account can’t look into'
}
