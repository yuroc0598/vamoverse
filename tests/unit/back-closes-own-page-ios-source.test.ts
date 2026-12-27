import { readdirSync, readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const DIR = 'ios-native/Vamoverse'
const files = new Map(readdirSync(DIR, { recursive: true }).map(String).filter((name) => name.endsWith('.swift')).map((name) => [name, readFileSync(`${DIR}/${name}`, 'utf8')]))
const LEAVES_THE_WHOLE_FLOW = ['PasswordCodePage', 'PasswordNewPage']

function end(text: string, from: number, open: string, shut: string): number {
  let depth = 0
  let quoted = false
  for (let i = from; i < text.length; i++) {
    if (text[i] === '"' && text[i - 1] !== '\\') quoted = !quoted
    else if (text[i] === '\n') quoted = false
    if (quoted) continue
    if (text[i] === open) depth++
    else if (text[i] === shut && --depth === 0) return i
  }
  return text.length - 1
}
const blockAt = (text: string, from: number) => text.slice(from, end(text, from, '{', '}') + 1)

const pages = new Map<string, { file: string; code: string }>()
const helpers = new Map<string, string>()
for (const [file, text] of files) {
  for (const found of text.matchAll(/struct (\w+)(?:<[^>]*>)?\s*:\s*[^{]*\bView\b[^{]*\{/g)) pages.set(found[1]!, { file, code: blockAt(text, found.index + found[0].length - 1) })
  for (const found of text.matchAll(/func (\w+)\([^)]*\)\s*->\s*some View\s*\{/g)) helpers.set(`${file} ${found[1]}`, blockAt(text, found.index + found[0].length - 1))
}

function shown(file: string, code: string, depth = 0): Set<string> {
  const names = new Set([...code.matchAll(/\b([A-Z]\w+)\s*\(/g)].map((m) => m[1]!).filter((name) => pages.has(name)))
  if (depth < 3) for (const [, name] of code.matchAll(/\b([a-z]\w+)\s*\(/g)) {
    const helper = helpers.get(`${file} ${name}`)
    if (helper) for (const inner of shown(file, helper, depth + 1)) names.add(inner)
  }
  return names
}

function parts(name: string, seen = new Set<string>(), depth = 0): Set<string> {
  if (seen.has(name) || depth > 2) return seen
  seen.add(name)
  const { file, code } = pages.get(name)!
  const body = /var body: some View\s*\{/.exec(code)
  if (!body) return seen
  const own = blockAt(code, body.index + body[0].length - 1).split(/\.(?:navigationDestination|sheet|fullScreenCover)\(/)[0]!
  for (const inner of shown(file, own)) parts(inner, seen, depth + 1)
  return seen
}

describe('Back closes its own page', () => {
  it('never asks the navigator on a page that the page below opened by a switch or an item', () => {
    const opened = new Set<string>()
    for (const [file, text] of files) {
      for (const found of text.matchAll(/\.navigationDestination\((?=isPresented|item)/g)) {
        const from = text.indexOf('{', end(text, found.index + found[0].length - 1, '(', ')'))
        for (const name of shown(file, blockAt(text, from))) opened.add(name)
      }
    }
    expect(opened.size).toBeGreaterThan(60)
    const stuck = new Set<string>()
    for (const page of opened) {
      for (const part of parts(page)) {
        const lines = pages.get(part)!.code.split('\n').filter((line) => line.includes('navigator.pop()') && !/if let (close|onBack) \{/.test(line))
        if (lines.length && !LEAVES_THE_WHOLE_FLOW.includes(part)) stuck.add(`${part} in ${pages.get(part)!.file}`)
      }
    }
    expect([...stuck].sort()).toEqual([])
  })

  it('goes on after a sent invite as Done does', () => {
    expect(files.get('InviteSentScreen.swift')).toContain('EPPageHeader(title: "Invite sent", back: { done() })')
    expect(files.get('CalendarScreen.swift')).toContain('syncChoice = nil; await reload()')
  })
})
