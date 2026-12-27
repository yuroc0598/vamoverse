import { existsSync, readdirSync, readFileSync } from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'

const TESTS = 'ios-native/VamoKit/Tests/VamoKitTests'
const files = new Map((readdirSync(TESTS, { recursive: true }) as string[]).filter((name) => name.endsWith('.swift')).sort()
  .map((name) => [name, readFileSync(path.join(TESTS, name), 'utf8')] as const))

function gates(text: string): string[] {
  return [...text.matchAll(/\.enabled\(if:/g)].map((found) => {
    const from = found.index + found[0].length
    let open = 1
    let at = from
    while (open > 0 && at < text.length) {
      if (text[at] === '(') open += 1
      if (text[at] === ')') open -= 1
      at += 1
    }
    return text.slice(from, at - 1)
  })
}

function reach(text: string, gate: string): string {
  const seen = new Set<string>()
  let all = gate
  for (let grew = true; grew;) {
    grew = false
    for (const [, name] of text.matchAll(/\bstatic (?:let|var|func) (\w+)/g)) {
      if (seen.has(name) || !new RegExp(`\\b${name}\\b`).test(all)) continue
      seen.add(name)
      const from = text.search(new RegExp(`\\bstatic (?:let|var|func) ${name}\\b`))
      const line = text.slice(from, text.indexOf('\n', from))
      const end = /[{(]$/.test(line) ? text.indexOf('\n    }', from) + 6 : from + line.length
      all += `\n${text.slice(from, end)}`
      grew = true
    }
  }
  return all
}

function places(all: string): string[] {
  const ups = [...all.matchAll(/0\.\.<(\d) \{\s*\w+\.deleteLastPathComponent\(\)/g)].map((m) => Number(m[1]))
  const chain = all.match(/#filePath\)((?:\.deletingLastPathComponent\(\))+)/)?.[1].split('.deleting').length ?? 1
  const roots = [...ups, chain - 1].filter((up) => up > 0).map((up) => path.join(TESTS, ...Array<string>(up - 1).fill('..')))
  const folders = [...all.matchAll(/appending\w*\((?:path: )?"([\w/-]+)"/g)].map((m) => m[1])
  return roots.flatMap((root) => ['', ...folders].flatMap((outer) => ['', ...folders].map((inner) => path.join(root, outer, inner))))
}

describe('no test of the iPhone kit skips itself in a normal checkout', () => {
  it('finds the gated tests', () => {
    expect(files.size).toBeGreaterThan(400)
    expect([...files.values()].flatMap(gates).length).toBeGreaterThan(500)
  })

  it('every gate finds its files without a setting, and they are there', () => {
    const quiet = [...files].flatMap(([name, text]) => {
      return [...new Set(gates(text))].flatMap((gate) => {
        const elsewhere = files.get(`${gate.match(/\b([A-Z]\w+)\./)?.[1]}.swift`) ?? ''
        const all = reach(elsewhere === text ? text : text + elsewhere, gate)
        const named = [...all.matchAll(/"([\w+./-]+\.(?:swift|json|css|txt))"/g)].map((m) => m[1])
        const found = new Set(named.filter((file) => places(all).some((place) => existsSync(path.join(place, file)))).map((file) => path.basename(file)))
        const missing = named.filter((file) => !found.has(path.basename(file)))
        const needs = all.includes('#filePath') ? [] : ['only a setting']
        return [...needs, ...missing].map((why) => `${name}: ${gate.trim()} (${why})`)
      })
    })
    expect(quiet).toEqual([])
  })

  it('compiles on the Mac: a module only the iPhone has stands behind canImport', () => {
    const phoneOnly = /^import (?:UIKit|ActivityKit|WidgetKit|CoreTelephony|MessageUI|ContactsUI|EventKitUI)$/
    const open = [...files].flatMap(([name, text]) => {
      let guarded = 0
      return text.split('\n').flatMap((line) => {
        if (/^\s*#if /.test(line)) guarded += 1
        if (/^\s*#endif/.test(line)) guarded -= 1
        return guarded === 0 && phoneOnly.test(line) ? [`${name}: ${line}`] : []
      })
    })
    expect(open).toEqual([])
  })

  it('whoever reads a setting for the files has a way without it', () => {
    const setting = /environment\["(?:VAMO_FIXTURES_DIR|VK_\w+_SOURCES)"\]/
    const only = [...files].filter(([, text]) => setting.test(text) && !/#filePath|Bundle\.module/.test(text)).map(([name]) => name)
    expect(only).toEqual([])
  })
})
