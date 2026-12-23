import { writeFileSync } from 'node:fs'
import { description } from './api-description'

const once = Object.entries(description.paths)
  .flatMap(([path, operations]) => Object.entries(operations)
    .filter(([, { parameters = [] }]) => parameters.some(({ name }) => name === 'Idempotency-Key'))
    .map(([method]) => `${method.toUpperCase()} ${path}`))
  .sort()

writeFileSync('src/api/once.gen.ts', `export const ONCE: ReadonlySet<string> = new Set(${JSON.stringify(once, null, 2)})\n`)
