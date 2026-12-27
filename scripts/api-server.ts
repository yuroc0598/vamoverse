import { spawn, type ChildProcess, type StdioOptions } from 'node:child_process'
import { resolve } from 'node:path'

const RUN = resolve(__dirname, '../backend/run.sh')
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

export interface Api {
  ready: Promise<void>
  stop(): void
  onExit(listener: (code: number | null) => void): void
}

export function stopGroup(child: ChildProcess): void {
  if (!child.pid || child.exitCode !== null) return
  try { process.kill(-child.pid, 'SIGTERM') } catch { child.kill('SIGTERM') }
}

export function startApi(
  port: number, env: Record<string, string | undefined> = {}, stdio: StdioOptions = ['ignore', 'inherit', 'inherit'], started: (pid?: number) => void = () => undefined,
): Api {
  const listeners: ((code: number | null) => void)[] = []
  let running: ChildProcess | undefined
  let stopped = false
  const run = (word: string) => {
    if (stopped) throw new Error('Stopped while the Python server was starting.')
    running = spawn(RUN, [word], { detached: true, stdio, env: { ...process.env, ...env, API_PORT: String(port) } })
    started(running.pid)
    return running
  }
  const alive = () => fetch(`http://127.0.0.1:${port}/api/health`).then((answer) => answer.ok, () => false)

  async function start(): Promise<void> {
    if (await alive()) throw new Error(`Another server is already running on port ${port}. Stop it and try again.`)
    const installing = run('install')
    if (await new Promise((done) => installing.on('exit', done)) !== 0) throw new Error('The Python packages could not be installed.')
    const api = run('api')
    const deadline = Date.now() + 120_000
    while (!(await alive())) {
      if (api.exitCode !== null) throw new Error('The Python server stopped while it was starting.')
      if (Date.now() > deadline) throw new Error(`The Python server did not answer on port ${port} within 2 minutes.`)
      await sleep(500)
    }
    api.on('exit', (code) => listeners.forEach((listener) => listener(code)))
  }

  return {
    ready: start(),
    onExit: (listener) => { listeners.push(listener) },
    stop: () => {
      stopped = true
      if (running) stopGroup(running)
    },
  }
}
