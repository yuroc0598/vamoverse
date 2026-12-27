import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const body = (file: string, start: string) => {
  const text = readFileSync(`ios-native/Vamoverse/${file}`, 'utf8')
  const from = text.indexOf(start)
  expect(from).toBeGreaterThan(-1)
  return text.slice(from, text.indexOf('\n    }\n', from))
}

describe('a question on the iPhone closes once its action worked', () => {
  it.each([
    ['removing a sign-up', 'EventSignup.swift', 'private func remove(', 'removePending', 'removing = nil'],
    ['disconnecting card payouts', 'PayoutsScreen.swift', 'private func disconnect(', 'disconnecting', 'confirmingDisconnect = false'],
  ])('%s', (_name, file, start, busy, closes) => {
    const run = body(file, start)
    expect(run.indexOf(`guard !${busy} else { return }`)).toBeGreaterThan(-1)
    expect(run.indexOf(`${busy} = true`)).toBeGreaterThan(run.indexOf(`guard !${busy} else { return }`))
    expect(run).toContain(`defer { ${busy} = false }`)
    const [asked, worked, reloaded] = [run.indexOf('await perform('), run.indexOf(closes), run.indexOf('await reload()')]
    expect(asked).toBeGreaterThan(-1)
    expect(worked).toBeGreaterThan(asked)
    expect(reloaded).toBeGreaterThan(worked)
    expect(run.split(closes)).toHaveLength(2)
  })
})
