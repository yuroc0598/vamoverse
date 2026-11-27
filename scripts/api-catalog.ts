import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { apiDocs } from '../src/server/api-catalog'

const root = resolve(__dirname, '..')
for (const [file, contents] of Object.entries(apiDocs())) {
  mkdirSync(dirname(resolve(root, file)), { recursive: true })
  writeFileSync(resolve(root, file), contents)
  console.log(`wrote ${file}`)
}
