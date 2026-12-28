import { spawn, spawnSync, type ChildProcess } from 'child_process'
import path from 'path'
import { createInterface } from 'readline'
import { PYTHON } from '../../scripts/python'

export interface SeedActor {
  userId: string
  resettingPassword?: boolean
  hasPassword: boolean
  email: string | null
  phone: string | null
  displayName: string
  username: string
  isAdmin: boolean
  adultConfirmed: boolean
  onboarded: boolean
  playerId: string
  providerId: string | null
  phoneVerified: boolean
  next: 'setPassword' | 'setup' | 'done'
  needsRatingOrTier: boolean
  canSkipLevel: boolean
}

let proc: ChildProcess | null = null
let seq = 0
type SeedAnswer = { ok: boolean; data?: unknown; error?: string }
const waiting = new Map<number, (answer: SeedAnswer) => void>()

function start(): ChildProcess {
  if (proc) return proc
  const backend = path.resolve('backend')
  const child = spawn(PYTHON, ['-m', 'tests.seed_page'], {
    cwd: backend,
    env: { ...process.env, PYTHONPATH: backend, LOG_SINK: 'off', PUSH_MODE: 'off', NODE_ENV: process.env.NODE_ENV ?? 'test' },
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  const lines = createInterface({ input: child.stdout! })
  lines.on('line', (line: string) => {
    const answer = JSON.parse(line)
    waiting.get(answer.id)?.(answer)
    waiting.delete(answer.id)
  })
  child.on('exit', () => {
    proc = null
    for (const [, answer] of waiting) answer({ ok: false, error: 'seed process exited' })
    waiting.clear()
  })
  proc = child
  return child
}

export function seed(op: string, args: Record<string, unknown> = {}): Promise<unknown> {
  const child = start()
  const id = ++seq
  return new Promise((resolve, reject) => {
    waiting.set(id, (answer) => (answer.ok ? resolve(answer.data) : reject(new Error(`seed ${op}: ${answer.error}`))))
    child.stdin!.write(JSON.stringify({ id, op, args }) + '\n')
  })
}

export function seedDemo(): boolean {
  const run = spawnSync('backend/run.sh', ['seed'], { encoding: 'utf8', env: { ...process.env, LOG_SINK: 'off' } })
  if (run.status !== 0) throw new Error(run.stderr || run.stdout)
  return !run.stdout.includes('skipping seed')
}

export async function stopSeed(): Promise<void> {
  const child = proc
  proc = null
  child?.stdin?.end()
  await new Promise<void>((resolve) => (child ? child.on('exit', () => resolve()) : resolve()))
}
