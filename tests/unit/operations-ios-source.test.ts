import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const kit = join(process.cwd(), 'ios-native/VamoKit')
const swift = (folder: string) => readdirSync(folder).filter((file) => file.endsWith('.swift') && file !== 'Operations.generated.swift').map((file) => readFileSync(join(folder, file), 'utf8')).join('\n')
const names = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((match) => match[1])

it('every operation the iPhone app uses is checked against the server in V1DriftTests', () => {
  const operations = new Set(names(readFileSync(join(kit, 'Tests/VamoKitTests/V1/v1-operations.json'), 'utf8'), /^\{"name":"(\w+)"/gm))
  const app = swift(join(kit, 'Sources/VamoKit')) + swift(join(process.cwd(), 'ios-native/Vamoverse'))
  const used = new Set([...names(app, /\.init\(\.(\w+)\)/g), ...names(app, /allPages\((?:Operation)?\.(\w+)/g)].filter((name) => operations.has(name)))
  const checked = new Set(names(readFileSync(join(kit, 'Tests/VamoKitTests/V1DriftTests.swift'), 'utf8'), /^\s+"(\w+)": probe/gm))
  expect(used.size).toBeGreaterThan(300)
  expect([...used].filter((name) => !checked.has(name))).toEqual([])
})
