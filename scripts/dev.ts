import { spawn, type ChildProcess } from 'node:child_process'
import net from 'node:net'

const API_PORT = Number(process.env.API_PORT || 8000)
const OWN_API_URL = process.env.API_URL?.trim()
const API_URL = OWN_API_URL || `http://127.0.0.1:${API_PORT}`
const WEB_PORT = Number(process.env.PORT || 3000)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const children: ChildProcess[] = []
function stop(): void {
  for (const child of children.reverse()) if (child.pid && child.exitCode === null) {
    try { process.kill(-child.pid, 'SIGTERM') } catch { child.kill('SIGTERM') }
  }
}
process.on('SIGINT', () => { stop(); process.exit(0) })
process.on('SIGTERM', () => { stop(); process.exit(0) })

function listening(port: number): Promise<boolean> {
  return new Promise((done) => {
    const socket = net.connect(port, '127.0.0.1')
    socket.once('connect', () => { socket.destroy(); done(true) })
    socket.once('error', () => done(false))
  })
}

async function pythonOk(): Promise<boolean> {
  const probe = spawn('python3', ['-c', 'import sys; raise SystemExit(0 if sys.version_info >= (3, 12) else 1)'], { stdio: 'ignore' })
  const code = await new Promise<number | null>((done) => probe.on('exit', done))
  return code === 0
}

async function main(): Promise<void> {
  if (!OWN_API_URL) {
    if (!(await pythonOk())) {
      console.error('npm run dev needs Python 3.12 or newer (see backend/.python-version). Install it and try again.')
      process.exit(1)
    }
    const api = spawn('bash', ['backend/run.sh', 'api'], {
      detached: true,
      stdio: 'inherit',
      env: { ...process.env, API_URL, API_PORT: String(API_PORT) },
    })
    children.push(api)
    api.on('exit', (code) => {
      if (code !== 0 && code !== null) {
        stop()
        process.exit(code)
      }
    })
    const deadline = Date.now() + 120_000
    while (!(await listening(API_PORT))) {
      if (api.exitCode !== null) process.exit(api.exitCode ?? 1)
      if (Date.now() > deadline) {
        console.error(`The Python server did not answer on :${API_PORT} within 2 minutes.`)
        stop()
        process.exit(1)
      }
      await sleep(500)
    }
  }
  const web = spawn('npx', ['next', 'dev', '-p', String(WEB_PORT), '-H', '127.0.0.1'], {
    detached: true,
    stdio: 'inherit',
    env: { ...process.env, API_URL },
  })
  children.push(web)
  await new Promise((done) => web.on('exit', done))
  stop()
}

main().catch((error) => { console.error(error instanceof Error ? error.message : error); stop(); process.exit(1) })
