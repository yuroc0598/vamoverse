import { spawn, type ChildProcess } from 'node:child_process'
import { startApi, stopGroup } from './api-server'

const API_PORT = Number(process.env.API_PORT || 8000)
const WEB_PORT = process.env.PORT || '3000'
const given = process.env.API_URL?.trim()

const children: ChildProcess[] = []
function stop(code: number): never {
  for (const child of children.reverse()) stopGroup(child)
  process.exit(code)
}
process.on('SIGINT', () => stop(0))
process.on('SIGTERM', () => stop(0))

async function main(): Promise<void> {
  if (!given) children.push(await startApi(API_PORT))
  children.push(spawn('npx', ['next', 'dev', '-p', WEB_PORT, '-H', '127.0.0.1', ...process.argv.slice(2)], {
    detached: true,
    stdio: 'inherit',
    env: { ...process.env, API_URL: given || `http://127.0.0.1:${API_PORT}` },
  }))
  for (const child of children) child.on('exit', (code) => stop(code ?? 0))
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  stop(1)
})
