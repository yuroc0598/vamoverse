import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const between = (file: string, from: string, to: string) => {
  const text = readFileSync(file, 'utf8')
  return text.slice(text.indexOf(from), text.indexOf(to))
}
const steps = (text: string, words: string[]) => words.map((word) => text.indexOf(word))
const rising = (places: number[]) => places.every((place, i) => place > (places[i - 1] ?? -1))

describe('the iPhone app that opens', () => {
  it('is always built from this folder first, in the simulator', () => {
    const main = between('scripts/ios-sim-native.ts', 'async function main()', 'main().catch')
    expect(rising(steps(main, ['await Promise.all([Simulator.ready(), ensureDevServer()])', 'await buildNativeApp(', 'sim.terminate(', 'sim.install(app)', "'launch'"]))).toBe(true)
    expect(main.slice(0, main.indexOf('sim.install(app)'))).not.toMatch(/\bif \(/)
  })

  it('is always built from this folder first, on a phone, with the key and the address of this start', () => {
    const main = between('scripts/ios-phone.ts', 'async function main()', 'main().catch')
    expect(rising(steps(main, ["ensureDevServer(['-H', '0.0.0.0'], { VAMO_DEV_KEY: key })", 'checkServer(baseURL)', 'checkDevKey(baseURL, key)', 'await buildNativeAppForPhone(', "'install', 'app'", "'process', 'launch'"]))).toBe(true)
  })

  it('and npm run dev start each other only in one direction', () => {
    expect(readFileSync('scripts/dev-stack.ts', 'utf8').match(/spawn\(/g)).toHaveLength(1)
    expect(readFileSync('scripts/dev-stack.ts', 'utf8')).toContain("['run', '--silent', 'dev'")
    for (const file of ['dev', 'dev-db', 'local-database', 'local-settings', 'running', 'port-owner']) {
      expect(readFileSync(`scripts/${file}.ts`, 'utf8')).not.toMatch(/dev-stack|ios-|'run', '--silent'/)
    }
  })
})
