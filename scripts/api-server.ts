import { spawn, type ChildProcess, type StdioOptions } from 'node:child_process'
import { resolve } from 'node:path'

const RUN = resolve(__dirname, '../backend/run.sh')
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

const install = (stdio: StdioOptions) => new Promise<void>((done, fail) => {
  spawn(RUN, ['install'], { stdio }).on('exit', (code) => (code === 0 ? done() : fail(new Error('The Python packages could not be installed.'))))
})

export async function startApi(port: number, env: Record<string, string | undefined> = {}, stdio: StdioOptions = 'inherit'): Promise<ChildProcess> {
  const alive = () => fetch(`http://127.0.0.1:${port}/api/health`).then((answer) => answer.ok, () => false)
  if (await alive()) throw new Error(`Another server is already running on port ${port}. Stop it and try again.`)
  await install(stdio)
  const api = spawn(RUN, ['api'], { detached: true, stdio, env: { ...process.env, ...env, API_PORT: String(port) } })
  const deadline = Date.now() + 120_000
  while (!(await alive())) {
    if (api.exitCode !== null) throw new Error('The Python server stopped while it was starting.')
    if (Date.now() > deadline) {
      stopGroup(api)
      throw new Error(`The Python server did not answer on port ${port} within 2 minutes.`)
    }
    await sleep(500)
  }
  return api
}

export function stopGroup(child: ChildProcess): void {
  if (!child.pid || child.exitCode !== null) return
  try { process.kill(-child.pid, 'SIGTERM') } catch { child.kill('SIGTERM') }
}
