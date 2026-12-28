import { spawn } from 'child_process'
import { createServer } from 'net'
import path from 'path'
import { PYTHON } from '../../scripts/python'

const BACKEND = path.resolve('backend')

const freePort = () => new Promise<number>((resolve, reject) => {
  const probe = createServer()
  probe.once('error', reject)
  probe.listen(0, '127.0.0.1', () => {
    const { port } = probe.address() as { port: number }
    probe.close(() => { resolve(port) })
  })
})

export async function startApi() {
  const port = await freePort()
  const url = `http://127.0.0.1:${port}`
  const server = spawn(PYTHON, ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(port), '--log-level', 'warning'], {
    cwd: BACKEND, env: { ...process.env, LOG_SINK: 'off', NODE_ENV: 'test' }, stdio: ['ignore', 'inherit', 'inherit'],
  })
  const deadline = Date.now() + 60_000
  while (!await fetch(`${url}/api/health`).then((answer) => answer.ok, () => false)) {
    if (server.exitCode !== null || Date.now() > deadline) throw new Error('The Python server did not start. Install it with: backend/run.sh install')
    await new Promise((resolve) => { setTimeout(resolve, 100) })
  }
  process.env.API_URL = url
  return () => new Promise<void>((resolve) => {
    server.once('exit', () => { resolve() })
    server.kill('SIGTERM')
  })
}
