import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT } from './port-owner'

const files = () => readdirSync(join(ROOT, 'db/migrations')).filter((name) => name.endsWith('.sql')).sort()

export function waitingMigrations(applied: string[]): string[] {
  const done = new Set(applied)
  return files().filter((name) => !done.has(name))
}

export function newerMigrations(applied: string[]): string[] {
  const known = new Set(files())
  return applied.filter((name) => !known.has(name)).sort()
}
